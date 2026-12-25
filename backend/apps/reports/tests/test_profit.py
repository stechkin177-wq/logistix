"""Полная прибыль: рейс, заказ, месяц и машина сходятся, ни одна сумма не считается дважды."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.core.models import Company
from apps.core.tenancy import tenant_context
from apps.drivers.models import Driver
from apps.finance import shadow
from apps.finance.expenses import create_expense
from apps.finance.models import ExchangeRate, Income
from apps.finance.tests.helpers import make_order
from apps.finance.tests.p2_helpers import enable_new, set_engine
from apps.fleet.models import Vehicle
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.models import Carrier, Consignment, Order, Trip, TripConsignment
from apps.forwarding.tests.test_orders import _svc_cargo
from apps.forwarding.tests.test_trips import svc_create
from apps.reports.models import DriverRate, TripReport
from apps.reports.tests.test_sheet_report import _hb

pytestmark = pytest.mark.django_db
MODULES = ["logistics", "forwarding", "finance", "fleet", "drivers", "documents"]
NOV = "profit_from=2026-11-01&profit_to=2026-11-30"
OCT = "profit_from=2026-10-01&profit_to=2026-10-31"


class Firm:
    """Смешанная компания, новый расчёт с 01.11.2026."""

    def __init__(self, company, api):
        self.company, self.api = company, api
        Company.objects.filter(pk=company.pk).update(
            activity="forwarder_carrier", full_profit_from=date(2026, 11, 1)
        )
        with tenant_context(company.pk):
            self.kzt = _hb("currency", "KZT")

    def __enter__(self):
        self._ctx = tenant_context(self.company.pk)
        self._ctx.__enter__()
        return self

    def __exit__(self, *a):
        self._ctx.__exit__(*a)

    def order(self, income, day="2026-11-02"):
        order = make_order(self.company, consignments=[_svc_cargo()])
        with tenant_context(self.company.pk):
            OrderService.objects.filter(order=order, is_base=True).update(income=income, date=day)
        return order

    def trip(self, orders, done="2026-11-20", **fields):
        with tenant_context(self.company.pk):
            ids = list(Consignment.objects.filter(order__in=orders).values_list("pk", flat=True))
        trip = svc_create(self.company, ids)
        with tenant_context(self.company.pk):
            moment = done and timezone.make_aware(datetime.fromisoformat(f"{done}T12:00"))
            Trip.objects.filter(pk=trip.pk).update(completed_at=moment, **fields)
            return Trip.objects.get(pk=trip.pk)

    def spend(self, amount, trip=None, code="ROAD", day="2026-11-10", cur=None):
        return create_expense(
            Company.objects.get(pk=self.company.pk), title="Расход", trip=trip, amount=amount,
            category=_hb("expense_category", code), currency=cur or self.kzt, user=None,
            expense_date=date.fromisoformat(day), perms=("finance.backdate",),
        )  # fmt: skip

    def line(self, order, expense, day="2026-11-10", trip=None, category="Перевозка"):
        return OrderService.objects.create(
            order=order, title=category, category=category, expense=expense, date=day, trip=trip
        )

    def profit(self, period=NOV):
        r = self.api.get(f"/api/dashboard/profit/?{period}&rows=1")
        assert r.status_code == 200, r.content
        return r.json()

    def month(self, period=NOV):
        """Прибыль периода во всех местах: она обязана совпадать."""
        s = self.api.get(f"/api/dashboard/summary/?{period}").json()["month_profit"]
        dates = period.replace("profit_from", "date_from").replace("profit_to", "date_to")
        f = self.api.get(f"/api/finance/summary/?{dates}").json()
        assert Decimal(s) == Decimal(f["month_profit_kzt"])
        assert Decimal(f["income_kzt"]) - Decimal(f["expense_kzt"]) == Decimal(s)
        return Decimal(s)

    def of(self, order):
        return self.api.get(f"/api/orders/{order.pk}/").json()


@pytest.fixture
def firm(make_company):
    company, _, api = make_company("Прибыль", modules=MODULES)
    return Firm(company, api)


def k(x):
    return Decimal(x) * 1000


def test_month_from_the_mockup(firm):
    """Числа утверждённого макета: 1316 = свои 916 + наёмные 400; машины 713 и 203."""
    with firm:
        v123, v456 = Vehicle.objects.create(plate="123"), Vehicle.objects.create(plate="456")
        carrier = Carrier.objects.create(name="ТОО Перевозчик")
        driver = Driver.objects.create(full_name="Иванов")
        DriverRate.objects.create(driver=driver, per_trip=k(100), currency=firm.kzt)
    own = []
    for income, cost, vehicle in ((950, 517, v123), (900, 517, v456), (780, 440, v123)):
        trip = firm.trip([firm.order(k(income))], vehicle=vehicle, driver=driver)
        with firm:
            firm.spend(k(cost - 100), trip, "FUEL")
        own.append(trip)
    for income, cost in ((900, 700), (1200, 1000)):
        order = firm.order(k(income))
        trip = firm.trip([order], carrier=carrier, carrier_price=k(cost))
        with firm:
            firm.line(order, k(cost), trip=trip)
    with firm:
        TripReport.objects.create(trip=own[0], status=TripReport.ACCEPTED)
        TripReport.objects.create(trip=own[1], status=TripReport.ACCEPTED)
    for path, vehicle, cost, extra in (
        ("service-records", v456, 180, {
            "kind": "repair", "title": "Ремонт", "status": "done", "done_date": "2026-11-15"}),
        ("insurances", v123, 60, {"kind": "osago", "paid_on": "2026-11-03"}),
    ):  # fmt: skip
        r = firm.api.post(
            f"/api/{path}/",
            {"vehicle": vehicle.pk, "cost": f"{cost} 000,00", **extra},
            format="json",
        )
        assert r.status_code == 201, r.content
        assert Decimal(r.json()["cost"]) == k(cost)
    data = firm.profit()
    assert Decimal(data["profit"]) == firm.month() == k(1316)
    assert Decimal(data["parts"]["own"]["profit"]) == k(916)
    assert Decimal(data["parts"]["hired"]["profit"]) == k(400)
    assert Decimal(data["parts"]["rest"]["profit"]) == 0
    assert data["preliminary"] == 1 and data["trips"] == 5
    fleet = firm.api.get(f"/api/dashboard/fleet-money/?{NOV}").json()
    assert [(v["plate"], Decimal(v["profit"])) for v in fleet["vehicles"]] == [
        ("123", k(713)), ("456", k(203)),
    ]  # fmt: skip
    assert fleet["vehicles"][1]["parts"]["other"] == [{"title": "Ремонт", "value": "180000.00"}]
    assert Decimal(fleet["own"]["profit"]) == k(916) and fleet["own"]["trips"] == 3
    # экран «Из чего сложилась» складывается в ту же прибыль
    rows = sum(Decimal(r["profit"]) for r in data["rows"])
    other = sum(Decimal(e["value"]) for e in data["expenses"])
    assert rows - other == k(1316)
    # и прибыль рейса на его странице та же, что в списке
    for r in data["rows"]:
        page = firm.api.get(f"/api/trips/{r['id']}/money/").json()
        assert page["profit"] == r["profit"]


def test_order_takes_equal_share_of_trip_costs(firm):
    with firm:
        driver = Driver.objects.create(full_name="Иванов")
        DriverRate.objects.create(driver=driver, per_trip=50_001, currency=firm.kzt)
    a, b = firm.order(500_000), firm.order(300_000)
    trip = firm.trip([a, b], driver=driver)
    with firm:
        firm.spend(100_000, trip, "FUEL")
        firm.spend(40_000)  # без рейса - заказ не уменьшает
    one, two = firm.of(a), firm.of(b)
    assert (one["cost"], two["cost"]) == ("75000.50", "75000.50")
    assert one["preliminary"] == "report"
    listed = {r["id"]: r for r in firm.api.get("/api/orders/").json()["results"]}
    assert listed[a.pk]["profit"] == one["profit"] == "424999.50"
    assert firm.month() == 800_000 - 150_001 - 40_000
    money = firm.api.get(f"/api/orders/{a.pk}/money/").json()
    assert money["cost"] == "75000.50" and money["trips"][0]["orders"] == 2
    assert [(c["kind"], c["title"], c["value"]) for c in money["costs"]] == [
        ("expense", "Топливо", "50000.00"), ("salary", "", "25000.50"),
    ]  # fmt: skip
    assert money["trips"][0]["profit"] == one["profit"]
    with firm:
        TripReport.objects.create(trip=trip, status=TripReport.ACCEPTED)
    assert firm.of(a)["preliminary"] is None


def test_order_with_two_trips_counts_each_in_its_month(firm):
    with firm:
        carrier = Carrier.objects.create(name="П")
    order = firm.order(100_001)
    firm.trip([order], carrier=carrier, carrier_price=10_000)
    # второй рейс того же груза завершён в декабре
    second = firm.trip([firm.order(0)], done="2026-12-05", carrier=carrier, carrier_price=20_000)
    with firm:
        TripConsignment.objects.filter(trip=second).update(
            consignment=Consignment.objects.get(order=order)
        )
    dec = "profit_from=2026-12-01&profit_to=2026-12-31"
    nov, last = firm.month(), firm.month(dec)
    assert (nov, last) == (Decimal("40000.50"), Decimal("30000.50"))
    assert nov + last == Decimal(firm.of(order)["profit"]) == 70_001


def test_boundary_counts_every_sum_once(firm):
    """Октябрь - прежний расчёт (по датам строк), ноябрь - новый: итог двух месяцев полный."""
    with firm:
        carrier = Carrier.objects.create(name="П")
    # рейс перешёл границу: доход уже вошёл в октябрь, расход - ноябрьский
    crossing = firm.order(1_000, day="2026-10-25")
    trip = firm.trip([crossing], carrier=carrier, done="2026-11-03")
    # рейс завершён в октябре, а строка расхода - ноябрьская
    late = firm.order(500, day="2026-10-10")
    old = firm.trip([late], carrier=carrier, done="2026-10-20")
    with firm:
        firm.line(crossing, 600, day="2026-11-04", trip=trip)
        firm.line(late, 200, day="2026-11-06", trip=old)
    assert firm.month(OCT) == 1_500
    assert firm.month(NOV) == -800
    both = "profit_from=2026-10-01&profit_to=2026-11-30"
    assert firm.month(both) == 700
    rows = {(r["kind"], r["number"]): r for r in firm.profit()["rows"]}
    assert rows["trip", trip.number]["earlier"] == "1000.00"
    assert rows["trip", trip.number]["profit"] == "-600.00"
    assert rows["late", old.number]["profit"] == "-200.00"
    # сам заказ показывает настоящую прибыль целиком
    assert firm.of(crossing)["profit"] == "400.00" and firm.of(late)["profit"] == "300.00"
    assert firm.profit(both)["old"]["profit"] == "1500.00"
    fleet = firm.api.get(f"/api/dashboard/fleet-money/?{both}").json()
    assert fleet["hired"]["profit"] == "700.00"


def test_old_trips_keep_their_profit(firm):
    with firm:
        driver = Driver.objects.create(full_name="Иванов")
        DriverRate.objects.create(driver=driver, per_trip=50_000, currency=firm.kzt)
    order = firm.order(300_000, day="2026-10-05")
    trip = firm.trip([order], driver=driver, done="2026-10-20")
    with firm:
        firm.spend(100_000, trip, "FUEL", day="2026-10-12")
    assert firm.of(order)["profit"] == "300000.00" and firm.month(OCT) == 300_000
    assert firm.month(NOV) == 0
    assert firm.profit(OCT)["full"] is False
    money = firm.api.get(f"/api/orders/{order.pk}/money/").json()
    assert money["trips"][0]["full"] is False and money["cost"] == "0.00"
    # перенос начала назад включает расходы рейса; дата меняется в настройках
    r = firm.api.patch("/api/company/settings/", {"full_profit_from": "2026-10-01"}, format="json")
    assert r.status_code == 200 and r.json()["full_profit_from"] == "2026-10-01"
    assert firm.of(order)["profit"] == "150000.00" and firm.month(OCT) == 150_000


def test_unfinished_cancelled_and_order_without_trip(firm):
    running = firm.order(1_000)
    firm.trip([running], done=None, own_transport=True)
    gone = firm.order(2_000)
    trip = firm.trip([gone], done=None, own_transport=True)
    with firm:
        firm.spend(300, trip)
        cancelled = _hb("trip_status", "CANCELLED")
        Trip.objects.filter(pk=trip.pk).update(status=cancelled)
        order = Order.objects.get(pk=gone.pk)
        order.status = _hb("order_status", "completed")
        order.completed_at = timezone.make_aware(datetime(2026, 11, 12, 9))
        order.save()
    data = firm.profit()
    # рейс в пути не считается; отменённый - его расход виден отдельно, заказ закрыт без рейса
    assert [(r["kind"], r["profit"]) for r in data["rows"]] == [("order", "2000.00")]
    assert [(e["trip"], e["value"]) for e in data["expenses"]] == [(trip.number, "300.00")]
    assert firm.month() == 1_700


def test_foreign_currency_and_missing_rate(firm):
    with firm:
        rub = _hb("currency", "RUB")
        trip = firm.trip([firm.order(100_000)], own_transport=True)
        usd, eur = _hb("currency", "USD"), _hb("currency", "EUR")
        ExchangeRate.objects.create(currency=rub, date=date(2026, 11, 1), rate=5)
        ExchangeRate.objects.create(currency=usd, date=date(2026, 11, 1), rate=500)
        firm.spend(1_000, trip, "ROAD", cur=rub)
        firm.spend(10, None, "TAX", cur=usd)
    data = firm.profit()
    assert data["trip_costs"] == "5000.00" and data["other_costs"] == "5000.00"
    assert firm.month() == 90_000 and data["no_fx"] == {}
    with firm:
        carrier = Carrier.objects.create(name="П")
    firm.trip([firm.order(0)], carrier=carrier, carrier_price=3, currency=eur)
    # без курса сумма в прибыль не входит, и об этом сказано
    assert firm.month() == 90_000 and firm.profit()["no_fx"] == {"EUR": "3.00"}


def test_order_list_queries_do_not_grow(firm):
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    with firm:
        driver = Driver.objects.create(full_name="Иванов")
        DriverRate.objects.create(driver=driver, per_trip=100, currency=firm.kzt)

    def add():
        trip = firm.trip([firm.order(1_000)], driver=driver)
        with firm:
            firm.spend(10, trip, "FUEL")

    def count(url):
        with CaptureQueriesContext(connection) as q:
            assert firm.api.get(url).status_code == 200
        return len(q)

    add()
    add()
    urls = ("/api/orders/", f"/api/dashboard/profit/?{NOV}&rows=1")
    [count(u) for u in urls]  # первый вызов прогревает кеш прав и модулей
    few = [count(u) for u in urls]
    for _ in range(4):
        add()
    assert [count(u) for u in urls] == few
    assert {o["profit"] for o in firm.api.get("/api/orders/").json()["results"]} == {"890.00"}


def test_new_engine_gives_the_same_picture(firm):
    enable_new(firm.company)
    with firm:
        carrier = Carrier.objects.create(name="П")
    order = firm.order(0)
    trip = firm.trip([order], carrier=carrier)
    with firm:
        Income.objects.filter(order=order).delete()
        Income.objects.create(
            order=order, kind="freight", title="Перевозка", amount=Decimal(800),
            currency=firm.kzt, status="recognized", recognized_on=date(2026, 10, 30),
        )  # fmt: skip
        e = firm.spend(500, trip)
        e.allocations.create(company=firm.company, order=order, trip=trip, amount=300)
        shared = firm.spend(70)
        shared.allocations.create(company=firm.company, order=order, amount=50)
    # доход вошёл в октябрь; в ноябре - расходы рейса, доля заказа и остаток без рейса
    assert firm.month(OCT) == 800
    assert firm.month() == -500 - 50 - 20
    assert firm.of(order)["cost"] == "550.00"


def test_shadow_mirror_is_not_counted_twice(firm):
    set_engine(firm.company, "shadow")
    with firm:
        carrier = Carrier.objects.create(name="П")
    order = firm.order(1_000)
    trip = firm.trip([order], carrier=carrier, carrier_price=600)
    with firm:
        firm.line(order, 600, trip=trip)
        shadow.mirror_order(order, "test")
    assert firm.month() == 400
    assert firm.api.get(f"/api/trips/{trip.pk}/money/").json()["profit"] == "400.00"


def test_cost_edit_and_removal_change_month(firm):
    with firm:
        v = Vehicle.objects.create(plate="123")
    r = firm.api.post(
        "/api/insurances/", {"vehicle": v.pk, "kind": "kasko", "cost": "1000", "paid_on": "2026-11-05"},
        format="json",
    )  # fmt: skip
    pk = r.json()["id"]
    assert firm.month() == -1_000
    r = firm.api.patch(
        f"/api/insurances/{pk}/", {"cost": "700", "paid_on": "2026-11-05"}, format="json"
    )
    assert r.status_code == 200 and firm.month() == -700
    assert (
        firm.api.patch(f"/api/insurances/{pk}/", {"notes": "x"}, format="json").status_code == 200
    )
    assert firm.month() == -700
    assert firm.api.delete(f"/api/insurances/{pk}/").status_code == 204
    assert firm.month() == 0


def test_order_money_of_other_company_is_hidden(firm, make_company):
    other = make_company("Чужая", modules=MODULES)[2]
    order = firm.order(1_000)
    assert other.get(f"/api/orders/{order.pk}/money/").status_code == 404


def test_profit_months_match_the_money_card(firm, monkeypatch):
    """График дашборда: каждый месяц - та же прибыль, что в сводке; сравнение - те же дни."""
    from apps.reports import profit_month

    monkeypatch.setattr(profit_month.timezone, "localdate", lambda: date(2026, 11, 15))
    with firm:
        firm.trip([firm.order(1000)], done="2026-11-10")
        firm.order(300, day="2026-10-05")
        firm.order(500, day="2026-10-25")
        data = firm.api.get("/api/dashboard/profit-months/").json()
        months = {m["month"]: Decimal(m["profit"]) for m in data["months"]}
        assert list(months) == ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]
        assert months["2026-10"] == firm.month(OCT) == Decimal(800)
        assert months["2026-11"] == firm.month(NOV) == Decimal(1000)
        assert data["currency"] == "KZT"
        assert data["prev_same_days"] == {"to": "2026-10-15", "profit": "300.00"}
