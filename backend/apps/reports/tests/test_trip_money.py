"""Деньги рейса: зарплата входит в расходы один раз, доход делится между рейсами заказа."""

from datetime import date
from decimal import Decimal

import pytest

from apps.core.models import Company
from apps.finance.expenses import create_expense
from apps.finance.models import ExchangeRate, Expense, Income
from apps.finance.tests.p2_helpers import enable_new
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.models import Order, Trip, TripConsignment
from apps.reports import accounting as acc
from apps.reports.models import DriverAdvance, DriverPayout, ReportLine, TripReport
from apps.reports.tests.test_payroll import DEC, ctx, finish, rate  # noqa: F401
from apps.reports.tests.test_reports import rc  # noqa: F401
from apps.reports.tests.test_sheet_report import _hb

pytestmark = pytest.mark.django_db


@pytest.fixture
def money(rc, ctx):  # noqa: F811
    api = rc[1]
    company, driver, trip, vehicle = ctx
    order = Order.objects.filter(consignments__trip_links__trip=trip).distinct().get()
    OrderService.objects.filter(order=order, is_base=True).update(
        income=1_000_000, date=date(2026, 12, 1)
    )
    finish(trip, vehicle, 1, 5, 500)

    def get():
        r = api.get(f"/api/trips/{trip.pk}/money/")
        assert r.status_code == 200, r.content
        return r.json()

    return company, driver, trip, order, get


def spend(company, trip, amount, category="ROAD", cur="KZT"):
    return create_expense(
        Company.objects.get(pk=company.pk), title="Расход", trip=trip, amount=amount, user=None,
        category=_hb("expense_category", category), currency=_hb("currency", cur),
        expense_date=date(2026, 12, 3), perms=("finance.backdate",),
    )  # fmt: skip


def codes(body):
    return [i["code"] for i in body["issues"]]


def test_salary_is_a_trip_cost_without_advances(money):
    company, driver, trip, _, get = money
    spend(company, trip, 100_000)
    rate(driver, per_km=100, per_day=2000, per_trip=5000)
    DriverAdvance.objects.create(
        driver=driver, trip=trip, amount=30_000, currency=_hb("currency", "KZT"),
        given_on=date(2026, 12, 2),
    )  # fmt: skip
    body = get()
    assert body["salary"]["value"] == "65000.00"  # 500 км + 5 дней + рейс, аванс не влияет
    assert (body["income_total"], body["costs_total"], body["profit"]) == (
        "1000000.00", "165000.00", "835000.00",
    )  # fmt: skip
    assert body["margin_pct"] == "83.50"


def test_salary_equals_payroll_and_keeps_paid_rate(money):
    _, driver, _, _, get = money
    rate(driver, per_km=100)
    DriverPayout.objects.create(
        driver=driver, month=DEC, amount=1, calculated=1, paid_on=date(2026, 12, 6),
        per_km=70, per_day=0, per_trip=0, currency=_hb("currency", "KZT"),
    )  # fmt: skip
    assert get()["salary"]["value"] == "35000.00"


def test_salary_in_other_currency_and_missing_rate(money):
    _, driver, _, _, get = money
    rate(driver, cur="RUB", per_trip=10_000)
    body = get()
    assert body["salary"]["value"] is None and "no_fx" in codes(body)
    ExchangeRate.objects.create(currency=_hb("currency", "RUB"), date=date(2026, 12, 1), rate=5)
    body = get()
    assert body["salary"]["value"] == "50000.00" and "no_fx" not in codes(body)


def test_salary_states(money):
    _, driver, trip, _, get = money
    assert get()["salary"] == {"state": "no_rate"}
    rate(driver, per_trip=5000)
    Trip.objects.filter(pk=trip.pk).update(completed_at=None)
    assert get()["salary"] == {"state": "later"}
    cfg = acc.get_settings()
    cfg.salary_in_trip = False
    cfg.save()
    body = get()
    assert body["salary"] == {"state": "off"} and body["profit"] == "1000000.00"


def test_manual_salary_is_flagged_but_driver_report_lines_are_not(money):
    company, driver, trip, order, get = money
    rate(driver, per_trip=5000)
    e = spend(company, trip, 20_000, "DRIVER")
    assert "double_salary" in codes(get())
    report = TripReport.objects.create(trip=trip, status=TripReport.ACCEPTED)
    ReportLine.objects.create(
        report=report, kind="expense", category=e.category, amount=20_000, currency=e.currency,
        spent_on=date(2026, 12, 3), expense=e,
    )  # fmt: skip
    assert codes(get()) == []  # суточные из отчёта - не зарплата
    OrderService.objects.create(order=order, title="Зарплата водителя", expense=5000)
    assert "double_salary" in codes(get())


def test_lines_not_in_ledger_are_shown_but_not_counted(money):
    _, driver, trip, _, get = money
    rate(driver, per_trip=5000)
    assert "no_report" in codes(get())
    report = TripReport.objects.create(trip=trip, status=TripReport.SUBMITTED)
    ReportLine.objects.create(
        report=report, kind="expense", category=_hb("expense_category", "ROAD"), amount=700,
        currency=_hb("currency", "RUB"), spent_on=date(2026, 12, 3),
    )  # fmt: skip
    body = get()
    assert body["issues"] == [{"code": "pending", "sums": {"RUB": "700.00"}}]
    assert body["costs_total"] == "5000.00"


def test_order_with_two_trips_is_split(money):
    _, driver, trip, order, get = money
    second = Trip.objects.get(pk=trip.pk)
    second.pk, second.number, second.completed_at = None, "T-2", None
    second._state.adding = True
    second.save()
    link = TripConsignment.objects.filter(trip=trip).first()
    link.pk, link.trip = None, second
    link._state.adding = True
    link.save()
    OrderService.objects.create(order=order, title="Страховка", expense=10_000)
    body = get()
    assert body["income"][0]["parts"] == 2 and body["income_total"] == "500000.00"
    assert body["costs"] == [{"kind": "orders", "title": "", "value": "5000.00"}]


def test_carrier_price_counts_once(money):
    company, _, trip, order, get = money
    from apps.forwarding.models import Carrier

    carrier = Carrier.objects.create(name="Перевозчик")
    Trip.objects.filter(pk=trip.pk).update(carrier=carrier, carrier_price=300_000, driver=None)
    body = get()
    assert body["costs"] == [{"kind": "carrier", "title": "", "value": "300000.00"}]
    assert body["salary"] is None
    line = OrderService.objects.create(
        order=order, title="Перевозка", category="Перевозка", expense=310_000
    )
    assert body["costs_total"] == "300000.00" and get()["costs_total"] == "310000.00"
    OrderService.objects.filter(pk=line.pk).update(trip=trip)
    assert get()["costs"] == [{"kind": "carrier", "title": "", "value": "310000.00"}]


def test_new_engine_reads_incomes_and_allocations(money):
    company, driver, trip, order, get = money
    enable_new(company)
    Income.objects.filter(order=order).delete()
    Income.objects.create(
        order=order, kind="freight", title="Перевозка", amount=Decimal(800_000),
        currency=_hb("currency", "KZT"),
    )  # fmt: skip
    rate(driver, per_trip=5000)
    e = spend(company, trip, 40_000)
    e.allocations.create(company=company, order=order, amount=15_000)
    body = get()
    # расход рейса с долей на заказ считается один раз
    assert (body["income_total"], body["costs_total"]) == ("800000.00", "45000.00")
    assert Expense.objects.count() == 1


def test_other_company_and_no_permission(money, rc, make_company):  # noqa: F811
    trip, drv = money[2], rc[3]
    assert drv.get(f"/api/trips/{trip.pk}/money/").status_code == 403
    from apps.drivers.tests.test_mobile import app_company

    _, _, other = app_company(make_company, "Other")
    assert other.get(f"/api/trips/{trip.pk}/money/").status_code in (403, 404)


def test_small_transport_line_does_not_hide_carrier_price(money):
    """«Подача» 30 000 с категорией «Перевозка» не заменяет 300 000 перевозчика."""
    from apps.forwarding.models import Carrier

    _, _, trip, order, get = money
    carrier = Carrier.objects.create(name="Перевозчик")
    Trip.objects.filter(pk=trip.pk).update(carrier=carrier, carrier_price=300_000, driver=None)
    line = OrderService.objects.create(
        order=order, title="Подача", category="Перевозка", expense=30_000
    )
    assert get()["costs_total"] == "330000.00"
    # строка этого рейса закрывает часть цены: недостающее добавляется, а не пропадает
    OrderService.objects.filter(pk=line.pk).update(trip=trip)
    assert get()["costs_total"] == "300000.00"
