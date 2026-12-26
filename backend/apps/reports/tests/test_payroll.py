"""Зарплата за период: дни без двойного счёта, пересчёт валют, предупреждения."""

from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.tenancy import tenant_context
from apps.finance.models import ExchangeRate
from apps.fleet.models import MileageReading, Vehicle
from apps.forwarding.models import Trip
from apps.reports import payroll as pay
from apps.reports.models import DriverAdvance, DriverRate
from apps.reports.tests.test_reports import rc  # noqa: F401
from apps.reports.tests.test_sheet_report import _hb

pytestmark = pytest.mark.django_db
DEC = date(2026, 12, 1)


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
    row = pay.payroll(DEC)[0]
    assert (row["trips"], row["km"], row["days"]) == (2, 800, 7)  # 5 декабря один раз
    assert row["accrued"] == 800 * 10 + 7 * 1000 + 2 * 5000
    assert sum(r["amount"] for r in row["trip_rows"]) == row["accrued"]


def test_missing_km_and_report_are_flagged(ctx):
    _, driver, trip, _ = ctx
    Trip.objects.filter(pk=trip.pk).update(completed_at=at(3))
    rate(driver, per_km=10, per_day=5)
    row = pay.payroll(DEC)[0]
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
    DriverAdvance.objects.create(  # долг прошлого месяца переходит в этот
        driver=driver, amount=1, currency=_hb("currency", "KZT"),
        given_on=DEC - timedelta(days=1),
    )  # fmt: skip
    row = pay.payroll(DEC)[0]
    assert row["advances"] == {"KZT": 50000.0, "RUB": 10000.0, "CNY": 100.0}
    assert row["advances_total"] == 106000.0 and row["carry_total"] == -1.0
    assert row["to_pay"] == 193999.0
    assert row["no_rate_for"] == {"CNY": 100.0}  # нет курса: не вычтено и показано


def test_no_rate_still_shows_advances(ctx):
    _, driver, _, _ = ctx
    DriverAdvance.objects.create(
        driver=driver, amount=700, currency=_hb("currency", "KZT"), given_on=date(2026, 12, 2)
    )
    row = pay.payroll(DEC)[0]
    assert row["to_pay"] is None and row["advances"] == {"KZT": 700.0} and row["rate"]["currency"] == ""


NOV, JAN = date(2026, 11, 1), date(2027, 1, 1)


def advance(driver, amount, day, cur="KZT"):
    return DriverAdvance.objects.create(
        driver=driver, amount=amount, currency=_hb("currency", cur), given_on=day
    )


def one(month):
    rows = pay.payroll(month)
    return rows[0] if rows else None


@pytest.fixture
def today(monkeypatch):
    monkeypatch.setattr(pay.timezone, "localdate", lambda *a: date(2027, 1, 20))


def do_pay(driver, amount, month=DEC, expected=None):
    amount = Decimal(amount)
    return pay.pay(driver, month, amount, date(2027, 1, 5), Decimal(expected or amount), None)


def test_debt_moves_until_worked_off(ctx):
    _, driver, trip, _ = ctx
    rate(driver, per_trip=1000)
    advance(driver, 1500, date(2026, 11, 10))
    Trip.objects.filter(pk=trip.pk).update(completed_at=at(3))
    assert one(NOV)["to_pay"] == -1500
    row = one(DEC)
    assert row["carry_total"] == -1500 and row["to_pay"] == -500
    assert one(JAN)["to_pay"] == -500 and one(JAN)["trips"] == 0


def test_unpaid_plus_stays_in_its_month(ctx):
    _, driver, trip, _ = ctx
    rate(driver, per_trip=1000)
    Trip.objects.filter(pk=trip.pk).update(completed_at=at(3))
    assert one(DEC)["left"] == 1000 and one(JAN) is None


def test_payout_freezes_rate_and_late_changes_go_to_next_month(ctx, today):
    _, driver, trip, _ = ctx
    rate(driver, per_trip=1000)
    Trip.objects.filter(pk=trip.pk).update(completed_at=at(3))
    payout = do_pay(driver, 1000)
    DriverRate.objects.update(per_trip=9000)  # новая ставка прошлый месяц не трогает
    row = one(DEC)
    assert (row["to_pay"], row["left"], row["payout"]["amount"]) == (1000, 0, 1000)
    assert one(JAN) is None
    advance(driver, 300, date(2026, 12, 30))  # забытый аванс внесли после выплаты
    assert one(DEC)["left"] == -300 and one(JAN)["to_pay"] == -300
    pay.undo(payout, None)
    assert one(DEC)["to_pay"] == 8700 and one(JAN) is None


def test_partial_and_rounded_payout_carry_the_difference(ctx, today):
    _, driver, trip, _ = ctx
    rate(driver, per_trip=1000)
    Trip.objects.filter(pk=trip.pk).update(completed_at=at(3))
    payout = do_pay(driver, 600, expected=1000)
    assert one(JAN)["carry_total"] == 400 and one(JAN)["to_pay"] == 400
    pay.undo(payout, None)
    do_pay(driver, 1100, expected=1000)
    assert one(JAN)["to_pay"] == -100


def test_payout_is_refused_when_unsafe(ctx, today):
    _, driver, trip, _ = ctx
    rate(driver, per_trip=1000)
    with pytest.raises(ValidationError, match="нечего"):
        do_pay(driver, 1000)
    Trip.objects.filter(pk=trip.pk).update(completed_at=at(3))
    with pytest.raises(ValidationError, match="Расчёт изменился"):
        do_pay(driver, 900)
    with pytest.raises(ValidationError, match="не начался"):
        do_pay(driver, 1000, month=date(2027, 2, 1))
    late = advance(driver, 10, date(2026, 11, 2), "CNY")  # курса нет, и месяц прошлый
    assert one(DEC)["no_rate_for"] == {"CNY": 10.0}
    with pytest.raises(ValidationError, match="Нет курса CNY"):
        do_pay(driver, 1000)
    late.delete()
    do_pay(driver, 1000)
    with pytest.raises(ValidationError, match="уже выплачен"):
        do_pay(driver, 1000)


def test_day_shared_by_two_months_is_paid_once(ctx):
    _, driver, trip, vehicle = ctx
    second = Trip.objects.get(pk=trip.pk)
    second.pk, second.number, second._state.adding = None, "T-2", True
    second.save()
    nov30 = timezone.make_aware(datetime(2026, 11, 30, 9))
    Trip.objects.filter(pk=trip.pk).update(completed_at=nov30)
    finish(second, vehicle, 1, 2, 100)
    MileageReading.objects.filter(trip=second, source=MileageReading.TRIP_START).update(
        recorded_at=nov30 + timedelta(hours=5)
    )
    rate(driver, per_day=1000)
    assert one(NOV)["days"] == 1 and one(DEC)["days"] == 2  # 30 ноября второй раз не платим


def test_payout_api_and_permissions(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    now = timezone.localdate()
    with tenant_context(company.pk):
        Trip.objects.filter(pk=trip["id"]).update(completed_at=timezone.now())
        rate(driver, per_trip=1000)
    body = {"driver": driver.pk, "month": now.isoformat()[:7], "amount": "1000",
            "expected": "1000", "paid_on": now.isoformat()}  # fmt: skip
    assert drv.post("/api/driver-payouts/", body, format="json").status_code == 403
    assert api.post("/api/driver-payouts/", {**body, "amount": "0"}, format="json").status_code == 400
    assert api.post("/api/driver-payouts/", {**body, "paid_on": ""}, format="json").status_code == 400
    made = api.post("/api/driver-payouts/", body, format="json")
    assert made.status_code == 201, made.content
    row = api.get(f"/api/payroll/?month={body['month']}").json()["results"][0]
    assert row["payout"]["id"] == made.json()["id"] and row["left"] == 0
    assert api.delete(f"/api/driver-payouts/{made.json()['id']}/").status_code == 204
    assert api.get("/api/payroll/").json()["results"][0]["payout"] is None


def test_removed_driver_still_gets_last_salary(rc, make_company):  # noqa: F811
    """Водителя убрали в корзину: вход закрыт, но расчёт остаётся и месяц можно выплатить."""
    company, api, driver, drv, trip = rc
    now = timezone.localdate()
    with tenant_context(company.pk):
        Trip.objects.filter(pk=trip["id"]).update(completed_at=timezone.now())
        rate(driver, per_trip=1000)
        driver.delete()
    assert drv.get("/api/driver/trips/").status_code == 403
    row = api.get("/api/payroll/").json()["results"][0]
    assert row["driver_id"] == driver.pk and row["to_pay"] == 1000
    body = {"driver": driver.pk, "month": now.isoformat()[:7], "amount": "1000",
            "expected": "1000", "paid_on": now.isoformat()}  # fmt: skip
    assert api.post("/api/driver-payouts/", body, format="json").status_code == 201
    other, _, other_api = make_company("Чужая", modules=["logistics", "drivers", "finance"])
    assert other_api.post("/api/driver-payouts/", body, format="json").status_code == 404


def test_working_driver_without_trips_is_listed_to_set_rate(ctx):
    _, driver, _, _ = ctx
    month = pay.parse_month(None)
    assert pay.payroll(month) == []
    row = pay.payroll(month, everyone=True)[0]
    assert row["driver_id"] == driver.pk and row["trips"] == 0 and not row["trip_rows"]
    type(driver).objects.filter(pk=driver.pk).update(status="inactive")
    assert pay.payroll(month, everyone=True) == []
