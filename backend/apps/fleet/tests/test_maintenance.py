"""Техобслуживание: регламенты, ремонты, склад запчастей, заявка водителя о поломке."""

from datetime import timedelta

import pytest

from apps.core.module_services import set_company_modules
from apps.core.tenancy import tenant_context
from apps.drivers.tests.test_mobile import app_company, driver_with_login, trip_for
from apps.fleet import maintenance
from apps.fleet import services as fleet_services
from apps.fleet.models import Vehicle

pytestmark = pytest.mark.django_db

M = "/api/maintenance/"


def with_notifications(company, modules):
    from apps.billing.models import Plan

    plan = Plan.objects.get(code="start")
    Plan.objects.filter(code="start").update(modules=[*{*plan.modules, "notifications"}])
    set_company_modules(company, [*modules, "notifications"])


@pytest.fixture
def co(make_company):
    company, _, api = make_company("ТО", modules=["logistics", "fleet", "drivers"])
    with_notifications(company, ["logistics", "fleet", "drivers"])
    with tenant_context(company.id):
        vehicle = Vehicle.objects.create(plate="111AAA01", make="Volvo", model="FH", year=2020)
    return company, api, vehicle


def test_rule_complete_moves_next_due(co):
    company, api, vehicle = co
    rule = api.post(
        f"{M}rules/", {"title": "Замена масла", "interval_km": 10000, "interval_days": 180}
    )
    assert rule.status_code == 201, rule.content
    assert (
        api.post(f"{M}rules/", {"title": "Пустой"}, format="json").status_code == 400
    )  # нужен интервал
    status = api.get(f"{M}rules/").json()["status"]
    assert [r["state"] for r in status] == ["never"]
    done = api.post(
        f"{M}rules/{rule.json()['id']}/complete/",
        {"vehicle": vehicle.pk, "odometer_km": 50000},
        format="json",
    )
    assert done.status_code == 201, done.content
    row = api.get(f"{M}rules/").json()["status"][0]
    assert row["state"] == "ok" and row["due_km"] == 60000 and row["last_km"] == 50000
    with tenant_context(company.id):
        today = fleet_services.company_today()
    assert row["due_date"] == (today + timedelta(days=180)).isoformat()


def test_rule_for_other_kind_does_not_apply(co):
    company, api, vehicle = co
    api.post(f"{M}rules/", {"title": "Прицеп", "vehicle_kind": "trailer", "interval_days": 30})
    assert api.get(f"{M}rules/").json()["status"] == []


def test_stock_flow_and_low_stock_notification(co):
    from apps.notifications.models import Notification

    company, api, vehicle = co
    part = api.post(f"{M}parts/", {"name": "Фильтр", "min_stock": 2}, format="json").json()
    assert api.post(f"{M}parts/", {"name": "фильтр"}, format="json").status_code == 400
    url = f"{M}parts/{part['id']}/movements/"
    assert api.post(url, {"kind": "receipt", "quantity": 5}, format="json").status_code == 201
    over = api.post(url, {"kind": "writeoff", "quantity": 9}, format="json")
    assert over.status_code == 400
    ok = api.post(url, {"kind": "writeoff", "quantity": 3, "vehicle": vehicle.pk}, format="json")
    assert ok.status_code == 201 and ok.json()["stock"] == "2.00"
    with tenant_context(company.id):
        assert Notification.objects.filter(event="fleet.low_stock").exists()
    assert api.get(f"{M}overview/").json()["low_stock"][0]["name"] == "Фильтр"
    inv = api.post(url, {"kind": "inventory", "quantity": 7}, format="json")
    assert inv.json()["stock"] == "7.00"
    assert api.post(url, {"kind": "inventory", "quantity": 7}, format="json").status_code == 400


def test_repair_in_progress_marks_vehicle_in_repair(co):
    company, api, vehicle = co
    r = api.post(f"{M}repairs/", {"vehicle": vehicle.pk, "title": "Тормоза"}, format="json")
    assert r.status_code == 201, r.content
    assert r.json()["status"] == "planned"
    rid = r.json()["id"]
    api.patch(f"{M}repairs/{rid}/", {"status": "in_progress"}, format="json")
    with tenant_context(company.id):
        assert Vehicle.objects.get(pk=vehicle.pk).status == Vehicle.REPAIR
    done = api.patch(f"{M}repairs/{rid}/", {"status": "done"}, format="json")
    assert done.json()["done_date"]
    with tenant_context(company.id):
        assert Vehicle.objects.get(pk=vehicle.pk).status == Vehicle.ACTIVE
    assert api.get(f"{M}repairs/?status=open").json()["results"] == []


def test_supplier_unique_and_writeoff_to_repair(co):
    company, api, vehicle = co
    assert api.post(f"{M}suppliers/", {"name": "СТО Юг"}, format="json").status_code == 201
    assert api.post(f"{M}suppliers/", {"name": "сто юг"}, format="json").status_code == 400
    part = api.post(f"{M}parts/", {"name": "Колодки"}, format="json").json()
    api.post(f"{M}parts/{part['id']}/movements/", {"kind": "receipt", "quantity": 4}, format="json")
    rid = api.post(
        f"{M}repairs/", {"vehicle": vehicle.pk, "title": "Тормоза"}, format="json"
    ).json()["id"]
    w = api.post(f"{M}repairs/{rid}/parts/", {"part": part["id"], "quantity": 2}, format="json")
    assert w.status_code == 201 and w.json()["stock"] == "2.00"
    detail = api.get(f"{M}repairs/{rid}/").json()
    assert detail["parts"][0]["part"] == "Колодки"


def test_driver_breakdown_creates_request_and_notifies(make_company):
    from apps.notifications.models import Notification

    company, admin, api = app_company(make_company, "Поломка")
    with_notifications(company, ["logistics", "drivers", "driver_app", "fleet"])
    driver, drv_api = driver_with_login(company)
    with tenant_context(company.id):
        vehicle = Vehicle.objects.create(plate="222BBB01", make="MAN", model="TGX", year=2019)
    url = "/api/driver/breakdown/"
    assert drv_api.post(url, {"text": "Стук в подвеске"}, format="json").status_code == 400
    trip = trip_for(api, company, driver, vehicle=vehicle.pk)
    api.post(f"/api/trips/{trip['id']}/status/", {"status": "IN_PROGRESS"}, format="json")
    assert drv_api.post(url, {"text": " "}, format="json").status_code == 400
    r = drv_api.post(url, {"text": "Стук в подвеске"}, format="json")
    assert r.status_code == 201, r.content
    repairs = api.get(f"{M}repairs/?status=planned").json()["results"]
    assert repairs[0]["plate"] == "222BBB01" and repairs[0]["reported_by"] == driver.full_name
    with tenant_context(company.id):
        assert Notification.objects.filter(event="fleet.breakdown").exists()


def test_cancelled_repair_returns_parts_once(co):
    company, api, vehicle = co
    part = api.post(f"{M}parts/", {"name": "Ремень"}, format="json").json()
    moves = f"{M}parts/{part['id']}/movements/"
    api.post(moves, {"kind": "receipt", "quantity": 5}, format="json")
    body = {"vehicle": vehicle.pk, "title": "Двигатель"}
    rid = api.post(f"{M}repairs/", body, format="json").json()["id"]
    use = {"part": part["id"], "quantity": 2}
    for _ in range(2):
        assert api.post(f"{M}repairs/{rid}/parts/", use, format="json").status_code == 201

    def stock():
        with tenant_context(company.id):
            return maintenance.stock_of(part["id"])

    assert stock() == 1
    for _ in range(2):  # повторная отмена второй раз не возвращает
        r = api.patch(f"{M}repairs/{rid}/", {"status": "cancelled"}, format="json")
        assert r.status_code == 200, r.content
        assert stock() == 5
    assert api.get(f"{M}repairs/{rid}/").json()["parts"] == []
    assert api.post(f"{M}repairs/{rid}/parts/", use, format="json").status_code == 400
    # ремонт открыли снова: списали ещё раз, отмена вернула только это списание
    api.patch(f"{M}repairs/{rid}/", {"status": "in_progress"}, format="json")
    assert api.post(f"{M}repairs/{rid}/parts/", use, format="json").status_code == 201
    api.patch(f"{M}repairs/{rid}/", {"status": "cancelled"}, format="json")
    assert stock() == 5
