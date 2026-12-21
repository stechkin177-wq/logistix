"""Сумма заказов клиента и сумма рейсов перевозчика в базовой валюте компании.

Каждая сумма пересчитывается по курсу на дату заказа (не указана - дата создания; для рейса -
на самую раннюю дату заказов его грузов, без заказов - на дату создания рейса). Отменённые и
удалённые не считаются. Если курса на дату нет, сумма не придумывается: такая запись
пропускается, а сторона помечается «неполной» (partial), чтобы экран мог это показать.
"""

from collections import defaultdict
from datetime import date
from decimal import Decimal

from django.db.models import Min
from django.utils import timezone

from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import get_current_company_id

from .errors import FinanceError
from .fx import _company, resolve_rate
from .models import CompanyFinancialSettings
from .money import ZERO, quantize_money

CANCELLED_ORDER = "cancelled"
CANCELLED_TRIP = "CANCELLED"


def base_currency():
    """Базовая валюта компании; не задана - тенге."""
    settings = (
        CompanyFinancialSettings.objects.filter(company_id=get_current_company_id())
        .select_related("base_currency")
        .first()
    )
    if settings is not None and settings.base_currency_id:
        return settings.base_currency
    return HandbookValue.objects.filter(handbook__code="currency", code="KZT").first()


class _Converter:
    def __init__(self, base):
        self.base = base
        self.company = _company(get_current_company_id())
        self.cache: dict[tuple[int, date], Decimal | None] = {}
        self.currencies = {}

    def __call__(self, amount, currency_id, day: date) -> Decimal | None:
        if currency_id == self.base.pk:
            return Decimal(amount)
        key = (currency_id, day)
        if key not in self.cache:
            if currency_id not in self.currencies:
                self.currencies[currency_id] = HandbookValue.objects.get(pk=currency_id)
            try:
                rate = resolve_rate(self.company, self.currencies[currency_id], self.base, day)[0]
            except FinanceError:
                rate = None
            self.cache[key] = rate
        rate = self.cache[key]
        return None if rate is None else Decimal(amount) * rate


def _sum(rows, convert) -> dict[int, dict]:
    totals: dict[int, Decimal] = defaultdict(lambda: ZERO)
    partial: set[int] = set()
    for party_id, amount, currency_id, day in rows:
        if not amount or currency_id is None:
            continue
        value = convert(amount, currency_id, day)
        if value is None:
            partial.add(party_id)
        else:
            totals[party_id] += value
    ids = set(totals) | partial
    return {
        pid: {"amount": quantize_money(totals.get(pid, ZERO)), "partial": pid in partial}
        for pid in ids
    }


def client_order_totals(client_ids) -> tuple[dict[int, dict], str]:
    from apps.forwarding.orders.models import Order

    base = base_currency()
    if base is None:
        return {}, ""
    orders = (
        Order.objects.filter(client_id__in=list(client_ids))
        .exclude(status__code=CANCELLED_ORDER)
        .values_list("client_id", "client_rate", "currency_id", "order_date", "created_at")
    )
    rows = [  # дата заказа не указана - дата его создания
        (cid, rate, cur, day or timezone.localdate(created))
        for cid, rate, cur, day, created in orders
    ]
    return _sum(rows, _Converter(base)), base.code


def carrier_trip_totals(carrier_ids) -> tuple[dict[int, dict], str]:
    from apps.forwarding.models import Trip

    base = base_currency()
    if base is None:
        return {}, ""
    trips = (
        Trip.objects.filter(carrier_id__in=list(carrier_ids), deleted_at__isnull=True)
        .exclude(status__code=CANCELLED_TRIP)
        .annotate(first_order_date=Min("consignments__order__order_date"))
        .values_list("carrier_id", "carrier_price", "currency_id", "first_order_date", "created_at")
    )
    rows = [
        (cid, price, cur, day or timezone.localdate(created))
        for cid, price, cur, day, created in trips
    ]
    return _sum(rows, _Converter(base)), base.code
