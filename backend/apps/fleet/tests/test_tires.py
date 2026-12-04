"""Учёт шин: склад, установка, пробег, ресурс, перестановка, снятие, заметки и предупреждения."""

import pytest

from apps.core.tenancy import tenant_context
from apps.fleet.models import MileageReading, Vehicle
from apps.fleet.tests.test_maintenance import with_notifications
from apps.fleet.tests.test_official_mileage import status as trip_status
from apps.forwarding.tests.test_trips import make_cargos, new_trip
from apps.notifications.models import Notification

pytestmark = pytest.mark.django_db
T = "/api/tires/"


@pytest.fixture
def co(make_company):
    company, _, api = make_company("Шины", modules=["logistics", "fleet", "drivers"])
    with_notifications(company, ["logistics", "fleet", "drivers"])
    with tenant_context(company.id):
        vehicle = Vehicle.objects.create(
            plate="777TTT01", make="Volvo", model="FH", year=2021, initial_odometer_km=100000
        )
    return company, api, vehicle


def add(api, number="T-1", **extra):
    r = api.post(
        T, {"number": number, "brand": "Michelin", "size": "315/70R22.5", **extra}, format="json"
    )
    assert r.status_code == 201, r.content
    return r.json()


def act(api, tire, name, **body):
    return api.post(f"{T}{tire['id']}/{name}/", body, format="json")


def test_create_unique_number_and_validation(co):
    _, api, _ = co
    first = add(api, "T-1")
    assert first["resource_km"] == 200000  # по умолчанию из настроек
    assert add(api, "T-2", resource_km=150000)["resource_km"] == 150000
    assert api.post(T, {"number": "t-1"}, format="json").status_code == 400
    assert api.post(T, {"number": ""}, format="json").status_code == 400
    assert api.post(T, {"number": "X", "resource_km": 5}, format="json").status_code == 400
    assert api.post(T, {"number": "X", "season": "rain"}, format="json").status_code == 400


def test_mount_position_rules_and_mileage(co):
    company, api, vehicle = co
    a, b = add(api, "A"), add(api, "B")
    assert act(api, a, "mount", vehicle=vehicle.pk, position="9X").status_code == 400
    ok = act(api, a, "mount", vehicle=vehicle.pk, position="1L", odometer_km=100000)
    assert ok.status_code == 200, ok.content
    assert ok.json()["status"] == "mounted" and ok.json()["plate"] == "777TTT01"
    busy = act(api, b, "mount", vehicle=vehicle.pk, position="1L", odometer_km=100000)
    assert busy.status_code == 400
    assert act(api, a, "mount", vehicle=vehicle.pk, position="1R").status_code == 400  # уже стоит
    from django.utils import timezone

    with tenant_context(company.id):
        MileageReading.objects.create(
            vehicle=vehicle, odometer_km=112500, recorded_at=timezone.now(), source="trip_end"
        )
    assert api.get(f"{T}{a['id']}/").json()["km"] == 12500
    row = api.get(f"{T}{a['id']}/").json()
    assert [e["kind"] for e in row["events"]] == ["mount", "add"]


def test_dismount_accumulates_km_and_scrap(co):
    company, api, vehicle = co
    a = add(api, "A", km_before=5000)
    act(api, a, "mount", vehicle=vehicle.pk, position="2LO", odometer_km=100000)
    low = act(api, a, "dismount", odometer_km=99000)
    assert low.status_code == 400  # меньше, чем при установке
    done = act(api, a, "dismount", odometer_km=130000)
    assert done.status_code == 200
    assert done.json()["status"] == "stock" and done.json()["km"] == 35000
    assert done.json()["position"] == ""
    again = act(api, a, "dismount", odometer_km=130000)
    assert again.status_code == 400
    assert act(api, a, "scrap", note="порез").json()["status"] == "scrapped"
    assert act(api, a, "note", note="ещё раз").status_code == 400


def test_swap_positions(co):
    _, api, vehicle = co
    a, b = add(api, "A"), add(api, "B")
    act(api, a, "mount", vehicle=vehicle.pk, position="1L", odometer_km=100000)
    act(api, b, "mount", vehicle=vehicle.pk, position="1R", odometer_km=100000)
    assert act(api, a, "move", position="1L").status_code == 400
    assert act(api, a, "move", position="1R").status_code == 200
    scheme = api.get(f"{T}vehicle/{vehicle.pk}/").json()
    pos = {p["code"]: (p["tire"] or {}).get("number") for p in scheme["positions"]}
    assert pos["1R"] == "A" and pos["1L"] == "B"
    assert "spare" in pos and "2LO" in pos


def test_resource_alerts_and_individual_resource(co):
    _, api, vehicle = co
    assert (
        api.patch(f"{T}settings/", {"default_resource_km": 100000}, format="json").status_code
        == 200
    )
    a = add(api, "A")
    assert a["resource_km"] == 100000
    act(api, a, "mount", vehicle=vehicle.pk, position="1L", odometer_km=100000)
    row = api.get(f"{T}{a['id']}/").json()
    assert row["state"] == "ok" and row["left_km"] == 100000
    assert (
        api.patch(f"{T}{a['id']}/", {"resource_km": 20000}, format="json").json()["resource_km"]
        == 20000
    )
    assert api.patch(f"{T}{a['id']}/", {"resource_km": 10}, format="json").status_code == 400
    from django.utils import timezone

    company = co[0]
    with tenant_context(company.id):
        MileageReading.objects.create(
            vehicle=vehicle, odometer_km=118500, recorded_at=timezone.now(), source="trip_end"
        )
    assert api.get(f"{T}{a['id']}/").json()["state"] == "soon"  # 18 500 из 20 000 = 92%
    with tenant_context(company.id):
        MileageReading.objects.create(
            vehicle=vehicle, odometer_km=121000, recorded_at=timezone.now(), source="trip_end"
        )
    row = api.get(f"{T}{a['id']}/").json()
    assert row["state"] == "mileage" and row["left_km"] == 0
    attention = api.get("/api/maintenance/overview/").json()["tires_attention"]
    assert [(x["number"], x["state"]) for x in attention] == [("A", "mileage")]
    api.patch(f"{T}settings/", {"warn_percent": 0}, format="json")
    assert api.patch(f"{T}settings/", {"warn_percent": 101}, format="json").status_code == 400
    assert api.get(f"{T}settings/").json() == {"default_resource_km": 100000, "warn_percent": 0}


def test_condition_note_flag_and_notification(co):
    company, api, vehicle = co
    a = add(api, "A")
    act(api, a, "mount", vehicle=vehicle.pk, position="1L", odometer_km=100000)
    assert act(api, a, "note", note="  ").status_code == 400
    ok = act(api, a, "note", note="Небольшая потёртость борта")
    assert ok.status_code == 200 and ok.json()["state"] == "ok"
    with tenant_context(company.id):
        assert not Notification.objects.filter(event="fleet.tire").exists()
    cut = act(api, a, "note", note="Боковой порез", needs_replacement=True, odometer_km=100500)
    assert cut.json()["state"] == "damaged" and cut.json()["needs_replacement"] is True
    attention = api.get("/api/maintenance/overview/").json()["tires_attention"]
    assert [(x["number"], x["state"]) for x in attention] == [("A", "damaged")]
    with tenant_context(company.id):
        assert Notification.objects.filter(event="fleet.tire").count() == 1
    act(api, a, "note", note="Ещё запись", needs_replacement=True)  # повторно не уведомляем
    with tenant_context(company.id):
        assert Notification.objects.filter(event="fleet.tire").count() == 1
    events = api.get(f"{T}{a['id']}/").json()["events"]
    assert [e["kind"] for e in events][:3] == ["note", "note", "note"] and events[-1][
        "kind"
    ] == "add"
    cleared = act(api, a, "note", note="Порез заклеен, ездит")
    assert cleared.json()["state"] == "ok"
    assert api.get(f"{T}?status=mounted").json()["results"][0]["number"] == "A"
    assert api.get(f"{T}?status=stock").json()["results"] == []


def test_trailer_has_three_dual_axles_and_mileage_from_trips(co):
    company, api, tractor = co
    with tenant_context(company.id):
        trailer = Vehicle.objects.create(plate="777TRL01", kind="trailer")
    scheme = api.get(f"{T}vehicle/{trailer.pk}/").json()
    codes = [p["code"] for p in scheme["positions"]]
    assert len(codes) == 13 and "spare" in codes  # 3 оси x 4 колеса + запасное
    assert {"1LO", "1LI", "1RI", "1RO", "3LO", "3RO"} <= set(codes)
    a = add(api, "P-1")
    # у прицепа нет показаний пробега: установка без пробега разрешена
    ok = act(api, a, "mount", vehicle=trailer.pk, position="3RO")
    assert ok.status_code == 200, ok.content
    _, ids = make_cargos(company)
    trip = new_trip(api, ids, vehicle=tractor.pk, trailer=trailer.pk)
    assert (
        trip_status(api, company, trip["id"], "IN_PROGRESS", vehicle_km=100000).status_code == 200
    )
    assert trip_status(api, company, trip["id"], "COMPLETED", vehicle_km=101200).status_code == 200
    assert api.get(f"{T}{a['id']}/").json()["km"] == 1200  # считается по рейсам тягача
    done = act(api, a, "dismount")
    assert done.status_code == 200 and done.json()["km"] == 1200
