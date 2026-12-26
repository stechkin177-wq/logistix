"""Напоминания, пробег и расход: случаи, найденные проверкой."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.tenancy import tenant_context
from apps.fleet import maintenance, services
from apps.fleet.models import MileageReading, ServiceRecord, Vehicle
from apps.fleet.tests.test_fuel_stats import fills

pytestmark = pytest.mark.django_db


@pytest.fixture
def vehicle(company):
    with tenant_context(company.id):
        yield Vehicle.objects.create(plate="777AAA01", initial_odometer_km=100000)


def test_wrong_odometer_in_a_fill_does_not_spoil_consumption(vehicle):
    # ошибка в показании (108000 вместо 10800) не обрывает расчёт следующих заправок
    stats = fills(vehicle, ("300", 10000, True), ("130", 108000, True), ("150", 11000, True),
                  ("150", 11500, True))  # fmt: skip
    assert stats["distance_km"] == 1500
    assert stats["average_l_per_100km"] == Decimal("28.67")


def test_rule_with_km_interval_and_no_odometer_is_not_ok(company):
    with tenant_context(company.id):
        car = Vehicle.objects.create(plate="000BBB01")
        rule = maintenance.MaintenanceRule.objects.create(title="Масло", interval_km=10000)
        ServiceRecord.objects.create(
            vehicle=car, rule=rule, title="Масло", kind="oil", status="done", done_date=timezone.localdate()
        )
        row = next(r for r in maintenance.rules_status(vehicle_id=car.pk))
        assert row["state"] == "no_km"


def test_future_service_date_is_rejected(vehicle):
    maintenance.check_done_date(timezone.localdate())
    with pytest.raises(ValidationError):
        maintenance.check_done_date(timezone.localdate() + timedelta(days=2))


def test_second_manual_service_does_not_hide_the_first(vehicle):
    today = timezone.localdate()
    ServiceRecord.objects.create(vehicle=vehicle, title="Масло", kind="oil", status="done", done_date=today,
                                 next_due_date=today + timedelta(days=3))  # fmt: skip
    ServiceRecord.objects.create(vehicle=vehicle, title="Тормоза", kind="other", status="done", done_date=today)
    titles = [s.title for s in services.manual_services([vehicle.pk])]
    assert "Масло" in titles
    assert any("Масло" in str(r["title"]) for r in services.reminders())


def test_latest_odometer_for_many_vehicles(vehicle):
    MileageReading.objects.create(
        vehicle=vehicle, odometer_km=101000, recorded_at=timezone.now(), source="trip_end"
    )
    other = Vehicle.objects.create(plate="777AAA02", initial_odometer_km=5)
    assert services.odometers([vehicle.pk, other.pk]) == {vehicle.pk: 101000, other.pk: 5}
