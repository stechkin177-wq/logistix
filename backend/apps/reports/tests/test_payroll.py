"""Зарплата за период: дни без двойного счёта, пересчёт валют, предупреждения."""

from datetime import date, datetime, timedelta

import pytest
from django.utils import timezone

from apps.core.tenancy import tenant_context
from apps.finance.models import ExchangeRate
from apps.fleet.models import MileageReading, Vehicle
from apps.forwarding.models import Trip
from apps.reports import accounting
from apps.reports.models import DriverAdvance, DriverRate
from apps.reports.tests.test_reports import rc  # noqa: F401
from apps.reports.tests.test_sheet_report import _hb

pytestmark = pytest.mark.django_db
DEC = (date(2026, 12, 1), date(2026, 12, 31))


def at(day, hour=12):
    return timezone.make_aware(datetime(2026, 12, day, hour))


@pytest.fixture
def ctx(rc):  # noqa: F811
    company, _, driver, _, trip = rc
    with tenant_context(company.pk):
        vehicle = Vehicle.objects.create(plate="111AAA01", make="Volvo", model="FH", year=2020)
        yield company, driver, Trip.objects.get(pk=trip["id"]), vehicle


def finish(trip, vehicle, first, last, km):
    Trip.objects.filter(pk=trip.pk).update(vehicle=vehicle, completed_at=at(last))
    base = 1000 * trip.pk
    for when, odo, src in ((at(first), base, MileageReading.TRIP_START),
                           (at(last), base + km, MileageReading.TRIP_END)):  # fmt: skip
        MileageReading.objects.create(
            vehicle=vehicle, trip=trip, recorded_at=when, odometer_km=odo, source=src
        )


def rate(driver, cur="KZT", **kw):
    DriverRate.objects.create(driver=driver, currency=_hb("currency", cur), **kw)


def test_shared_day_of_two_trips_is_paid_once(ctx):
    _, driver, trip, vehicle = ctx
    second = Trip.objects.get(pk=trip.pk)
    second.pk = None
    second.number = "T-2"
    second._state.adding = True
    second.save()
    finish(trip, vehicle, 1, 5, 500)
    finish(second, vehicle, 5, 7, 300)
    rate(driver, per_km=10, per_day=1000, per_trip=5000)
    row = accounting.payroll(*DEC)[0]
    assert (row["trips"], row["km"], row["days"]) == (2, 800, 7)  # 5 декабря один раз
    assert row["accrued"] == 800 * 10 + 7 * 1000 + 2 * 5000
    assert sum(r["amount"] for r in row["trip_rows"]) == row["accrued"]


def test_missing_km_and_report_are_flagged(ctx):
    _, driver, trip, _ = ctx
    Trip.objects.filter(pk=trip.pk).update(completed_at=at(3))
    rate(driver, per_km=10, per_day=5)
    row = accounting.payroll(*DEC)[0]
    assert row["trip_rows"][0]["issues"] == ["no_km", "no_start", "no_report"] and row["issues"] == 1


def test_advances_in_other_currency_are_converted_or_flagged(ctx):
    _, driver, trip, _ = ctx
    Trip.objects.filter(pk=trip.pk).update(completed_at=at(3))
    rate(driver, per_trip=300000)
    ExchangeRate.objects.create(currency=_hb("currency", "RUB"), rate="5.6", date="2026-01-01")
    for amount, cur in ((50000, "KZT"), (10000, "RUB"), (100, "CNY")):
        DriverAdvance.objects.create(
            driver=driver, amount=amount, currency=_hb("currency", cur), given_on=date(2026, 12, 2)
        )
    DriverAdvance.objects.create(  # другой месяц не входит
        driver=driver, amount=1, currency=_hb("currency", "KZT"),
        given_on=DEC[0] - timedelta(days=1),
    )  # fmt: skip
    row = accounting.payroll(*DEC)[0]
    assert row["advances"] == {"KZT": 50000.0, "RUB": 10000.0, "CNY": 100.0}
    assert row["advances_total"] == 106000.0 and row["to_pay"] == 194000.0
    assert row["no_rate_for"] == {"CNY": 100.0}  # нет курса: не вычтено и показано


def test_no_rate_still_shows_advances(ctx):
    _, driver, _, _ = ctx
    DriverAdvance.objects.create(
        driver=driver, amount=700, currency=_hb("currency", "KZT"), given_on=date(2026, 12, 2)
    )
    row = accounting.payroll(*DEC)[0]
    assert row["to_pay"] is None and row["advances"] == {"KZT": 700.0} and row["rate"]["currency"] == ""
