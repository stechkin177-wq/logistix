"""Сверка заказов: доход заказа против выставленных клиентам счетов, расход - против
полученных от перевозчиков.

Расхождение почти всегда значит, что услугу забыли выставить или счёт провели мимо заказа.
Суммы сравниваются без НДС и в валюте заказа (счёт обязан быть в валюте заказа). Только
чтение: ничего не меняет (в отличие от reconcile.py - сверки переноса из прежнего учёта).
"""

from decimal import Decimal

from django.db.models import Count, DateField, Q, Sum
from django.db.models.functions import Coalesce, TruncDate

from apps.forwarding.finance_lines.services import annotate_order_totals, margin_pct
from apps.forwarding.orders.models import Order

from .models import Invoice, InvoiceItem
from .money import ZERO

CANCELLED_CODE = "cancelled"


def _order_date():
    return Coalesce("order_date", TruncDate("created_at"), output_field=DateField())


def reconcile_orders(
    *,
    date_from=None,
    date_to=None,
    tolerance: Decimal = ZERO,
    only_diff: bool = True,
    check_expense: bool = True,
    orders=None,
) -> dict:
    """{'rows': [...], 'summary': {...}}; строка - заказ с суммами и расхождениями."""
    qs = (
        (Order.objects.all() if orders is None else orders).select_related("client", "currency")
        .exclude(status__code=CANCELLED_CODE)
        .annotate(on_date=_order_date())
    )
    if date_from is not None:
        qs = qs.filter(on_date__gte=date_from)
    if date_to is not None:
        qs = qs.filter(on_date__lte=date_to)
    orders = list(annotate_order_totals(qs).order_by("-on_date", "-id"))
    ids = [o.pk for o in orders]

    # ручные позиции счёта (без услуги заказа) к доходу заказа не относятся и в сверке не участвуют
    invoiced = {
        row["invoice__order"]: row["t"]
        for row in InvoiceItem.objects.filter(
            invoice__direction="out",
            invoice__status="issued",
            invoice__deleted_at__isnull=True,
            invoice__order_id__in=ids,
        )
        .filter(Q(line__isnull=False) | Q(income__isnull=False))
        .order_by()
        .values("invoice__order")
        .annotate(t=Sum("amount_net"))
    }
    drafts = dict(
        Invoice.objects.filter(direction="out", status="draft", order_id__in=ids)
        .order_by()
        .values_list("order")
        .annotate(n=Count("id"))
    )
    # полученный счёт делится по заказам через строки расхода, на которые он выставлен
    received = {
        row["line__order"]: row["t"]
        for row in InvoiceItem.objects.filter(
            invoice__direction="in",
            invoice__status="issued",
            invoice__deleted_at__isnull=True,
            line__order_id__in=ids,
        )
        .order_by()
        .values("line__order")
        .annotate(t=Sum("amount_net"))
    }

    rows, with_diff = [], 0
    for order in orders:
        income, expense = order.revenue, order.cost
        out_total = invoiced.get(order.pk, ZERO)
        in_total = received.get(order.pk, ZERO)
        income_diff, expense_diff = income - out_total, expense - in_total
        bad_income = abs(income_diff) > tolerance
        bad_expense = check_expense and abs(expense_diff) > tolerance
        if bad_income or bad_expense:
            with_diff += 1
        elif only_diff:
            continue
        rows.append(
            {
                "order": {"id": order.pk, "number": order.number},
                "client": {"id": order.client_id, "name": order.client.name},
                "date": order.on_date,
                "currency": order.currency.code,
                "income": income,
                "invoiced": out_total,
                "income_diff": income_diff,
                "income_ok": not bad_income,
                "expense": expense,
                "received": in_total,
                "expense_diff": expense_diff,
                "expense_ok": not bad_expense,
                "drafts": drafts.get(order.pk, 0),
                "profit": income - expense,
                "margin_pct": margin_pct(income, income - expense),
            }
        )
    return {"rows": rows, "summary": {"checked": len(orders), "with_diff": with_diff}}
