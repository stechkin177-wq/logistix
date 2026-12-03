"""Отчётность: форма-конструктор, отчёт водителя по рейсу, проверка офисом, перенос в расходы."""

import pytest

from apps.billing.models import Plan
from apps.core.module_services import set_company_modules
from apps.drivers.tests.test_mobile import app_company, driver_with_login, trip_for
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
    return company, api, driver, drv_api, trip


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
    # поля по умолчанию нельзя удалить: downtime_hours и remarks отключены, а не стёрты
    assert by["downtime_hours"]["is_active"] is False and by["remarks"]["is_active"] is False
    assert by["cargo_intact"]["label"] == "Груз цел" and by["weather"]["options"] == [
        "ясно",
        "снег",
    ]
    # водителю показываются только активные
    codes = [f["code"] for f in drv.get(url(trip)).json()["fields"]]
    assert codes == ["cargo_intact", "weather", "fuel_card"]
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
