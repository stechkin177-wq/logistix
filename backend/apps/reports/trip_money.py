"""Деньги рейса: доход, расходы вместе с зарплатой водителя и прибыль в базовой валюте.

Ничего не записывает: всё считается из заказов, расходов рейса и зарплаты (payroll.py), поэтому
поздняя правка пробега, ставки или отчёта сразу видна в прибыли.
- доход и общие расходы заказа делятся поровну между его рейсами (как в «Доходе по машинам»);
- зарплата - начисление по ставке за этот рейс. Авансы, недостачи и выплаты сюда не входят:
  это расчёты с водителем, а не расход рейса, иначе одни деньги посчитались бы дважды."""

from decimal import Decimal

from apps.core.visibility import restrict_orders
from apps.forwarding.finance_lines.services import margin_pct
from apps.forwarding.models import Order

from .profit import COST, INCOME, ZERO, Book, q


def trip_money(trip, membership) -> dict:
    book = Book(trip.company, [trip])
    s = book.trips[trip.pk]
    visible = set(
        restrict_orders(Order.objects.filter(pk__in=s.orders), membership)
        .values_list("pk", flat=True)
    )  # fmt: skip
    hidden = len(visible) < len(s.orders)
    income = dict.fromkeys((pk for pk in s.orders if pk in visible), ZERO)
    costs: dict[tuple[str, str], Decimal] = {}
    for i in s.items:
        if i.shared and i.order_id not in visible:
            continue
        if i.side == INCOME:
            income[i.order_id] += i.value or ZERO
        elif i.side == COST and i.kind != "salary":
            kind = "orders" if i.shared else i.kind
            key = (kind, i.title if kind == "expense" else "")
            costs[key] = costs.get(key, ZERO) + (i.value or ZERO)
    place = {"carrier": 0, "expense": 1, "orders": 2}
    rows = [
        {"kind": kind, "title": title, "value": str(q(value))}
        for (kind, title), value in sorted(
            costs.items(), key=lambda kv: (place[kv[0][0]], -kv[1], kv[0][1])
        )
        if value
    ]
    issues: list[dict] = []
    if s.double_salary:
        issues.append({"code": "double_salary"})
    text = lambda sums: {c: str(q(v)) for c, v in sums.items()}  # noqa: E731
    if s.pending:
        issues.append({"code": "pending", "sums": text(s.pending)})
    elif s.no_report:
        issues.append({"code": "no_report"})
    if s.no_fx:
        issues.append({"code": "no_fx", "sums": text(s.no_fx)})
    if hidden:
        issues.append({"code": "hidden"})

    gained = sum(income.values(), ZERO)
    salary = Decimal(s.salary["value"] or 0) if s.salary and s.salary["state"] == "ok" else ZERO
    spent = sum(costs.values(), ZERO) + salary
    profit = None if hidden else gained - spent
    margin = None if hidden else margin_pct(gained, profit)
    return {
        "currency": book.sheet.base.code, "completed": s.done is not None,
        "income": [
            {"order_id": pk, "order_number": book.orders[pk].number, "parts": s.parts[pk],
             "value": str(q(value))}
            for pk, value in income.items()
        ],
        "income_total": str(q(gained)),
        "costs": rows, "salary": s.salary, "costs_total": str(q(spent)),
        "profit": None if profit is None else str(q(profit)),
        "margin_pct": None if margin is None else str(margin), "issues": issues,
    }  # fmt: skip
