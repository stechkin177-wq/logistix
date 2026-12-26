"""Полная прибыль: доход минус расходы рейса, зарплата водителя и расходы без рейса.

Один расчёт на рейс, заказ, месяц и машину, поэтому цифры на всех экранах сходятся.
Правила (утверждены владельцем):
1. доход и расходы рейса попадают в месяц, когда рейс завершён;
2. отчёт водителя не принят - рейс уже в прибыли, но «предварительно»;
3. общие расходы рейса и зарплата делятся поровну между заказами рейса;
4. расходы без рейса (ремонт, страховка) уменьшают прибыль месяца и машины, но не заказа;
5. новый расчёт действует с Company.full_profit_from. Рейсы, завершённые раньше, считаются
   по-прежнему (строки заказа по их датам), и ни одна сумма не считается дважды: то, что уже вошло в
   прежние месяцы, из нового месяца вычитается, а поздние суммы старых рейсов идут по своей дате.
Авансы, недостачи и выплаты - расчёты с водителем, в прибыль не входят. Только чтение."""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from django.db.models import Q
from django.utils import timezone

from apps.core.handbooks.models import HandbookValue
from apps.finance.engine import use_new_engine
from apps.finance.models import Expense, ExpenseAllocation, Income
from apps.finance.operations import CANCELLED_CODE
from apps.finance.reports_new import base_currency_code
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.models import Order, Trip, TripConsignment

from . import payroll
from .accounting import get_settings
from .models import ReportLine, TripReport

CENT = Decimal("0.01")
ZERO = Decimal(0)
CARRIER_CATEGORY = "перевозка"  # строка заказа прежнего учёта с оплатой перевозчику
TRIP_CANCELLED = "CANCELLED"
INCOME, COST = "income", "cost"
OWN, HIRED, REST = "own", "hired", "rest"


def q(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def share(value: Decimal, parts: int, index: int) -> Decimal:
    """Доля поровну с точностью до копейки: сумма долей всегда равна исходной сумме."""
    if parts <= 1:
        return value
    whole, extra = divmod(int(q(value) * 100), parts)
    return Decimal(whole + (1 if index < extra else 0)) / 100


def start_date(company) -> date:
    """С какого дня действует новый расчёт (не раньше начала учёта компании)."""
    first = company.full_profit_from
    return max(first, company.accounting_start) if company.accounting_start else first


class Sheet:
    """Перевод в базовую валюту; сумма без курса в итог не входит и попадает в no_fx."""

    def __init__(self, company):
        self.company = company
        self.base = HandbookValue.objects.get(
            handbook__code="currency", code=base_currency_code(company)
        )
        self.fx = payroll._Rates()
        self.no_fx: dict[str, Decimal] = defaultdict(Decimal)

    def convert(self, amount: Decimal, currency, on, target=None) -> Decimal | None:
        if not amount:
            return ZERO
        value, _ = self.fx.convert(self.company, amount, currency, target or self.base, on)
        return value

    def snapshot(self, obj, amount: Decimal, on) -> Decimal | None:
        """Часть дохода или расхода по его снимку курса; снимка нет - курс на дату."""
        if obj.fx_rate is not None and obj.fx_base_currency_id == self.base.pk:
            return q(amount * obj.fx_rate)
        return self.convert(amount, obj.currency, on)


@dataclass(slots=True)
class Item:
    side: str
    kind: str  # income | carrier | expense | orders (общий расход заказа) | salary
    title: str
    value: Decimal | None  # в базовой валюте; None - нет курса
    raw: Decimal
    currency: str
    order_id: int | None = None  # None - общая сумма рейса, делится поровну между заказами
    day: date | None = None
    booked: bool = False  # в прежнем расчёте входила в прибыль по своей дате
    shared: bool = False  # строка всего заказа, а не этого рейса


@dataclass
class TripSum:
    trip: Trip
    done: date | None
    orders: list[int]
    parts: dict[int, int]
    items: list[Item] = field(default_factory=list)
    salary: dict | None = None
    double_salary: bool = False
    pending: dict[str, Decimal] = field(default_factory=dict)
    no_report: bool = False

    @property
    def no_fx(self) -> dict[str, Decimal]:
        out: dict[str, Decimal] = defaultdict(Decimal)
        for i in self.items:
            if i.value is None:
                out[i.currency] += i.raw
        return dict(out)

    @property
    def preliminary(self) -> str | None:
        """Почему сумма ещё не окончательная: open - рейс идёт, report - отчёт не принят."""
        if self.trip.carrier_id:
            return None
        if self.done is None:
            return "open"
        return "report" if self.trip.driver_id and (self.pending or self.no_report) else None

    def of_order(self, order_id: int) -> list[tuple[Item, Decimal | None]]:
        """Суммы рейса, приходящиеся на заказ: свои целиком, общие - поровну."""
        n, index = len(self.orders), self.orders.index(order_id)
        out = []
        for i in self.items:
            if i.order_id == order_id:
                out.append((i, i.value))
            elif i.order_id is None:
                out.append((i, None if i.value is None else share(i.value, n, index)))
        return out


def total(items, side: str) -> Decimal:
    return sum((i.value or ZERO for i in items if i.side == side), ZERO)


def local_day(moment) -> date | None:
    return payroll._local_day(moment) if moment else None


def live_orders():
    return Order.objects.exclude(status__code=CANCELLED_CODE)


def live_trips():
    return Trip.objects.exclude(status__code=TRIP_CANCELLED)


def alive(trip_ids) -> set[int]:
    """Какие из рейсов действуют: не удалены и не отменены."""
    ids = {pk for pk in trip_ids if pk}
    return set(live_trips().filter(pk__in=ids).values_list("pk", flat=True)) if ids else set()


def trips_of_orders(order_ids) -> dict[int, dict[int, date | None]]:
    """{заказ: {действующий рейс: день завершения}}; отменённые и удалённые не участвуют."""
    out: dict[int, dict[int, date | None]] = defaultdict(dict)
    for order_id, trip_id, done in (
        TripConsignment.objects.filter(
            consignment__order_id__in=order_ids,
            consignment__deleted_at__isnull=True,
            trip__deleted_at__isnull=True,
        )
        .exclude(trip__status__code=TRIP_CANCELLED)
        .values_list("consignment__order_id", "trip_id", "trip__completed_at")
    ):
        out[order_id][trip_id] = local_day(done)
    return {pk: dict(sorted(trips.items())) for pk, trips in out.items()}


def _allocations(filters):
    return (
        ExpenseAllocation.objects.filter(filters, expense__status="active")
        .select_related("expense__currency", "expense__category", "legacy_line")
        .order_by("pk")
    )


def _alloc_day(a) -> date:
    return a.legacy_line.date if a.legacy_line_id else a.expense.expense_date


class Book:
    """Деньги набора рейсов и заказов, загруженные фиксированным числом запросов."""

    def __init__(self, company, trips=(), order_ids=()):
        self.company = company
        self.new = use_new_engine(company.pk)
        self.sheet = Sheet(company)
        self.today = timezone.localdate()
        trips = list(trips)
        by_trip: dict[int, set[int]] = defaultdict(set)
        for trip_id, order_id in TripConsignment.objects.filter(
            trip__in=[t.pk for t in trips], consignment__deleted_at__isnull=True
        ).values_list("trip_id", "consignment__order_id"):
            by_trip[trip_id].add(order_id)
        ids = {*order_ids, *(o for group in by_trip.values() for o in group)}
        self.orders = {
            o.pk: o for o in live_orders().filter(pk__in=ids).select_related("currency")
        }  # fmt: skip
        self.trips_of = trips_of_orders(self.orders)
        # строки заказа: общие (на все рейсы поровну) и относящиеся к одному рейсу
        self.shared: dict[int, list[Item]] = defaultdict(list)
        self._own: dict[int, list[Item]] = defaultdict(list)
        self._load_orders({t.pk for t in trips})
        expenses = self._load_expenses([t.pk for t in trips])
        self.trips: dict[int, TripSum] = {}
        for t in trips:
            orders = sorted(o for o in by_trip[t.pk] if o in self.orders)
            self.trips[t.pk] = TripSum(
                trip=t, done=local_day(t.completed_at), orders=orders,
                parts={o: max(1, len(self.trips_of.get(o, ()))) for o in orders},
            )  # fmt: skip
        self._fill(expenses)

    # --- загрузка ---

    def _load_orders(self, trip_ids: set[int]) -> None:
        sheet = self.sheet
        if self.new:
            for row in (
                Income.objects.filter(order__in=self.orders)
                .exclude(status="void")
                .select_related("currency")
                .order_by("pk")
            ):
                self.shared[row.order_id].append(Item(
                    INCOME, "income", row.title,
                    sheet.snapshot(row, row.amount, row.recognized_on or self.today),
                    row.amount, row.currency.code, row.order_id, row.recognized_on,
                    booked=row.recognized_on is not None, shared=True,
                ))  # fmt: skip
            rows = list(_allocations(Q(order__in=self.orders)))
            live = alive(a.trip_id or a.expense.trip_id for a in rows)
            for a in rows:
                if (a.trip_id or a.expense.trip_id) in live:
                    continue  # расход рейса - читается вместе с рейсом
                e = a.expense
                self.shared[a.order_id].append(Item(
                    COST, "carrier" if e.kind == "carrier_transport" else "orders",
                    e.category.name, sheet.snapshot(e, a.amount, e.expense_date), a.amount,
                    e.currency.code, a.order_id, _alloc_day(a), booked=True, shared=True,
                ))  # fmt: skip
            return
        lines = list(
            OrderService.objects.filter(
                Q(order__in=self.orders) | Q(trip__in=trip_ids), order__deleted_at__isnull=True
            )
            .select_related("order__currency")
            .order_by("pk")
        )
        live = alive(line.trip_id for line in lines)
        for line in lines:
            currency, known = line.order.currency, line.order_id in self.orders
            common = dict(
                currency=currency.code, order_id=line.order_id, day=line.date, booked=known
            )
            if line.income and known:
                self.shared[line.order_id].append(Item(
                    INCOME, "income", line.title,
                    sheet.convert(line.income, currency, line.date), line.income, shared=True,
                    **common,
                ))  # fmt: skip
            if not line.expense:
                continue
            value = sheet.convert(line.expense, currency, line.date)
            if line.trip_id in live or (not known and line.trip_id in trip_ids):
                self._own[line.trip_id].append(
                    Item(COST, "carrier", "", value, line.expense, **common)
                )
            elif known:
                carrier = line.category.strip().lower() == CARRIER_CATEGORY
                self.shared[line.order_id].append(Item(
                    COST, "carrier" if carrier else "orders", line.category or line.title, value,
                    line.expense, shared=True, **common,
                ))  # fmt: skip

    def _load_expenses(self, trip_ids) -> dict[int, list[tuple[Item, Expense]]]:
        out: dict[int, list[tuple[Item, Expense]]] = defaultdict(list)
        wanted = set(trip_ids)
        rows = Expense.objects.filter(
            Q(trip__in=wanted) | Q(allocations__trip__in=wanted), status="active"
        )
        if not self.new:  # зеркало строк заказа: сами строки уже посчитаны
            rows = rows.exclude(source="migrated")
        for e in (
            rows.distinct()
            .select_related("category", "currency")
            .prefetch_related("allocations__legacy_line")
            .order_by("pk")
        ):
            kind = "carrier" if e.kind == "carrier_transport" else "expense"

            def add(trip_id, amount, order_id=None, day=None, kind=kind, e=e):
                if not amount or trip_id not in wanted:
                    return
                out[trip_id].append((Item(
                    COST, kind, e.category.name,
                    self.sheet.snapshot(e, amount, e.expense_date), amount, e.currency.code,
                    order_id, day or e.expense_date,
                    booked=self.new and order_id in self.orders,
                ), e))  # fmt: skip

            left = e.amount
            for a in e.allocations.all():
                left -= a.amount
                add(a.trip_id or e.trip_id, a.amount, a.order_id, _alloc_day(a))
            add(e.trip_id, left)
        return out

    def _fill(self, expenses) -> None:
        trips = [s.trip for s in self.trips.values()]
        cfg = get_settings()
        accruals = payroll.trip_accruals({t.driver_id for t in trips}) if cfg.salary_in_trip else {}
        accepted = set(
            TripReport.objects.filter(trip__in=trips, status=TripReport.ACCEPTED)
            .values_list("trip_id", flat=True)
        )  # fmt: skip
        pending: dict[int, dict[str, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
        for trip_id, code, amount in ReportLine.objects.filter(
            report__trip__in=trips, expense__isnull=True,
            report__status__in=[TripReport.SUBMITTED, TripReport.ACCEPTED],
        ).values_list("report__trip_id", "currency__code", "amount"):  # fmt: skip
            pending[trip_id][code] += amount
        by_hand = self._salary_by_hand(expenses)
        for pk, s in self.trips.items():
            for order_id in s.orders:
                siblings = list(self.trips_of.get(order_id, ()))
                if pk not in siblings:
                    continue  # отменённый рейс: доход остаётся за действующими
                index = siblings.index(pk)
                for i in self.shared[order_id]:
                    n = len(siblings)
                    s.items.append(Item(
                        i.side, i.kind, i.title,
                        None if i.value is None else share(i.value, n, index),
                        share(i.raw, n, index), i.currency, order_id, i.day, i.booked, True,
                    ))  # fmt: skip
            s.items += self._own[pk]
            s.items += [i for i, _ in expenses[pk]]
            t = s.trip
            if t.carrier_id and t.carrier_price:
                self._carrier_rest(s)
            if t.driver_id:
                s.pending = dict(pending[pk])
                s.no_report = s.done is not None and pk not in accepted
                s.salary = self._salary(s, accruals.get(pk)) if cfg.salary_in_trip else {
                    "state": "off"
                }  # fmt: skip
                s.double_salary = s.salary["state"] == "ok" and pk in by_hand

    def _carrier_rest(self, s: TripSum) -> None:
        """Цена перевозчика всегда в расходах целиком: строками закрыта часть - добавляется остаток.

        Закрывают её строки этого рейса. Строка «Перевозка» без рейса - обычный расход заказа
        («Подача»); оплатой перевозчику она считается, только когда не меньше всей цены."""
        t, on = s.trip, s.done or self.today
        rows = [i for i in s.items if i.kind == "carrier"]
        value = self.sheet.convert(t.carrier_price, t.currency, on)
        if any(i.shared and i.currency == t.currency.code and i.raw >= t.carrier_price - 1
               for i in rows):  # fmt: skip
            return
        rows = [i for i in rows if not i.shared]
        if all(i.currency == t.currency.code for i in rows):
            left = t.carrier_price - sum((i.raw for i in rows), ZERO)
            if left > 0 and rows:
                value = self.sheet.convert(left, t.currency, on)
        elif value is None or any(i.value is None for i in rows):
            return  # нет курса: строки уже показаны как суммы без курса
        else:
            # строки в валюте заказа, цена в другой: расхождение курсов - не недостающая часть
            left = value - sum((i.value for i in rows), ZERO)
            if left <= value * Decimal("0.05"):
                return
            value = q(left)
            left = q(t.carrier_price * left / self.sheet.convert(t.carrier_price, t.currency, on))
        if left > 0:
            s.items.append(Item(COST, "carrier", "", value, left, t.currency.code, day=on))

    def _salary(self, s: TripSum, found: dict | None) -> dict:
        if s.done is None:
            return {"state": "later"}
        rate = found and found["rate"]
        if not rate or not (found["amount"] or rate.per_km or rate.per_day or rate.per_trip):
            return {"state": "no_rate"}
        amount, row = q(found["amount"]), found["row"]
        value = self.sheet.convert(amount, rate.currency, s.done)
        s.items.append(Item(COST, "salary", "", value, amount, rate.currency.code, day=s.done))
        return {
            "state": "ok", "amount": str(amount), "currency": rate.currency.code,
            "value": None if value is None else str(q(value)), "km": row["km"],
            "days": row["days"], "per_km": str(rate.per_km), "per_day": str(rate.per_day),
            "per_trip": str(rate.per_trip),
            "issues": [i for i in row["issues"] if i != "no_report"],
        }  # fmt: skip

    def _salary_by_hand(self, expenses) -> set[int]:
        """Рейсы, где зарплата похоже внесена и руками: статья «Водитель» не из отчёта водителя
        или строка заказа со словом «зарплата»."""
        driver = {
            e.pk: pk for pk, rows in expenses.items() for _, e in rows if e.category.code == "DRIVER"
        }  # fmt: skip
        reported = set(
            ReportLine.objects.filter(expense__in=driver).values_list("expense_id", flat=True)
        )
        out = {pk for e, pk in driver.items() if e not in reported}
        orders = set(
            OrderService.objects.filter(
                Q(title__icontains="зарплат") | Q(category__icontains="зарплат"),
                order__in=self.orders, expense__gt=0,
            ).values_list("order_id", flat=True)
        )  # fmt: skip
        return out | {pk for pk, s in self.trips.items() if orders & set(s.orders)}


# --- заказ ------------------------------------------------------------------------------------


def _is_full(done: date | None, start: date, today: date) -> bool:
    return (done or today) >= start


def _trip_rows(ids):
    return Trip.objects.filter(pk__in=ids).select_related(
        "currency", "vehicle", "driver", "carrier"
    )


def _extra(s: TripSum, order, sheet: Sheet) -> list[tuple[Item, Decimal]]:
    """Расходы рейса сверх строк заказа (топливо, дороги, зарплата) в валюте заказа."""
    out = []
    for item, value in s.of_order(order.pk):
        if item.side != COST or item.order_id is not None or value is None:
            continue
        if order.currency_id != sheet.base.pk:
            value = sheet.convert(value, sheet.base, s.done or timezone.localdate(), order.currency)
            if value is None:
                continue
        out.append((item, value))
    return out


def add_full(company, orders) -> None:
    """Добавляет к order.cost расходы и зарплату рейсов, завершённых по новому расчёту.

    order.revenue и order.cost уже заданы (строки заказа); order.preliminary - есть ли рейс, по
    которому сумма ещё изменится. Заказы рейсов до start_date не меняются."""
    for o in orders:
        o.preliminary, o.full_done = None, True
    start, today = start_date(company), timezone.localdate()
    if not orders or today < start:
        return
    trips_of = trips_of_orders([o.pk for o in orders])
    ids = {
        pk for trips in trips_of.values() for pk, done in trips.items()
        if _is_full(done, start, today)
    }  # fmt: skip
    if not ids:
        return
    book = Book(company, _trip_rows(ids))
    for o in orders:
        for pk in trips_of.get(o.pk, ()):
            s = book.trips.get(pk)
            if s is None or o.pk not in s.orders:
                continue
            o.cost += sum((v for _, v in _extra(s, o, book.sheet)), ZERO)
            o.preliminary = s.preliminary or o.preliminary


def group_costs(pairs) -> list[dict]:
    """[(Item, сумма)] -> строки по статьям, крупные сверху; перевозчик и зарплата - отдельно."""
    sums: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
    for item, value in pairs:
        named = item.kind in ("expense", "orders")
        sums[("expense" if named else item.kind, item.title if named else "")] += value
    rows = [{"kind": k, "title": title, "value": v} for (k, title), v in sums.items() if v]
    return sorted(rows, key=lambda r: (r["kind"] == "salary", -r["value"], r["title"]))


def order_money(company, order) -> dict:
    """Деньги заказа по статьям и рейсам в валюте заказа. order.revenue/cost уже с add_full."""
    start, today = start_date(company), timezone.localdate()
    ids = list(trips_of_orders([order.pk]).get(order.pk, ()))
    book = Book(company, _trip_rows(ids), [order.pk])
    pairs: list[tuple[Item, Decimal]] = []
    trips, no_fx = [], defaultdict(Decimal)
    sums = [book.trips[pk] for pk in ids if pk in book.trips]
    if not sums:
        pairs = [(i, i.raw) for i in book.shared[order.pk] if i.side == COST]
    for s in sums:
        full = _is_full(s.done, start, today)
        mine = [(i, i.raw) for i in s.items if i.order_id == order.pk]
        costs = [(i, v) for i, v in mine if i.side == COST]
        if full:
            costs += _extra(s, order, book.sheet)
            for code, value in s.no_fx.items():
                no_fx[code] += value
        pairs += costs
        income = sum((v for i, v in mine if i.side == INCOME), ZERO)
        cost = sum((v for _, v in costs), ZERO)
        known = full or s.trip.carrier_id is not None
        trips.append({
            "id": s.trip.pk, "full": full, "income": str(q(income)) if known else None,
            "cost": str(q(cost)) if known else None,
            "profit": str(q(income - cost)) if known else None,
            "orders": len(s.orders), "preliminary": s.preliminary if full else None,
        })  # fmt: skip
    return {
        "revenue": str(q(order.revenue)), "cost": str(q(order.cost)),
        "costs": [{**r, "value": str(q(r["value"]))} for r in group_costs(pairs)],
        "trips": trips,
        "preliminary": next((t["preliminary"] for t in trips if t["preliminary"]), None),
        "no_fx": {c: str(q(v)) for c, v in no_fx.items()},
    }  # fmt: skip
