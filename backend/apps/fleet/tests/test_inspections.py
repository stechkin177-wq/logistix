"""Осмотр техники водителем (DVIR): чек-лист, заявки на ремонт, блокировка выезда."""

import pytest

from apps.core.tenancy import tenant_context
from apps.drivers.tests.test_mobile import app_company, driver_with_login, trip_for
from apps.fleet.models import Inspection, ServiceRecord, Vehicle
from apps.fleet.tests.test_maintenance import with_notifications

pytestmark = pytest.mark.django_db

CHECK = "/api/inspections/checklist/"
FORM = "/api/driver/inspection/"


@pytest.fixture
def ctx(make_company):
    company, admin, api = app_company(make_company, "Осмотр")
    with_notifications(company, ["logistics", "drivers", "driver_app", "fleet"])
    driver, drv = driver_with_login(company)
    with tenant_context(company.id):
        vehicle = Vehicle.objects.create(plate="333CCC01", make="MAN", model="TGX", year=2019)
    trip = trip_for(api, company, driver, vehicle=vehicle.pk)
    return company, api, driver, drv, vehicle, trip


def answers(form, bad=None, comment="Течёт"):
    out = []
    for item in form["items"]:
        ok = item["title"] != bad
        out.append({"item": item["id"], "ok": ok, "comment": "" if ok else comment})
    return out


def test_checklist_defaults_and_replace(ctx):
    company, api, *_ = ctx
    data = api.get(CHECK).json()
    titles = [i["title"] for i in data["items"]]
    assert "Тормоза" in titles and data["block_on_critical"] is False
    items = [{**i} for i in data["items"]]
    items[0]["title"] = "Шины и давление (замер)"
    saved = api.put(CHECK, {"items": items, "block_on_critical": True}, format="json").json()
    assert saved["block_on_critical"] is True
    assert saved["items"][0]["title"] == "Шины и давление (замер)"
    dup = api.put(CHECK, {"items": [items[1], items[1]]}, format="json")
    assert dup.status_code == 400


def test_driver_submits_clean_inspection(ctx):
    company, api, driver, drv, vehicle, trip = ctx
    form = drv.get(f"{FORM}?trip={trip['id']}").json()
    assert form["vehicle"]["plate"] == "333CCC01" and form["last"] is None
    assert all(i["title"] != "Сцепное устройство" for i in form["items"])  # только для прицепа
    body = {"trip": trip["id"], "odometer_km": 1000, "results": answers(form)}
    r = drv.post(FORM, body, format="json")
    assert r.status_code == 201, r.content
    assert r.json()["status"] == "ok" and r.json()["defects"] == 0
    with tenant_context(company.id):
        assert not ServiceRecord.objects.filter(kind="repair").exists()
    assert drv.get(f"{FORM}?trip={trip['id']}").json()["last"]["status"] == "ok"


def test_validation_of_answers(ctx):
    company, api, driver, drv, vehicle, trip = ctx
    form = drv.get(f"{FORM}?trip={trip['id']}").json()
    part = {"trip": trip["id"], "results": answers(form)[:-1]}
    assert drv.post(FORM, part, format="json").status_code == 400  # не все пункты
    nocomment = answers(form, bad="Тормоза", comment="")
    assert (
        drv.post(FORM, {"trip": trip["id"], "results": nocomment}, format="json").status_code == 400
    )
    assert drv.post(FORM, {"trip": trip["id"]}, format="json").status_code == 400


def test_defect_creates_repair_notification_and_is_idempotent(ctx):
    from apps.notifications.models import Notification

    company, api, driver, drv, vehicle, trip = ctx
    form = drv.get(f"{FORM}?trip={trip['id']}").json()
    body = {"trip": trip["id"], "client_id": "abc", "results": answers(form, bad="Аптечка")}
    r = drv.post(FORM, body, format="json")
    assert r.status_code == 201 and r.json()["status"] == "defects" and r.json()["defects"] == 1
    again = drv.post(FORM, body, format="json")
    assert again.status_code == 200 and again.json()["id"] == r.json()["id"]
    with tenant_context(company.id):
        assert Inspection.objects.count() == 1
        repair = ServiceRecord.objects.get(kind="repair")
        assert repair.title == "Осмотр: Аптечка" and repair.reported_by_id == driver.pk
        assert Notification.objects.filter(event="fleet.defect").count() >= 1
    detail = api.get(f"/api/inspections/{r.json()['id']}/").json()
    assert [x["title"] for x in detail["results"] if not x["ok"]] == ["Аптечка"]
    assert api.get("/api/inspections/?status=defects").json()["results"][0]["defects"] == 1


def test_critical_defect_blocks_start_only_when_enabled(ctx):
    company, api, driver, drv, vehicle, trip = ctx
    form = drv.get(f"{FORM}?trip={trip['id']}").json()
    drv.post(FORM, {"trip": trip["id"], "results": answers(form, bad="Тормоза")}, format="json")
    start = f"/api/driver/trips/{trip['id']}/action/"
    # по умолчанию - только предупреждение: форма показывает замечание, выезд не запрещён
    assert drv.get(f"{FORM}?trip={trip['id']}").json()["blocking"] == ["Тормоза"]
    data = api.get(CHECK).json()
    api.put(CHECK, {"items": data["items"], "block_on_critical": True}, format="json")
    blocked = drv.post(start, {"action": "start"}, format="json")
    assert blocked.status_code == 400 and "выезд запрещён" in str(blocked.json())
    with tenant_context(company.id):
        repair = ServiceRecord.objects.get(kind="repair")
    api.patch(f"/api/maintenance/repairs/{repair.pk}/", {"status": "done"}, format="json")
    assert drv.post(start, {"action": "start"}, format="json").status_code == 200
