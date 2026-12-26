"""Строки заказа и прибыль.

Прибыль заказа = Σ доходов - Σ расходов его строк (OrderService), маржа = прибыль / выручка ×
100 (округление ROUND_HALF_UP до 2 знаков; None при нулевой выручке). Итоги считает БД
(Sum + Coalesce в подзапросе: строки заказа не умножаются и N+1 нет).

Базовая строка «Начальная ставка» (is_base) всегда одна на заказ: sync_base_line вызывается при
создании заказа и при каждой смене Order.client_rate; через API она только читается.

Известное ограничение этапа 2: цены рейсов (Trip.price) со строками НЕ связаны - расходы на
перевозчиков вносятся вручную строками заказа до появления счетов перевозчиков (этап 3).
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db.models import DecimalField, OuterRef, Subquery, Sum, Value
from django.db.models.functions import Coalesce

from .models import OrderService, company_zone

BASE_TITLE = "Начальная ставка"
ZERO = Decimal("0.00")
_MONEY = DecimalField(max_digits=18, decimal_places=2)


def margin_pct(revenue: Decimal, profit: Decimal) -> Decimal | None:
    """profit / revenue × 100 с округлением до 2 знаков (ROUND_HALF_UP); None при revenue == 0."""
    if not revenue:
        return None
    return (profit / revenue * 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def totals_from(revenue: Decimal, cost: Decimal) -> dict:
    profit = revenue - cost
    return {
        "revenue": revenue,
        "cost": cost,
        "profit": profit,
        "margin_pct": margin_pct(revenue, profit),
    }


def order_totals(order) -> dict:
    """{'revenue','cost','profit','margin_pct'} заказа (Decimal; margin_pct None при revenue 0).

    engine == 'new': из Income / долей расходов (finance.reports_new); иначе - по строкам заказа.
    Расходы рейсов и зарплата водителя (полная прибыль) сюда не входят: их добавляет add_full."""
    if _new_engine(order.company_id):
        from apps.finance import reports_new

        return reports_new.order_totals_new(order)
    return order_totals_legacy(order)


def _new_engine(company_id=None) -> bool:
    # finance зависит от forwarding, обратная зависимость - только здесь и лениво
    from apps.finance.engine import use_new_engine

    return use_new_engine(company_id)


def order_totals_legacy(order) -> dict:
    """Итоги заказа по строкам OrderService (для legacy/shadow и для сверки)."""
    sums = OrderService.objects.filter(order=order).aggregate(
        revenue=Coalesce(Sum("income"), Value(ZERO), output_field=_MONEY),
        cost=Coalesce(Sum("expense"), Value(ZERO), output_field=_MONEY),
    )
    return totals_from(sums["revenue"], sums["cost"])


def annotate_order_totals(queryset):
    """Добавляет заказам revenue и cost подзапросами (без join: строки заказа не множатся).

    engine == 'new' (компания контекста запроса): подзапросы по Income и долям расходов."""
    if _new_engine():
        from apps.finance import reports_new

        return reports_new.annotate_order_totals_new(queryset)
    return annotate_order_totals_legacy(queryset)


def annotate_order_totals_legacy(queryset):
    """Аннотация итогов по строкам OrderService."""

    def total(field):
        per_order = (
            OrderService.objects.filter(order=OuterRef("pk"))
            .order_by()
            .values("order")
            .annotate(total=Sum(field))
            .values("total")
        )
        return Coalesce(Subquery(per_order, output_field=_MONEY), Value(ZERO), output_field=_MONEY)

    return queryset.annotate(revenue=total("income"), cost=total("expense"))


def add_full(orders) -> None:
    """Полная прибыль: к расходам заказов добавляются расходы их рейсов и зарплата водителей
    (reports.profit). Одним набором запросов на все заказы; повторный вызов ничего не меняет."""
    from apps.reports import profit

    orders = [o for o in orders if not getattr(o, "full_done", False)]
    if orders:
        profit.add_full(orders[0].company, orders)


def attach_totals(order) -> None:
    """Выставляет заказу revenue/cost/profit/margin_pct (аннотация списка либо запрос)."""
    if not hasattr(order, "revenue") or not hasattr(order, "cost"):
        order.revenue, order.cost = (order_totals(order)[k] for k in ("revenue", "cost"))
    add_full([order])
    order.profit = order.revenue - order.cost
    order.margin_pct = margin_pct(order.revenue, order.profit)


def forget_totals(order) -> None:
    """Сбрасывает закэшированные на объекте итоги (после правки строк или ставки)."""
    for name in ("revenue", "cost", "profit", "margin_pct", "full_done", "preliminary"):
        order.__dict__.pop(name, None)


def sync_base_line(order) -> OrderService:
    """Создаёт или обновляет базовую строку заказа: income = client_rate, expense = 0.

    Дата строки - дата создания заказа в часовом поясе компании; при обновлении сохраняется.
    engine == 'new': прежний учёт не пишется (строки заказа только для чтения), возвращает
    существующую базовую строку либо None.
    """
    if _new_engine(order.company_id):
        return OrderService.objects.filter(order=order, is_base=True).first()
    line = OrderService.objects.filter(order=order, is_base=True).first()
    if line is None:
        created = order.created_at.astimezone(company_zone(order.company_id)).date()
        return OrderService.objects.create(
            order=order,
            title=BASE_TITLE,
            income=order.client_rate,
            expense=ZERO,
            date=created,
            is_base=True,
        )
    if line.income != order.client_rate or line.expense != 0:
        line.income, line.expense = order.client_rate, ZERO
        line.save(update_fields=["income", "expense", "updated_at"])
        from apps.finance import hooks

        hooks.check_line_covers_invoices(line)
    return line


def order_cost_split(order) -> dict:
    """Расходы заказа для сводки: {'trips_cost', 'extra_cost', 'trips_partial'}.

    trips_cost - «Сумма по рейсам»: цены перевозчиков по рейсам заказа (Trip.carrier_price) в валюте
    заказа. Рейс с несколькими заказами делится: новый учёт - по долям расхода перевозчику, иначе
    поровну. Рейс в другой валюте пересчитывается по курсу компании на сегодня; нет курса - рейс
    не входит в сумму, trips_partial = True (сумму нельзя назвать полной).
    extra_cost - «Доп. расходы»: расходы заказа, не относящиеся к оплате перевозчикам рейсов: новый
    учёт - доли расходов вида «прочий»; прежний/теневой - расходные строки заказа без рейса
    (кроме базовой «Начальной ставки»). Прибыль заказа этой функцией не меняется.
    """
    from apps.forwarding.models import Order, Trip

    new_engine = _new_engine(order.company_id)
    trips = list(
        Trip.objects.filter(consignments__order=order).distinct().select_related("currency")
    )
    trips_cost, partial = ZERO, False
    for trip in trips:
        price = trip.carrier_price or ZERO
        if new_engine:
            from apps.finance.models import ExpenseAllocation

            shares = ExpenseAllocation.objects.filter(
                expense__trip=trip, expense__kind="carrier_transport", expense__status="active"
            )
            if shares.exists():
                # расход перевозчику заведён: доля этого заказа (в валюте расхода = валюте рейса)
                price = shares.filter(order=order).aggregate(t=Sum("amount"))["t"] or ZERO
            else:
                price = _equal_share(trip, price, Order)
        else:
            price = _equal_share(trip, price, Order)
        converted = _to_order_currency(price, trip.currency, order)
        if converted is None:
            partial = True
            continue
        trips_cost += converted
    if new_engine:
        from apps.finance.models import ExpenseAllocation

        extra = ExpenseAllocation.objects.filter(
            order=order, expense__status="active", expense__kind="other"
        ).aggregate(t=Sum("amount"))["t"]
    else:
        extra = OrderService.objects.filter(
            order=order, is_base=False, trip__isnull=True
        ).aggregate(t=Sum("expense"))["t"]
    return {"trips_cost": trips_cost, "extra_cost": extra or ZERO, "trips_partial": partial}


def _equal_share(trip, price: Decimal, order_model) -> Decimal:
    k = (
        order_model.objects.filter(consignments__trip_links__trip=trip, deleted_at__isnull=True)
        .distinct()
        .count()
    )
    return (price / k).quantize(ZERO) if k > 1 else price


def _to_order_currency(amount: Decimal, trip_currency, order) -> Decimal | None:
    """Сумма в валюте заказа; None - валюты разные, а курса нет."""
    if not amount or trip_currency is None or order.currency_id in (None, trip_currency.pk):
        return amount
    from datetime import date

    from apps.finance.errors import FinanceError
    from apps.finance.fx import resolve_rate
    from apps.finance.money import quantize_money

    try:
        rate, _source, _on = resolve_rate(
            order.company, trip_currency, order.currency, date.today()
        )
        if rate < 1:  # курс квантуется до 6 знаков: малый курс считаем через обратный (точнее)
            inverse, _source, _on = resolve_rate(
                order.company, order.currency, trip_currency, date.today()
            )
            if inverse > 0:
                return quantize_money(amount / inverse)
    except FinanceError:
        return None
    return quantize_money(amount * rate)
