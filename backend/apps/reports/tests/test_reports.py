"""Отчётность: форма-конструктор, отчёт водителя по рейсу, проверка офисом, перенос в расходы."""

import pytest

from apps.billing.models import Plan
from apps.core.handbooks.models import HandbookValue
from apps.core.module_services import set_company_modules
from apps.core.tenancy import tenant_context
from apps.drivers.tests.test_mobile import app_company, driver_with_login, trip_for
from apps.forwarding.models import Trip
from apps.reports.models import ReportLine, TripReport

pytestmark = pytest.mark.django_db

EXPENSE = {
    "kind": "expense", "category": "ROAD", "amount": "2500", "currency": "KZT",
    "spent_on": "2026-11-20", "note": "Платная дорога",
}  # fmt: skip
FUEL = {
    "kind": "fuel", "amount": "40000", "currency": "KZT", "liters": "180",
    "spent_on": "2026-11-20", "note": "АЗС Шымкент",
}  # fmt: skip


@pytest.fixture
def rc(make_company):
    plan = Plan.objects.get(code="start")
    Plan.objects.filter(code="start").update(modules=[*{*plan.modules, "finance"}])
    company, admin, api = app_company(make_company, "Reports")
    set_company_modules(company, ["logistics", "drivers", "driver_app", "finance"])
    driver, drv_api = driver_with_login(company)
    trip = trip_for(api, company, driver)
    set_trip_status(company, trip["id"], "COMPLETED")  # отчёт сдают после завершения рейса
    return company, api, driver, drv_api, trip


def set_trip_status(company, trip_id, code):
    with tenant_context(company.pk):
        status = HandbookValue.objects.get(handbook__code="trip_status", code=code)
        Trip.objects.filter(pk=trip_id).update(status=status)


def test_report_is_closed_only_after_the_trip(rc):
    company, _, _, drv, trip = rc
    set_trip_status(company, trip["id"], "IN_PROGRESS")
    body = {"values": {"cargo_intact": True}}
    assert drv.put(url(trip), body, format="json").status_code == 200  # черновик - в любой момент
    early = drv.post(url(trip, "submit/"), body, format="json")
    assert early.status_code == 400 and "не завершён" in early.json()["detail"]
    set_trip_status(company, trip["id"], "COMPLETED")
    assert drv.post(url(trip, "submit/"), body, format="json").json()["status"] == "submitted"


def url(trip, suffix=""):
    return f"/api/driver/trips/{trip['id']}/report/{suffix}"


def test_default_form_and_empty_report(rc):
    _, _, _, drv, trip = rc
    body = drv.get(url(trip)).json()
    assert [f["code"] for f in body["fields"]] == ["cargo_intact", "downtime_hours", "remarks"]
    assert body["report"]["status"] == "draft" and body["report"]["lines"] == []
    assert {c["code"] for c in body["categories"]} >= {"FUEL", "ROAD"}
    assert "KZT" in {c["code"] for c in body["currencies"]}


def test_draft_submit_validates_required_and_snapshots_form(rc):
    _, api, _, drv, trip = rc
    saved = drv.put(
        url(trip),
        {"values": {"downtime_hours": "3,5", "remarks": "ок"}, "lines": [EXPENSE, FUEL]},
        format="json",
    )
    assert saved.status_code == 200, saved.content
    assert saved.json()["values"]["downtime_hours"] == "3.5" and len(saved.json()["lines"]) == 2
    # обязательное поле не заполнено
    assert drv.post(url(trip, "submit/")).status_code == 400
    ok = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    assert ok.status_code == 200 and ok.json()["status"] == "submitted"
    assert {f["code"] for f in ok.json()["schema"]} == {"cargo_intact", "downtime_hours", "remarks"}
    # после отправки правка закрыта
    assert drv.put(url(trip), {"values": {}}, format="json").status_code == 400
    assert api.get("/api/trip-reports/").json()["counts"] == {"submitted": 1}


def test_line_validation(rc):
    _, _, _, drv, trip = rc
    bad = [
        {**EXPENSE, "currency": "XXX"},
        {**EXPENSE, "category": "NOPE"},
        {**FUEL, "liters": "0"},
        {**EXPENSE, "spent_on": "20.11.2026"},
        {**EXPENSE, "amount": "-5"},
    ]
    for line in bad:
        r = drv.put(url(trip), {"lines": [line]}, format="json")
        assert r.status_code == 400, line


def test_review_reject_then_resubmit_then_accept_and_transfer(rc):
    from apps.core.tenancy import tenant_context
    from apps.finance.models import Expense

    company, api, driver, drv, trip = rc
    drv.put(url(trip), {"values": {"cargo_intact": True}, "lines": [EXPENSE, FUEL]}, format="json")
    drv.post(url(trip, "submit/"))
    rid = api.get("/api/trip-reports/").json()["results"][0]["id"]
    review = f"/api/trip-reports/{rid}/review/"
    assert api.post(review, {"decision": "reject"}, format="json").status_code == 400  # без причины
    rej = api.post(review, {"decision": "reject", "note": "Нет чека"}, format="json")
    assert rej.json()["status"] == "rejected" and rej.json()["review_note"] == "Нет чека"
    # перенос до принятия запрещён
    assert api.post(f"/api/trip-reports/{rid}/to-expenses/").status_code == 400
    # водитель видит причину, правит и подаёт снова
    assert drv.get(url(trip)).json()["report"]["review_note"] == "Нет чека"
    drv.put(url(trip), {"lines": [EXPENSE, FUEL]}, format="json")
    assert drv.post(url(trip, "submit/")).json()["status"] == "submitted"
    assert api.post(review, {"decision": "accept"}, format="json").json()["status"] == "accepted"
    moved = api.post(f"/api/trip-reports/{rid}/to-expenses/")
    assert moved.status_code == 200, moved.content
    assert len(moved.json()["created"]) == 2
    # повторный перенос ничего не создаёт
    assert api.post(f"/api/trip-reports/{rid}/to-expenses/").json()["created"] == []
    with tenant_context(company.id):
        assert Expense.objects.filter(trip_id=trip["id"]).count() == 2
        fuel = Expense.objects.get(title__startswith="Топливо")
        assert fuel.category.code == "FUEL" and str(fuel.amount) == "40000.00"
        assert (
            ReportLine.objects.filter(report__trip_id=trip["id"], expense__isnull=False).count()
            == 2
        )
    # принятый отчёт со строками в учёте правке не поддаётся
    assert drv.put(url(trip), {"lines": [EXPENSE]}, format="json").status_code == 400
    with tenant_context(company.id):
        assert TripReport.objects.filter(status="accepted").count() == 1


def test_form_constructor_rules(rc):
    _, api, _, drv, trip = rc
    form = api.get("/api/trip-reports/form/").json()["fields"]
    assert len(form) == 3
    payload = [
        {"code": "cargo_intact", "label": "Груз цел", "kind": "yesno", "required": True},
        {"code": "weather", "label": "Погода", "kind": "choice", "options": ["ясно", "снег"]},
        {"code": "fuel_card", "label": "Номер карты", "kind": "text"},
    ]
    saved = api.put("/api/trip-reports/form/", {"fields": payload}, format="json").json()["fields"]
    by = {f["code"]: f for f in saved}
    # любое поле можно удалить, в том числе из набора по умолчанию
    assert "downtime_hours" not in by and "remarks" not in by
    assert by["cargo_intact"]["label"] == "Груз цел" and by["weather"]["options"] == [
        "ясно",
        "снег",
    ]
    # водителю показываются только активные
    codes = [f["code"] for f in drv.get(url(trip)).json()["fields"]]
    assert codes == ["cargo_intact", "weather", "fuel_card"]
    # пустую форму заново не наполняют
    assert api.put("/api/trip-reports/form/", {"fields": []}, format="json").json()["fields"] == []
    assert api.get("/api/trip-reports/form/").json()["fields"] == []
    api.put("/api/trip-reports/form/", {"fields": payload}, format="json")
    # выбор требует варианты, повтор кода и неизвестный тип отклоняются
    for bad in (
        [{"code": "x", "label": "X", "kind": "choice", "options": ["один"]}],
        [{"code": "a", "label": "A"}, {"code": "a", "label": "B"}],
        [{"code": "a", "label": "A", "kind": "photo"}],
        [{"code": "a", "label": ""}],
    ):
        assert api.put("/api/trip-reports/form/", {"fields": bad}, format="json").status_code == 400
    # значение «выбора» вне списка отклоняется
    r = drv.put(url(trip), {"values": {"weather": "град"}}, format="json")
    assert r.status_code == 400


def test_driver_cannot_touch_foreign_trip_or_office_endpoints(rc, make_company):
    company, api, driver, drv, trip = rc
    other_driver, other_api = driver_with_login(company, "Петров Пётр", "+77002223344")
    assert other_api.get(url(trip)).status_code == 404
    assert drv.get("/api/trip-reports/").status_code == 403
    assert drv.put("/api/trip-reports/form/", {"fields": []}, format="json").status_code == 403


def _complete(company, trip):
    from django.utils import timezone

    from apps.core.tenancy import tenant_context
    from apps.forwarding.models import Trip

    with tenant_context(company.id):
        Trip.objects.filter(pk=trip["id"]).update(completed_at=timezone.now())


def test_payroll_rates_advances_and_permissions(rc):
    company, api, driver, drv, trip = rc
    _complete(company, trip)
    # ставки: валюта из справочника, отрицательные значения запрещены
    bad = api.put("/api/driver-rates/", {"driver": driver.pk, "currency": "XXX"}, format="json")
    assert bad.status_code == 400
    neg = {"driver": driver.pk, "currency": "KZT", "per_trip": "-1"}
    assert api.put("/api/driver-rates/", neg, format="json").status_code == 400
    ok = {"driver": driver.pk, "currency": "KZT", "per_trip": "1000", "per_day": "500"}
    assert api.put("/api/driver-rates/", ok, format="json").status_code == 200
    adv = {"driver": driver.pk, "trip": trip["id"], "amount": "700", "currency": "KZT"}
    assert (
        api.post("/api/driver-advances/", {**adv, "given_on": "x"}, format="json").status_code
        == 400
    )
    assert (
        api.post(
            "/api/driver-advances/", {**adv, "amount": "0", "given_on": "2026-12-01"}, format="json"
        ).status_code
        == 400
    )
    from django.utils import timezone

    today = timezone.localdate().isoformat()
    made = api.post("/api/driver-advances/", {**adv, "given_on": today}, format="json")
    assert made.status_code == 201, made.content
    row = api.get("/api/payroll/").json()["results"][0]
    assert row["trips"] == 1 and row["days"] == 1 and row["km"] == 0
    assert row["accrued"] == 1500.0 and row["advances"] == {"KZT": 700.0} and row["to_pay"] == 800.0
    assert len(api.get("/api/driver-advances/").json()["results"]) == 1
    of_trip = api.get(f"/api/driver-advances/?trip={made.json()['trip_id']}").json()["results"]
    assert len(of_trip) == 1
    assert api.get("/api/driver-advances/?trip=999999").json()["results"] == []
    assert api.delete(f"/api/driver-advances/{made.json()['id']}/").status_code == 204
    assert api.get("/api/payroll/").json()["results"][0]["to_pay"] == 1500.0
    # водитель к деньгам доступа не имеет
    for path in (
        "/api/payroll/",
        "/api/driver-rates/",
        "/api/driver-advances/",
        "/api/trip-costs/",
    ):
        assert drv.get(path).status_code == 403
    assert api.get("/api/payroll/?month=2026-13").status_code == 400


def test_rating_uses_deadline_returns_and_weights(rc):
    company, api, driver, drv, trip = rc
    _complete(company, trip)
    # отчёт ещё не сдан, срок не вышел: водитель не оценивается
    row = api.get("/api/driver-rating/").json()["results"][0]
    assert row["trips"] == 1 and row["evaluated"] == 0 and row["score"] is None
    drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    row = api.get("/api/driver-rating/").json()["results"][0]
    assert (
        row["evaluated"] == 1 and row["on_time"] == 1 and row["clean"] == 1 and row["score"] == 100
    )
    rid = api.get("/api/trip-reports/").json()["results"][0]["id"]
    api.post(
        f"/api/trip-reports/{rid}/review/", {"decision": "reject", "note": "чек"}, format="json"
    )
    drv.post(url(trip, "submit/"), {}, format="json")
    row = api.get("/api/driver-rating/").json()["results"][0]
    assert row["clean"] == 0 and row["score"] == 50  # веса 50/50: в срок да, с первого раза нет
    new = api.put(
        "/api/driver-rating/settings/", {"weight_on_time": 100, "weight_clean": 0}, format="json"
    )
    assert new.status_code == 200
    assert api.get("/api/driver-rating/").json()["results"][0]["score"] == 100
    zero = {"weight_on_time": 0, "weight_clean": 0}
    assert api.put("/api/driver-rating/settings/", zero, format="json").status_code == 400
    assert (
        api.put("/api/driver-rating/settings/", {"report_due_days": 0}, format="json").status_code
        == 400
    )
    assert drv.get("/api/driver-rating/").status_code == 403


def test_trip_costs_show_expenses_and_pending_report_lines(rc):
    company, api, driver, drv, trip = rc
    drv.put(url(trip), {"values": {"cargo_intact": True}, "lines": [EXPENSE, FUEL]}, format="json")
    drv.post(url(trip, "submit/"))
    rid = api.get("/api/trip-reports/").json()["results"][0]["id"]
    api.post(f"/api/trip-reports/{rid}/review/", {"decision": "accept"}, format="json")
    period = "?from=2026-11-01&to=2026-11-30"
    row = api.get(f"/api/trip-costs/{period}").json()["results"][0]
    assert row["trip_number"] == trip["number"] and row["expenses"] == {}
    assert row["pending"] == {"KZT": 42500.0}  # ещё не перенесено в расходы
    api.post(f"/api/trip-reports/{rid}/to-expenses/")
    row = api.get(f"/api/trip-costs/{period}").json()["results"][0]
    assert row["expenses"] == {"KZT": 42500.0} and row["pending"] == {}
    assert set(row["categories"]) >= {"Дороги и сборы", "Топливо"}


def test_advance_goes_to_driver_trip_report(rc):
    company, api, _, drv, trip = rc
    from apps.core.tenancy import tenant_context
    from apps.drivers.models import Driver

    with tenant_context(company.id):
        driver = Driver.objects.get()
    r = api.post(
        "/api/driver-advances/", {"driver": driver.pk, "amount": "50000", "currency": "KZT"}, format="json"
    )
    assert r.status_code == 201, r.content
    assert r.json()["trip_id"] == trip["id"]  # рейс не указан - последний рейс водителя
    report = drv.get(url(trip)).json()["report"]
    assert report["advances"] == []  # водителю аванс и зарплату не показываем
    office = api.get(f"/api/trip-reports/{report['id']}/").json()
    assert [a["amount"] for a in office["advances"]] == ["50000.00"]


def test_office_fix_line_and_resolve_check(rc):
    company, api, _, drv, trip = rc
    drv.put(url(trip), {"values": {"cargo_intact": True}, "lines": [EXPENSE]}, format="json")
    drv.post(url(trip, "submit/"), {}, format="json")
    from apps.core.tenancy import tenant_context

    with tenant_context(company.id):
        rid = TripReport.objects.get().pk
        line = ReportLine.objects.get()
        ReportLine.objects.filter(pk=line.pk).update(source="sheet", flags=["нечётко"], source_path="a.b")
    body = api.get(f"/api/trip-reports/{rid}/").json()
    item = next(c for c in body["checks"] if c["code"] == "flagged")
    assert item["key"] == f"flagged:{line.pk}" and item["resolved"] is False
    fixed = api.post(
        f"/api/trip-reports/{rid}/fix/",
        {"set": {"target": "line", "line": line.pk, "field": "amount", "value": "2 600"}, "resolve": item["key"]},
        format="json",
    )
    assert fixed.status_code == 200, fixed.content
    assert fixed.json()["lines"][0]["amount"] == "2600.00"
    assert next(c for c in fixed.json()["checks"] if c["code"] == "flagged")["resolved"] is True
    bad = api.post(f"/api/trip-reports/{rid}/fix/", {"set": {"target": "header", "key": "x", "value": "1"}},
                   format="json")
    assert bad.status_code == 400
    gone = api.post(f"/api/trip-reports/{rid}/fix/", {"delete_line": line.pk}, format="json")
    assert gone.json()["lines"] == []


def test_archive_only_accepted_and_back(rc):
    _, api, _, drv, trip = rc
    drv.put(url(trip), {"values": {"cargo_intact": True}, "lines": [EXPENSE]}, format="json")
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}, "lines": [EXPENSE]}, format="json")
    assert sent.status_code == 200, sent.content
    rid = api.get("/api/trip-reports/").json()["results"][0]["id"]
    path = f"/api/trip-reports/{rid}/archive/"
    assert api.post(path, {"archived": True}, format="json").status_code == 400  # ещё на проверке
    api.post(f"/api/trip-reports/{rid}/review/", {"decision": "accept"}, format="json")
    assert api.post(path, {"archived": True}, format="json").json()["archived"] is True
    assert api.get("/api/trip-reports/").json()["results"] == []
    archived = api.get("/api/trip-reports/?archived=1").json()
    assert [r["id"] for r in archived["results"]] == [rid]
    assert len(api.get(f"/api/trip-reports/?trip={trip['id']}").json()["results"]) == 1
    assert drv.post(path, {"archived": False}, format="json").status_code == 403
    assert api.post(path, {"archived": False}, format="json").json()["archived"] is False
    assert len(api.get("/api/trip-reports/").json()["results"]) == 1
