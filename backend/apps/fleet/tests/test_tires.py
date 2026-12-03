"""Учёт шин: склад, установка, пробег, перестановка, снятие, замеры и предупреждения."""

import pytest

from apps.core.tenancy import tenant_context
from apps.fleet.models import MileageReading, Vehicle
from apps.fleet.tests.test_maintenance import with_notifications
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
    add(api, "T-1", tread_mm="16")
    assert api.post(T, {"number": "t-1"}, format="json").status_code == 400
    assert api.post(T, {"number": ""}, format="json").status_code == 400
    assert api.post(T, {"number": "X", "tread_mm": "99"}, format="json").status_code == 400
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
    done = act(api, a, "dismount", odometer_km=130000, tread_mm="6.5")
    assert done.status_code == 200
    assert done.json()["status"] == "stock" and done.json()["km"] == 35000
    assert done.json()["tread_mm"] == "6.5" and done.json()["position"] == ""
    again = act(api, a, "dismount", odometer_km=130000)
    assert again.status_code == 400
    assert act(api, a, "scrap", note="порез").json()["status"] == "scrapped"
    assert act(api, a, "measure", tread_mm="1").status_code == 400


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


def test_measure_alerts_and_notification(co):
    company, api, vehicle = co
    api.patch(f"{T}settings/", {"min_tread_mm": "3", "max_km": 50000}, format="json")
    a = add(api, "A", tread_mm="12")
    act(api, a, "mount", vehicle=vehicle.pk, position="1L", odometer_km=100000)
    assert api.get(f"{T}{a['id']}/").json()["state"] == "ok"
    assert act(api, a, "measure", tread_mm="").status_code == 400
    r = act(api, a, "measure", tread_mm="2,5")
    assert r.json()["state"] == "worn" and r.json()["tread_mm"] == "2.5"
    attention = api.get("/api/maintenance/overview/").json()["tires_attention"]
    assert [x["number"] for x in attention] == ["A"] and attention[0]["state"] == "worn"
    with tenant_context(company.id):
        assert Notification.objects.filter(event="fleet.tire").exists()
    assert api.get(f"{T}settings/").json() == {"min_tread_mm": "3.0", "max_km": 50000}
    assert api.get(f"{T}?status=mounted").json()["results"][0]["number"] == "A"
    assert api.get(f"{T}?status=stock").json()["results"] == []
