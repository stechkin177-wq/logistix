"""Сводка дашборда: GET /api/dashboard/summary/.

Права: orders.view; финансовые поля (month_profit, month_margin_pct) - только с finance.view,
иначе null. Месяц и «сегодня» считаются в часовом поясе компании. В прибыль месяца входят строки
заказов с датой в текущем месяце и не раньше Company.accounting_start; строки отменённых
(код статуса cancelled) и мягко удалённых заказов исключены. Суммируются только заказы в
базовой валюте (BASE_CURRENCY_CODE, currency в ответе); число заказов с данными в других
валютах - excluded_orders (null без finance.view). При engine == 'new' итог считается в базовой
валюте компании (settings.base_currency) по сохранённым снимкам курса; записи прежней базовой
валюты и без курса не конвертируются задним числом, а перечисляются в excluded. Запросов к БД
фиксированное число (не зависит от числа заказов).

Динамика: new_clients/new_carriers - заведённые за последние 30 дней (с даты trend_since);
top_carriers - до 5 перевозчиков по рейсам за то же окно (сумма цены - только с finance.view).
Это экспедиторский показатель: ключи top_carriers и top_carriers_currency есть в ответе, только
если у компании включён модуль forwarding (и он в тарифе); иначе их нет совсем.

Период прибыли настраивается: ?profit_from=YYYY-MM-DD&profit_to=YYYY-MM-DD (границы включительно, не
более 3 лет); без параметров - текущий месяц. В ответе profit_from/profit_to - фактический период.
"""

from datetime import date, datetime, time, timedelta

from django.db.models import Count, Exists, F, Q, Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired, effective_modules, subscription_state
from apps.core.api_permissions import permission_required
from apps.core.handbooks.models import HandbookValue
from apps.core.models import Company
from apps.core.visibility import colleague_ids, restrict_orders

from .finance_lines.models import OrderService, company_zone
from .finance_lines.services import ZERO, margin_pct
from .models import Carrier, Client, Order
from .orders.services import BASE_CURRENCY_CODE, COMPLETED_CODE, carried_with_carrier
from .trips.models import Trip

CANCELLED_CODE = "cancelled"
TRIP_CANCELLED_CODE = "CANCELLED"
# окно динамики «+N за 30 дней» и рейтинга перевозчиков
TREND_DAYS = 30
TOP_CARRIERS_LIMIT = 5


def _money(value) -> str:
    return format(value, "f")


def month_bounds(today):
    first = today.replace(day=1)
    nxt = (
        first.replace(year=first.year + 1, month=1)
        if first.month == 12
        else first.replace(month=first.month + 1)
    )
    return first, nxt


MAX_PROFIT_PERIOD_DAYS = 3 * 366


def _month_finance(company, today, bounds=None) -> dict:
    """Прибыль периода: дни до Company.full_profit_from - прежний расчёт, дальше - полная прибыль
    (reports.profit_month): рейсы, завершённые в периоде, минус расходы без рейса."""
    from apps.finance.reports_new import base_currency_code
    from apps.finance.summary import kzt_to_base
    from apps.reports.profit_month import period_totals, split_period

    first, nxt = bounds or month_bounds(today)
    old, new = split_period(company, first, nxt - timedelta(days=1))
    if new is None:
        out = _month_finance_lines(company, today, (first, nxt))
        base = base_currency_code(company)
        if out["currency"] != base:  # та же валюта, что в «Финансах»; курса нет - остаётся в тенге
            sums = kzt_to_base(
                company, [out["revenue"], out["month_profit"]], nxt - timedelta(days=1)
            )
            if sums is not None:
                out |= {"revenue": sums[0], "month_profit": sums[1], "currency": base}
        return out
    out = {"excluded_orders": 0, "excluded": None}
    full = period_totals(company, first, nxt - timedelta(days=1))
    income, profit = full["income"], full["profit"]
    if old:
        out |= _month_finance_lines(company, today, (old[0], old[1] + timedelta(days=1)))
        if out["currency"] != full["currency"]:  # прежний расчёт в тенге, новый - в основной валюте
            before = kzt_to_base(company, [out["revenue"], out["month_profit"]], old[1])
            out["revenue"], out["month_profit"] = before or (ZERO, ZERO)
        income, profit = income + out["revenue"], profit + out["month_profit"]
    return {
        **out, "month_profit": profit, "month_margin_pct": margin_pct(income, profit),
        "currency": full["currency"],
    }  # fmt: skip


def _month_finance_lines(company, today, bounds=None) -> dict:
    """Прежний расчёт. Прибыль месяца (или выбранного периода bounds = [первый день, день после последнего));
    engine == 'new' читает из Income / долей расходов (finance.reports_new)."""
    from apps.finance import reports_new
    from apps.finance.engine import use_new_engine

    if use_new_engine(company):
        first, nxt = bounds or month_bounds(today)
        new = reports_new.month_totals_new(company, first, nxt)
        return {
            k: new[k]
            for k in (
                "month_profit", "month_margin_pct", "currency", "excluded_orders", "excluded",
                "revenue",
            )
        }
    return _month_finance_legacy(company, today, bounds)


def _month_finance_legacy(company, today, bounds=None) -> dict:
    """Прибыль месяца только по заказам в базовой валюте; заказы в других валютах не
    суммируются (разные валюты нельзя складывать) и считаются в excluded_orders."""
    first, nxt = bounds or month_bounds(today)
    start = max(first, company.accounting_start) if company.accounting_start else first
    lines = OrderService.objects.filter(
        order__deleted_at__isnull=True, date__gte=start, date__lt=nxt
    ).exclude(order__status__code=CANCELLED_CODE)
    base = Q(order__currency__code=BASE_CURRENCY_CODE)
    sums = lines.aggregate(
        revenue=Sum("income", filter=base),
        cost=Sum("expense", filter=base),
        excluded=Count("order_id", filter=~base, distinct=True),
    )
    revenue, cost = sums["revenue"] or ZERO, sums["cost"] or ZERO
    profit = revenue - cost
    return {
        "month_profit": profit,
        "month_margin_pct": margin_pct(revenue, profit),
        "currency": BASE_CURRENCY_CODE,
        "excluded_orders": sums["excluded"],
        "revenue": revenue,
    }


def _top_carriers(company: Company, since, *, with_finance: bool) -> tuple[list[dict], str | None]:
    """Топ перевозчиков рейсов, созданных с даты since (локальной): по сумме цены перевозчика в
    базовой валюте (нужна finance.view), без неё - по числу рейсов. Свой транспорт и отменённые
    рейсы не считаются; цены в другой валюте в сумму не входят."""
    from apps.finance.engine import use_new_engine
    from apps.finance.reports_new import base_currency_code

    zone = company_zone(company.pk)
    start = datetime.combine(since, time.min, tzinfo=zone)
    currency = base_currency_code(company) if use_new_engine(company) else BASE_CURRENCY_CODE
    rows = (
        Trip.objects.filter(created_at__gte=start, carrier__isnull=False, own_transport=False)
        .exclude(status__code=TRIP_CANCELLED_CODE)
        .values("carrier_id", "carrier__name")
        .annotate(
            trips=Count("pk"),
            amount=Sum("carrier_price", filter=Q(currency__code=currency)),
        )
    )
    rows = (
        rows.order_by(F("amount").desc(nulls_last=True), "-trips", "carrier__name")
        if with_finance
        else (rows.order_by("-trips", "carrier__name"))
    )
    top = [
        {
            "carrier_id": r["carrier_id"],
            "name": r["carrier__name"],
            "trips": r["trips"],
            "amount": _money(r["amount"] or ZERO) if with_finance else None,
        }
        for r in rows[:TOP_CARRIERS_LIMIT]
    ]
    return top, (currency if with_finance else None)


def dashboard_summary(
    company: Company, *, with_finance: bool, period=None, with_forwarding: bool = True, orders=None
) -> dict:
    """Сводка компании (в её контексте). Деньги - Decimal; сериализует представление.

    period - (первый день, последний день) прибыли включительно; по умолчанию текущий месяц.
    orders - заказы, которые видит сотрудник (по умолчанию все)."""
    orders = Order.objects.all() if orders is None else orders
    zone = company_zone(company.pk)
    today = timezone.now().astimezone(zone).date()
    counts = dict(orders.order_by().values_list("status_id").annotate(n=Count("pk")))
    statuses = list(HandbookValue.objects.filter(handbook__code="order_status"))
    completed = orders.filter(
        status__handbook__code="order_status", status__code=COMPLETED_CODE
    )
    if company.accounting_start:
        since = datetime.combine(company.accounting_start, time.min, tzinfo=zone)
        completed = completed.filter(completed_at__gte=since)
    unassigned = (
        orders.filter(status__is_final=False)
        .annotate(has_carrier=Exists(carried_with_carrier()))
        .filter(has_carrier=False)
    )
    since = today - timedelta(days=TREND_DAYS)
    since_start = datetime.combine(since, time.min, tzinfo=zone)
    result = {
        "month": f"{today.year:04d}-{today.month:02d}",
        "trend_since": since.isoformat(),
        "new_clients": Client.objects.filter(created_at__gte=since_start).count(),
        "new_carriers": Carrier.objects.filter(created_at__gte=since_start).count(),
        "active_orders": sum(counts.get(s.pk, 0) for s in statuses if not s.is_final),
        "completed_orders": completed.count(),
        "clients": Client.objects.count(),
        "carriers": Carrier.objects.count(),
        "orders_by_status": [
            {
                "status_id": s.pk,
                "status": s.name,
                "code": s.code,
                "is_final": s.is_final,
                "count": counts.get(s.pk, 0),
            }
            for s in statuses
        ],
        "unassigned_orders": unassigned.count(),
        "profit_from": None,
        "profit_to": None,
        "month_profit": None,
        "month_margin_pct": None,
        "currency": None,
        "excluded_orders": None,
        "excluded": None,
        "is_partial": False,
    }
    if with_forwarding:
        top, top_currency = _top_carriers(company, since, with_finance=with_finance)
        result["top_carriers"] = top
        result["top_carriers_currency"] = top_currency
    if with_finance:
        bounds = (period[0], period[1] + timedelta(days=1)) if period else month_bounds(today)
        finance = _month_finance(company, today, bounds)
        finance.pop("revenue", None)
        result.update(finance)
        result["profit_from"] = bounds[0].isoformat()
        result["profit_to"] = (bounds[1] - timedelta(days=1)).isoformat()
    return result


def parse_profit_period(
    params, keys: tuple[str, str] = ("profit_from", "profit_to")
) -> tuple[date, date] | None:
    """Период из query-параметров (по умолчанию profit_from/profit_to; для финансовой сводки
    date_from/date_to); ни одного параметра - None (текущий месяц)."""
    key_from, key_to = keys
    raw_from, raw_to = params.get(key_from), params.get(key_to)
    if not raw_from and not raw_to:
        return None
    if not (raw_from and raw_to):
        raise ValidationError({key_from: [f"Укажите обе даты: {key_from} и {key_to}"]})
    try:
        first, last = date.fromisoformat(raw_from), date.fromisoformat(raw_to)
    except ValueError:
        raise ValidationError({key_from: ["Дата в формате ГГГГ-ММ-ДД"]}) from None
    if first > last:
        raise ValidationError({key_to: ["Конец периода раньше начала"]})
    if (last - first).days > MAX_PROFIT_PERIOD_DAYS:
        raise ValidationError({key_to: ["Период не может быть длиннее трёх лет"]})
    return first, last


class DashboardSummaryView(APIView):
    def get_permissions(self):
        return [ModuleRequired("logistics")(), permission_required("orders.view")()]

    def get(self, request):
        membership = request.membership
        # прибыль здесь - всей компании: тому, кто видит только заказы своих отделов, не показываем
        with_finance = (
            "finance.view" in membership.role.permissions and colleague_ids(membership) is None
        )
        period = parse_profit_period(request.query_params) if with_finance else None
        sub, _ = subscription_state(request)
        with_forwarding = "forwarding" in effective_modules(request) and "forwarding" in (
            sub.plan.modules or []
        )
        data = dashboard_summary(
            membership.company,
            with_finance=with_finance,
            period=period,
            with_forwarding=with_forwarding,
            orders=restrict_orders(Order.objects.all(), membership),
        )
        for key in ("month_profit", "month_margin_pct"):
            if data[key] is not None:
                data[key] = _money(data[key])
        if data["excluded"] is not None:
            from apps.finance.api.serializers import excluded_data

            data["excluded"] = excluded_data(data["excluded"])
        data["is_partial"] = data["excluded"] is not None
        return Response(data)
