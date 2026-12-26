"""Отчёт водителя: случаи, найденные проверкой (повторы, архив, решения о деньгах, числа)."""

import pytest

from apps.core.tenancy import tenant_context
from apps.reports.models import TripReport
from apps.reports.sheet import attach_sheet
from apps.reports.tests.test_reports import rc, url  # noqa: F401
from apps.reports.tests.test_sheet_report import make_sheet
from apps.reports.tests.test_trip_money_moves import DAY, finish, move, office, rows, send, spend

pytestmark = pytest.mark.django_db


def fix(api, rep, **body):
    return api.post(f"/api/trip-reports/{rep['id']}/fix/", body, format="json")


def accept(api, rep):
    return api.post(f"/api/trip-reports/{rep['id']}/review/", {"decision": "accept"}, format="json")


def test_same_transfer_twice_is_noticed_and_removed(rc):  # noqa: F811
    company, api, _, drv, trip = rc
    drv.get(url(trip))
    raw = {
        "cash_received": {"KZT": 10000}, "cash_remaining": {"KZT": 0},
        "transfers": [{"date": "20.11", "amount": 50000, "currency": "тг", "description": "Kaspi"}],
        "expenses": {"KZT": [{"amount": 60000, "description": "Ремонт", "date": "20.11"}]},
    }  # fmt: skip
    with tenant_context(company.pk):
        report = TripReport.objects.get(trip_id=trip["id"])
        attach_sheet(report, make_sheet(company, trip["id"], {"raw": raw}))
    moves = drv.get(url(trip)).json()["report"]["moves"]
    sent = send(drv, trip, moves=[*moves, move("transfer", "50000", "KZT")])
    twin = next(c for c in office(api, sent)["checks"] if (c.get("key") or "").startswith("twin:"))
    remove = next(o for o in twin["options"] if o.get("delete_move"))
    body = fix(api, sent, delete_move=remove["delete_move"], resolve=twin["key"]).json()
    assert rows(body)["KZT"]["state"] == "ok"


def test_acceptance_needs_a_decision_about_missing_money(rc):  # noqa: F811
    company, api, _, drv, trip = rc
    finish(company, trip)
    sent = send(drv, trip, moves=[move("cash", "500000", "KZT")], lines=[spend("100000", "KZT")],
                trip_data={"remaining": {"KZT": "0"}})  # fmt: skip
    assert accept(api, sent).status_code == 400
    fix(api, sent, cash={"kind": "shortage", "currency": "KZT", "amount": "400000"})
    assert accept(api, sent).status_code == 200


def test_forgotten_income_is_asked_not_turned_into_debt(rc):  # noqa: F811
    company, api, _, drv, trip = rc
    finish(company, trip)
    sent = send(drv, trip, lines=[spend("80000", "KZT")], trip_data={"remaining": {"KZT": "0"}})
    check = next(c for c in office(api, sent)["checks"] if c["code"] == "cash_unreceived")
    assert not check["resolved"] and accept(api, sent).status_code == 400
    body = fix(api, sent, resolve=check["key"]).json()  # «не получал» - значит тратил свои
    assert rows(body)["KZT"]["state"] == "debt"
    assert rows(accept(api, sent).json())["KZT"]["diff"] in ("0.00", "0")


def test_two_countries_with_one_currency_share_the_norm(rc):  # noqa: F811
    _, api, _, drv, trip = rc
    norm = [{"code": "DE", "name": "Германия", "amount": "50", "currency": "EUR"},
            {"code": "PL", "name": "Польша", "amount": "30", "currency": "EUR"}]  # fmt: skip
    api.put("/api/driver-rating/settings/", {"countries": norm}, format="json")
    data = {"days": {"DE": 4, "PL": 2}, "remaining": {"EUR": "0"},
            "departed_on": "2026-11-01", "arrived_on": "2026-11-06"}  # fmt: skip

    def checks(amount):
        sent = send(drv, trip, moves=[move("cash", amount, "EUR")],
                    lines=[spend(amount, "EUR", "Командировочные")], trip_data=data)  # fmt: skip
        found = [c for c in office(api, sent)["checks"] if c["code"] == "per_diem"]
        office(api, sent, decision="reject", note="x")
        return found

    assert checks("260") == []
    assert checks("300")[0]["options"][0]["set"]["value"] == "260"


def test_office_can_set_zero_days(rc):  # noqa: F811
    _, api, _, drv, trip = rc
    api.put(
        "/api/driver-rating/settings/",
        {"countries": [{"code": "KZ", "name": "К", "amount": "7000", "currency": "KZT"}]},
        format="json",
    )
    data = {"days": {"KZ": 1}, "remaining": {"KZT": "13000"}, "departed_on": "2026-11-01",
            "arrived_on": "2026-11-02", "route": [{"country": "KZ", "on": "2026-11-01"}]}  # fmt: skip
    sent = send(drv, trip, moves=[move("cash", "20000", "KZT")], lines=[], trip_data=data)
    body = fix(api, sent, set={"target": "days", "key": "KZ", "value": "0"}).json()
    assert rows(body)["KZT"]["spent"] in ("0", "0.00")


def test_typed_dot_means_cents_and_bad_numbers_are_refused(rc):  # noqa: F811
    _, api, _, drv, trip = rc
    fuel = {"kind": "fuel", "liters": "10", "amount": "700", "currency": "RUB", "spent_on": DAY}
    sent = send(drv, trip, moves=[move("cash", "1000", "RUB")], lines=[fuel],
                trip_data={"remaining": {"RUB": "300"}})  # fmt: skip
    cash_fix = {"target": "cash", "key": "cash_remaining", "currency": "RUB", "value": "12.500"}
    assert rows(fix(api, sent, set=cash_fix).json())["RUB"]["remaining"] == "12.50"
    line = {"target": "line", "line": sent["lines"][0]["id"]}
    for field, value in [("liters", "-5"), ("amount", "NaN"), ("amount", "Infinity"),
                         ("amount", "99999999999999"), ("liters", "1000000")]:  # fmt: skip
        assert fix(api, sent, set={**line, "field": field, "value": value}).status_code == 400
    assert fix(api, sent, set="x").status_code == 400
    assert api.get("/api/trip-reports/?trip=abc").status_code == 400
    office(api, sent, decision="reject", note="x")
    assert drv.put(url(trip), {"lines": ["x"]}, format="json").status_code == 400


def test_old_draft_does_not_resubmit_a_returned_report(rc):  # noqa: F811
    _, api, _, drv, trip = rc
    sent = send(drv, trip, moves=[move("cash", "10", "KZT")], lines=[spend("10", "KZT")],
                trip_data={"remaining": {"KZT": "0"}}, returns=0)  # fmt: skip
    office(api, sent, decision="reject", note="нет чека")
    late = drv.post(f"{url(trip)}submit/", {"lines": [spend("10", "KZT")], "returns": 0}, format="json")
    assert late.status_code == 400
    again = drv.post(f"{url(trip)}submit/", {"lines": [spend("10", "KZT")], "returns": 1}, format="json")
    assert again.status_code == 200


def test_driver_does_not_see_the_line_added_by_office(rc):  # noqa: F811
    company, api, _, drv, trip = rc
    finish(company, trip)
    sent = send(drv, trip, moves=[move("cash", "16000", "KZT")], lines=[spend("10000", "KZT")],
                trip_data={"remaining": {"KZT": "0"}})  # fmt: skip
    fix(api, sent, cash={"kind": "expense", "currency": "KZT", "amount": "6000"})
    assert accept(api, sent).status_code == 200
    seen = drv.get(url(trip)).json()["report"]
    assert len(seen["lines"]) == 1 and seen["totals"]["by_currency"] == {"KZT": 10000.0}


def test_waiting_reports_are_never_cut_off(rc, django_assert_max_num_queries):  # noqa: F811
    company, api, driver, _, trip = rc
    from apps.forwarding.models import Trip

    with tenant_context(company.pk):
        base = Trip.objects.get(pk=trip["id"])
        for i in range(8):
            t = Trip.objects.create(number=f"T-{i}", status=base.status, currency=base.currency, driver=driver)
            TripReport.objects.create(trip=t, driver=driver, status="accepted" if i > 3 else "submitted")
    with django_assert_max_num_queries(60):
        body = api.get("/api/trip-reports/?limit=2").json()
    states = [r["status"] for r in body["results"]]
    assert (states.count("submitted"), states.count("accepted"), body["closed_total"]) == (4, 2, 4)
    assert api.get("/api/trip-reports/?limit=0").status_code == 400
