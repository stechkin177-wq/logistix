"""Выдача «в счёт зарплаты» и «на рейс», ставка с месяца, деньги рейса при отмене и смене водителя."""

from datetime import timedelta

import pytest
from django.utils import timezone

from apps.core.audit.models import AuditLog
from apps.core.tenancy import tenant_context
from apps.drivers.models import Driver
from apps.drivers.tests.test_mobile import trip_for
from apps.forwarding.models import Trip
from apps.reports import payroll
from apps.reports.models import DriverAdvance, DriverRate, ReportCashEntry, ReportMove, TripReport
from apps.reports.tests.test_reports import rc, set_trip_status, url  # noqa: F401
from apps.reports.tests.test_trip_money_moves import finish, move, office, rows, send, spend

pytestmark = pytest.mark.django_db


def give(api, driver, amount, purpose, **extra):
    return api.post(
        "/api/driver-advances/",
        {"driver": driver.pk, "amount": amount, "currency": "KZT", "purpose": purpose, **extra},
        format="json",
    )


def set_rate(api, driver, **body):
    r = api.put(
        "/api/driver-rates/", {"driver": driver.pk, "currency": "KZT", **body}, format="json"
    )
    assert r.status_code == 200, r.content
    return r.json()


def pay_row(company, driver, day=None):
    with tenant_context(company.pk):
        month = (day or timezone.localdate()).replace(day=1)
        return payroll.payroll(month, driver.pk)[0]


def test_trip_money_adds_to_received_and_not_to_salary(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    set_rate(api, driver, per_trip="100000")
    assert give(api, driver, "30000", "trip", trip=trip["id"]).status_code == 201
    assert give(api, driver, "20000", "salary", trip=trip["id"]).status_code == 201
    # водитель видит выданное на рейс, но не аванс в счёт зарплаты
    seen = drv.get(url(trip)).json()["report"]["moves"]
    assert [(m["kind"], m["amount"]) for m in seen] == [("issued", "30000.00")]
    finish(company, trip)
    report = send(
        drv, trip, moves=[*seen, move("cash", "50000", "KZT")], lines=[spend("70000", "KZT")],
        trip_data={"remaining": {"KZT": "10000"}},
    )  # fmt: skip
    body = office(api, report)
    money = rows(body)["KZT"]
    assert (money["cash"], money["issued"], money["state"]) == ("80000.00", "30000.00", "ok")
    assert [a["amount"] for a in body["advances"]] == ["20000.00"]
    assert body["salary"]["amount"] == 100000 and body["salary"]["to_pay"] == 80000
    office(api, report, decision="accept")
    row = pay_row(company, driver)
    assert row["advances"] == {"KZT": 20000.0} and row["to_pay"] == 80000
    # отчёт принят: деньги рейса уже не правят
    assert give(api, driver, "5", "trip", trip=trip["id"]).status_code == 400
    with tenant_context(company.pk):
        given = DriverAdvance.objects.get(purpose="trip")
    assert api.delete(f"/api/driver-advances/{given.pk}/").status_code == 400


def test_driver_who_counted_issued_money_himself_gets_a_hint(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    give(api, driver, "30000", "trip", trip=trip["id"])
    report = send(
        drv, trip, moves=[move("cash", "80000", "KZT")], lines=[spend("70000", "KZT")],
        trip_data={"remaining": {"KZT": "10000"}},
    )  # fmt: skip
    body = office(api, report)
    assert rows(body)["KZT"]["state"] == "lack"
    assert "выданным на рейс" in str(body["checks"])


def test_trip_money_without_trip_waits_for_departure(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    assert give(api, driver, "7000", "trip").json()["trip_id"] is None
    assert drv.get(url(trip)).json()["report"]["moves"] == []
    set_trip_status(company, trip["id"], "ASSIGNED")
    r = drv.post(f"/api/driver/trips/{trip['id']}/action/", {"action": "start"}, format="json")
    assert r.status_code == 200 and r.json()["consignments"], r.content
    assert drv.get(url(trip)).json()["report"]["moves"][0]["amount"] == "7000.00"


def test_new_rate_keeps_past_months(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    first = timezone.localdate().replace(day=1)
    before = first - timedelta(days=3)
    set_rate(api, driver, per_trip="100")
    finish(company, trip, when=timezone.now() - (timezone.localdate() - before))
    set_rate(api, driver, per_trip="900")
    assert pay_row(company, driver, before)["accrued"] == 100
    now = trip_for(api, company, driver)
    finish(company, now)
    assert pay_row(company, driver)["accrued"] == 900
    set_rate(api, driver, per_trip="950")  # тот же месяц - правка, а не ещё одна запись
    with tenant_context(company.pk):
        assert DriverRate.objects.count() == 2
        assert AuditLog.objects.filter(object_type="reports.driverrate").count() == 3


def carried(company, api, driver, drv, trip):
    """Отчёт принят, 5000 остатка ушли в следующий рейс, который уже идёт."""
    finish(company, trip)
    report = send(
        drv, trip, moves=[move("cash", "9000", "KZT")], lines=[spend("4000", "KZT")],
        trip_data={"remaining": {"KZT": "5000"}},
    )  # fmt: skip
    after = trip_for(api, company, driver)
    finish(company, after, "IN_PROGRESS")
    office(api, report, decision="accept")
    return report, after


def status_id(company, code):
    from apps.core.handbooks.models import HandbookValue

    with tenant_context(company.pk):
        return HandbookValue.objects.get(handbook__code="trip_status", code=code).pk


def test_cancelled_trip_gives_money_to_next_one(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    _, after = carried(company, api, driver, drv, trip)
    give(api, driver, "700", "trip", trip=after["id"])
    r = api.post(
        f"/api/trips/{after['id']}/status/",
        {"status": status_id(company, "CANCELLED")}, format="json",
    )
    assert r.status_code == 200, r.content
    third = trip_for(api, company, driver)
    r = drv.post(f"/api/driver/trips/{third['id']}/action/", {"action": "start"}, format="json")
    assert r.status_code == 200, r.content
    moves = drv.get(url(third)).json()["report"]["moves"]
    assert sorted((m["kind"], m["amount"]) for m in moves) == [
        ("carry", "5000.00"), ("issued", "700.00"),
    ]  # fmt: skip


def test_driver_change_moves_money_and_protects_started_report(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    _, after = carried(company, api, driver, drv, trip)
    with tenant_context(company.pk):
        other = Driver.objects.create(full_name="Сменный")
    path = f"/api/trips/{after['id']}/"
    assert api.patch(path, {"driver": other.pk}, format="json").status_code == 200
    with tenant_context(company.pk):
        assert not ReportMove.objects.filter(kind="carry").exists()
        assert Trip.objects.get(pk=after["id"]).reports.get().driver_id == other.pk
    assert api.patch(path, {"driver": driver.pk}, format="json").status_code == 200
    with tenant_context(company.pk):
        assert ReportMove.objects.get(kind="carry").amount == 5000
    send(drv, after, submit=False, lines=[spend("10", "KZT")])
    refused = api.patch(path, {"driver": other.pk}, format="json")
    assert refused.status_code == 400 and "отчёт" in str(refused.json())


def test_accept_twice_and_history(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    report, _ = carried(company, api, driver, drv, trip)
    r = api.post(f"/api/trip-reports/{report['id']}/review/", {"decision": "accept"}, format="json")
    assert r.status_code == 400
    with tenant_context(company.pk):
        assert ReportCashEntry.objects.filter(kind="carry").count() == 1
        logged = AuditLog.objects.get(object_type="reports.tripreport")
        assert logged.changes["Статус"][1] == "Принят"


def test_trip_money_after_submit_recounts_system_guesses(rc):  # noqa: F811
    from apps.finance.models import ExchangeRate
    from apps.reports.tests.test_sheet_report import _hb

    company, api, driver, drv, trip = rc
    with tenant_context(company.pk):
        ExchangeRate.objects.create(currency=_hb("currency", "RUB"), rate="5.6", date="2026-01-01")
    report = send(
        drv, trip, moves=[move("cash", "60000", "RUB"), move("cash", "100000", "KZT")],
        lines=[spend("200000", "KZT")], trip_data={"remaining": {"RUB": "28000", "KZT": "78000"}},
    )  # fmt: skip
    assert [e["kind"] for e in office(api, report)["cash_entries"]] == ["exchange"]
    # тенге на самом деле выдал офис: обмена не было
    given = give(api, driver, "178000", "trip", trip=trip["id"]).json()
    body = office(api, report)
    assert body["cash_entries"] == [] and rows(body)["KZT"]["state"] == "ok"
    assert rows(body)["RUB"]["state"] == "lack"
    assert api.delete(f"/api/driver-advances/{given['id']}/").status_code == 204
    assert [e["kind"] for e in office(api, report)["cash_entries"]] == ["exchange"]


def test_mechanic_sees_report_without_money(rc):  # noqa: F811
    from apps.drivers.tests.test_drivers import client_with_role

    company, api, driver, drv, trip = rc
    give(api, driver, "100000", "trip", trip=trip["id"])
    report = send(drv, trip, lines=[spend("20000", "KZT")])
    assert office(api, report)["money"]
    _, mechanic = client_with_role(company, "Механик")
    r = mechanic.get(f"/api/trip-reports/{report['id']}/")
    assert r.status_code == 200, r.content
    body = r.json()
    assert not body["advances"] and not body["money"] and not body["moves"]
    assert "100000" not in r.content.decode()
    with tenant_context(company.pk):  # расхождение денег механику не показываем и в списке
        checks = [{"code": "cash", "level": "warning", "text": "x"}]
        TripReport.objects.filter(pk=report["id"]).update(checks=checks)
    for client, count in ((api, 1), (mechanic, 0)):
        assert client.get("/api/trip-reports/").json()["results"][0]["warnings"] == count
