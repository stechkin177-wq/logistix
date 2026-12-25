"""Строка рейса на телефоне: маршрут, сроки, опоздание; «В рейсе» и «Свободны»."""

from datetime import datetime, timedelta
from datetime import timezone as dt_tz

import pytest
import time_machine

from apps.core.handbooks.models import HandbookValue
from apps.core.module_services import set_company_modules
from apps.core.tenancy import tenant_context
from apps.fleet.models import Vehicle
from apps.forwarding.models import Consignment, Trip
from apps.forwarding.tests.test_orders import _svc_cargo, make_order
from apps.forwarding.trips.services import create_trip

pytestmark = pytest.mark.django_db
NOW = datetime(2026, 6, 10, 9, 0, tzinfo=dt_tz.utc)


@pytest.fixture(autouse=True)
def frozen():
    with time_machine.travel(NOW, tick=False):
        yield


def make(company, user, load, unload, code="IN_PROGRESS", **data):
    points = [
        {"kind": "load", "window_from": load, "city": "Алматы"},
        {"kind": "unload", "window_from": unload, "city": "Москва"},
    ]
    order = make_order(company, consignments=[_svc_cargo(points=points)])
    with tenant_context(company.id):
        ids = list(Consignment.objects.filter(order=order).values_list("pk", flat=True))
        trip = create_trip(ids, None, data, user)
        status = HandbookValue.objects.get(handbook__code="trip_status", code=code)
        Trip.objects.filter(pk=trip.pk).update(status=status)
    return trip


def test_plan_in_list(admin_client, company, admin_user):
    day = timedelta(days=1)
    make(company, admin_user, NOW - 5 * day, NOW - 2 * day)
    make(company, admin_user, NOW - 5 * day, NOW + 3 * day)
    make(company, admin_user, NOW - day, NOW + 3 * day, "PLANNED")
    make(company, admin_user, NOW - 9 * day, NOW - 5 * day, "COMPLETED")
    rows = admin_client.get("/api/trips/").data["results"][::-1]
    assert [r["plan"]["late"] for r in rows] == [2, 0, 1, 0]
    first = rows[0]["plan"]
    assert (first["from"], first["to"]) == ("Алматы", "Москва")
    assert str(first["unload"]) == "2026-06-08"


def test_active_stage_and_counts(admin_client, company, admin_user):
    for code in ("IN_PROGRESS", "PLANNED", "COMPLETED"):
        make(company, admin_user, NOW, NOW, code)
    assert admin_client.get("/api/trips/?stage=active").data["count"] == 2
    assert admin_client.get("/api/trips/status-counts/").data["active"] == 2


def test_free_vehicles(admin_client, company, admin_user):
    set_company_modules(company, ["logistics", "fleet"])
    with tenant_context(company.id):
        busy = Vehicle.objects.create(plate="111AAA02")
        free = Vehicle.objects.create(plate="222AAA02", make="DAF")
        Vehicle.objects.create(plate="333AAA02", status=Vehicle.REPAIR)
        Vehicle.objects.create(plate="44AAA02", kind="trailer")
    make(company, admin_user, NOW, NOW, vehicle=busy)
    r = admin_client.get("/api/trips/free-vehicles/")
    assert r.status_code == 200, r.content
    assert r.data["results"] == [{"id": free.pk, "plate": "222AAA02", "name": "DAF", "driver": ""}]
