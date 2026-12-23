"""Деньги рейса: доход, расходы вместе с зарплатой водителя и прибыль в базовой валюте.

Ничего не записывает: всё считается из заказов, расходов рейса и зарплаты (payroll.py), поэтому
поздняя правка пробега, ставки или отчёта сразу видна в прибыли.
- доход и общие расходы заказа делятся поровну между его рейсами (как в «Доходе по машинам»);
- зарплата - начисление по ставке за этот рейс. Авансы, недостачи и выплаты сюда не входят:
  это расчёты с водителем, а не расход рейса, иначе одни деньги посчитались бы дважды."""

from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal

from django.db.models import Q
from django.utils import timezone

from apps.core.handbooks.models import HandbookValue
from apps.core.visibility import restrict_orders
from apps.finance.engine import use_new_engine
from apps.finance.models import Expense, ExpenseAllocation, Income
from apps.finance.operations import CANCELLED_CODE
from apps.finance.reports_new import base_currency_code
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.finance_lines.services import margin_pct
from apps.forwarding.models import Order, TripConsignment

from . import payroll
from .accounting import get_settings
from .models import ReportLine, TripReport

CENT = Decimal("0.01")
ZERO = Decimal(0)
CARRIER_CATEGORY = "Перевозка"  # строка заказа прежнего учёта с оплатой перевозчику


def _q(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


class _Sheet:
    """Строки в базовой валюте; сумма без курса в итог не входит и попадает в no_fx."""

    def __init__(self, trip):
        self.company = trip.company
        self.base = HandbookValue.objects.get(
            handbook__code="currency", code=base_currency_code(self.company)
        )
        self.fx = payroll._Rates()
        self.no_fx: dict[str, Decimal] = defaultdict(Decimal)

    def convert(self, amount: Decimal, currency, on) -> Decimal | None:
        if not amount:
            return ZERO
        value, _ = self.fx.convert(self.company, amount, currency, self.base, on)
        if value is None:
            self.no_fx[currency.code] += amount
        return value

    def snapshot(self, obj, amount: Decimal, on) -> Decimal | None:
        """Доля amount дохода или расхода по его снимку курса; снимка нет - курс на дату."""
        if obj.fx_rate is not None and obj.fx_base_currency_id == self.base.pk:
            return _q(amount * obj.fx_rate)
        return self.convert(amount, obj.currency, on)


def _trips_of(order_ids) -> dict[int, set[int]]:
    out: dict[int, set[int]] = defaultdict(set)
    for order_id, trip_id in TripConsignment.objects.filter(
        consignment__order_id__in=order_ids,
        consignment__deleted_at__isnull=True,
        trip__deleted_at__isnull=True,
    ).values_list("consignment__order_id", "trip_id"):
        out[order_id].add(trip_id)
    return out


def _lines(order, sheet, today, new_engine) -> tuple[Decimal, Decimal, bool]:
    """(доход, общие расходы заказа без рейса, есть ли среди них оплата перевозчику)."""
    income = costs = ZERO
    carrier = False
    if new_engine:
        for row in Income.objects.filter(order=order).exclude(status="void").select_related(
            "currency"
        ):
            income += sheet.snapshot(row, row.amount, row.recognized_on or today) or ZERO
        for a in ExpenseAllocation.objects.filter(
            order=order, trip__isnull=True, expense__trip__isnull=True, expense__status="active"
        ).select_related("expense__currency"):
            costs += sheet.snapshot(a.expense, a.amount, a.expense.expense_date) or ZERO
        return income, costs, carrier
    for line in OrderService.objects.filter(order=order):
        income += sheet.convert(line.income, order.currency, line.date) or ZERO
        if line.trip_id is None and line.expense:
            costs += sheet.convert(line.expense, order.currency, line.date) or ZERO
            carrier = carrier or line.category.strip().lower() == CARRIER_CATEGORY.lower()
    return income, costs, carrier


def _trip_expenses(trip, sheet) -> tuple[Decimal | None, dict[str, Decimal], list[Expense]]:
    """(расход перевозчику, прочие расходы рейса по категориям, сами записи)."""
    carrier, by_category, used = None, defaultdict(Decimal), []
    expenses = (
        Expense.objects.filter(Q(trip=trip) | Q(allocations__trip=trip), status="active")
        .distinct()
        .select_related("category", "currency")
        .prefetch_related("allocations")
    )
    for e in expenses:
        mine = sum((a.amount for a in e.allocations.all() if a.trip_id == trip.pk), ZERO)
        if e.trip_id == trip.pk:  # расход этого рейса целиком, кроме отданного другим рейсам
            mine = e.amount - sum(
                (a.amount for a in e.allocations.all() if a.trip_id not in (None, trip.pk)), ZERO
            )
        value = sheet.snapshot(e, mine, e.expense_date) or ZERO
        if e.kind == "carrier_transport":
            carrier = (carrier or ZERO) + value
        else:
            by_category[e.category.name] += value
            used.append(e)
    return carrier, by_category, used


def _salary(trip, sheet, day) -> dict:
    """Начисление за рейс - та же строка, что в «Зарплате» (ставка выплаченного месяца, общие дни)."""
    if trip.completed_at is None:
        return {"state": "later"}
    month = payroll.payroll(day.replace(day=1), trip.driver_id)
    row = next((r for m in month for r in m["trip_rows"] if r["trip_id"] == trip.pk), None)
    if row is None or "amount" not in row:
        return {"state": "no_rate"}
    rate = month[0]["rate"]
    amount = Decimal(str(row["amount"]))
    if not amount and not any(Decimal(rate[k]) for k in ("per_km", "per_day", "per_trip")):
        return {"state": "no_rate"}
    currency = HandbookValue.objects.get(handbook__code="currency", code=rate["currency"])
    value = sheet.convert(amount, currency, day)
    return {
        "state": "ok", "amount": str(_q(amount)), "currency": currency.code,
        "value": None if value is None else str(value), "km": row["km"], "days": row["days"],
        "per_km": rate["per_km"], "per_day": rate["per_day"], "per_trip": rate["per_trip"],
        "issues": [i for i in row["issues"] if i != "no_report"],
    }  # fmt: skip


def _manual_salary(orders, expenses) -> bool:
    """Похоже на зарплату, внесённую руками: статья «Водитель» (не из отчёта водителя) или строка
    заказа со словом «зарплата»."""
    driver = [e for e in expenses if e.category.code == "DRIVER"]
    reported = set(
        ReportLine.objects.filter(expense__in=driver).values_list("expense_id", flat=True)
    )
    lines = OrderService.objects.filter(
        Q(title__icontains="зарплат") | Q(category__icontains="зарплат"),
        order__in=orders, expense__gt=0,
    )  # fmt: skip
    return any(e.pk not in reported for e in driver) or lines.exists()


def trip_money(trip, membership) -> dict:
    sheet = _Sheet(trip)
    today = timezone.localdate()
    day = timezone.localtime(trip.completed_at).date() if trip.completed_at else today
    new_engine = use_new_engine(trip.company_id)
    ids = set(
        TripConsignment.objects.filter(trip=trip, consignment__deleted_at__isnull=True)
        .values_list("consignment__order_id", flat=True)
    )  # fmt: skip
    all_orders = Order.objects.filter(pk__in=ids).exclude(status__code=CANCELLED_CODE)
    orders = list(
        restrict_orders(all_orders, membership).distinct().select_related("currency").order_by("pk")
    )
    hidden = all_orders.count() > len(orders)
    trips_of = _trips_of([o.pk for o in orders])
    issues: list[dict] = []

    income_rows, shared, carrier_in_orders = [], ZERO, False
    for order in orders:
        parts = max(1, len(trips_of[order.pk]))
        income, costs, has_carrier = _lines(order, sheet, today, new_engine)
        shared += _q(costs / parts)
        carrier_in_orders = carrier_in_orders or has_carrier
        income_rows.append({
            "order_id": order.pk, "order_number": order.number, "parts": parts,
            "value": _q(income / parts),
        })  # fmt: skip

    carrier, by_category, expenses = _trip_expenses(trip, sheet)
    if not new_engine:
        for line in OrderService.objects.filter(
            trip=trip, order__deleted_at__isnull=True, expense__gt=0
        ).select_related("order__currency"):
            value = sheet.convert(line.expense, line.order.currency, line.date) or ZERO
            carrier = (carrier or ZERO) + value
    if carrier is None and trip.carrier_id and trip.carrier_price and not carrier_in_orders:
        carrier = sheet.convert(trip.carrier_price, trip.currency, day) or ZERO

    rows = []
    if carrier:
        rows.append({"kind": "carrier", "title": "", "value": carrier})
    for title, value in sorted(by_category.items(), key=lambda kv: (-kv[1], kv[0])):
        rows.append({"kind": "expense", "title": title, "value": value})
    if shared:
        rows.append({"kind": "orders", "title": "", "value": shared})

    salary = None
    if trip.driver_id:
        salary = _salary(trip, sheet, day) if get_settings().salary_in_trip else {"state": "off"}
        if salary["state"] == "ok" and _manual_salary(orders, expenses):
            issues.append({"code": "double_salary"})
        pending: dict[str, Decimal] = defaultdict(Decimal)
        for line in ReportLine.objects.filter(
            report__trip=trip, expense__isnull=True,
            report__status__in=[TripReport.SUBMITTED, TripReport.ACCEPTED],
        ).select_related("currency"):  # fmt: skip
            pending[line.currency.code] += line.amount
        if pending:
            issues.append({"code": "pending", "sums": {c: str(_q(v)) for c, v in pending.items()}})
        elif (
            trip.completed_at
            and not TripReport.objects.filter(trip=trip, status=TripReport.ACCEPTED).exists()
        ):
            issues.append({"code": "no_report"})
    if sheet.no_fx:
        issues.append({"code": "no_fx", "sums": {c: str(_q(v)) for c, v in sheet.no_fx.items()}})
    if hidden:
        issues.append({"code": "hidden"})

    income = sum((r["value"] for r in income_rows), ZERO)
    costs = sum((r["value"] for r in rows), ZERO)
    if salary and salary["state"] == "ok":
        costs += Decimal(salary["value"] or 0)
    profit = None if hidden else income - costs
    margin = None if hidden else margin_pct(income, profit)
    text = lambda items: [{**r, "value": str(_q(r["value"]))} for r in items]  # noqa: E731
    return {
        "currency": sheet.base.code, "completed": trip.completed_at is not None,
        "income": text(income_rows), "income_total": str(_q(income)),
        "costs": text(rows), "salary": salary, "costs_total": str(_q(costs)),
        "profit": None if profit is None else str(_q(profit)),
        "margin_pct": None if margin is None else str(margin), "issues": issues,
    }  # fmt: skip
