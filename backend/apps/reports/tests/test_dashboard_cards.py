"""Карточки дашборда: доход по машинам и свой парк/перевозчики, топливо, недостающие документы."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.core.tenancy import tenant_context
from apps.finance.tests.helpers import add_line, make_order
from apps.fleet.models import FuelFill, Vehicle
from apps.forwarding.models import Carrier, Consignment, Trip
from apps.forwarding.tests.test_orders import _svc_cargo, hv
from apps.forwarding.tests.test_trips import svc_create

pytestmark = pytest.mark.django_db
MODULES = ["logistics", "forwarding", "finance", "fleet", "documents"]


def order_with_trip(company, *, vehicle=None, carrier=None, income=0, expense=0):
    order = make_order(company, consignments=[_svc_cargo()])
    add_line(company, order, income=income, expense=expense, day=timezone.localdate())
    with tenant_context(company.id):
        ids = list(Consignment.objects.filter(order=order).values_list("pk", flat=True))
    trip = svc_create(company, ids)
    with tenant_context(company.id):
        Trip.objects.filter(pk=trip.pk).update(vehicle=vehicle, carrier=carrier)
    return order, trip


def test_fleet_money_splits_own_and_hired(make_company):
    company, _, api = make_company("Деньги", modules=MODULES)
    with tenant_context(company.id):
        truck = Vehicle.objects.create(plate="111AAA01")
        other = Vehicle.objects.create(plate="222BBB02")
        carrier = Carrier.objects.create(name="ТОО Перевозчик")
    order_with_trip(company, vehicle=truck, income=1000, expense=300)
    order_with_trip(company, vehicle=other, income=500, expense=100)
    order_with_trip(company, carrier=carrier, income=800, expense=600)
    data = api.get("/api/dashboard/fleet-money/").json()
    assert data["currency"] == "KZT"
    assert [(v["plate"], v["profit"], v["trips"]) for v in data["vehicles"]] == [
        ("111AAA01", "700.00", 1),
        ("222BBB02", "400.00", 1),
    ]
    assert data["own"] == {"trips": 2, "profit": "1100.00"}
    assert data["hired"] == {"trips": 1, "profit": "200.00"}
    # период без операций - пусто
    old = api.get("/api/dashboard/fleet-money/?profit_from=2020-01-01&profit_to=2020-01-31")
    assert old.json()["vehicles"] == [] and old.json()["own"]["trips"] == 0


def test_fuel_marks_vehicle_above_usual(make_company):
    company, _, api = make_company("Топливо", modules=MODULES)
    now = timezone.now()
    with tenant_context(company.id):
        v = Vehicle.objects.create(plate="333CCC03")
        # давно: 30 л/100 км
        for days, km, liters in ((200, 10000, 0), (180, 11000, 300), (160, 12000, 300)):
            FuelFill.objects.create(
                vehicle=v, filled_at=now - timedelta(days=days), odometer_km=km,
                liters=Decimal(liters or 100), full_tank=True,
            )  # fmt: skip
        # за последние 30 дней: 45 л/100 км
        FuelFill.objects.create(
            vehicle=v, filled_at=now - timedelta(days=5), odometer_km=13000,
            liters=Decimal(450), full_tank=True,
        )  # fmt: skip
    rows = api.get("/api/dashboard/fuel/").json()["results"]
    assert len(rows) == 1
    row = rows[0]
    assert row["plate"] == "333CCC03" and row["per100"] == "45.0" and row["high"] is True
    assert row["usual"] == "35.0"  # (300 + 300 + 450) / 3000 км


def test_missing_docs_for_completed_orders(make_company):
    company, _, api = make_company("Документы", modules=MODULES)
    order, _ = order_with_trip(company)
    with tenant_context(company.id):
        type(order).objects.filter(pk=order.pk).update(
            status=hv(company, "order_status", "Завершён")
        )
    data = api.get("/api/dashboard/docs/").json()
    assert data["checks"] == ["cmr", "invoice", "act"]
    assert data["count"] == 1
    assert data["results"][0]["missing"] == ["cmr", "invoice", "act"]
    assert data["results"][0]["url"] == f"/orders/{order.pk}"
