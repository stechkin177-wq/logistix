"""Данные для подстановок в шаблонах писем и адреса получателей по записям системы."""

from __future__ import annotations

from apps.forwarding.models import Client, Contact, ContactChannel

PLACEHOLDERS = (
    "company_name", "client_name", "order_number", "trip_number", "carrier_name", "sender_name",
    "invoice_number", "invoice_amount", "invoice_due_date", "route", "loading_date",
    "driver_name", "vehicle_plate",
)  # fmt: skip


def _date(value) -> str:
    return value.strftime("%d.%m.%Y") if value else ""


def _consignments(order=None, trip=None):
    if trip is not None:
        qs = trip.consignments.filter(order__deleted_at__isnull=True)
    elif order is not None:
        qs = order.consignments.all()
    else:
        return []
    return list(qs.prefetch_related("points").order_by("id"))


def route_and_loading(order=None, trip=None) -> tuple[str, str]:
    """Маршрут «Город - Город» (города по порядку остановок без повторов подряд) и дата
    первой погрузки по грузам заказа или рейса."""
    cities: list[str] = []
    loads = []
    for cons in _consignments(order, trip):
        for point in sorted(cons.points.all(), key=lambda p: (p.seq, p.pk)):
            city = (point.city or "").strip()
            if city and (not cities or cities[-1] != city):
                cities.append(city)
            if point.kind == "load" and point.window_from:
                loads.append(point.window_from)
    return " - ".join(cities), _date(min(loads)) if loads else ""


def _money(value) -> str:
    return f"{value:,.2f}".replace(",", " ").replace(".", ",")


def invoice_values(invoice) -> dict:
    if invoice is None:
        return {"invoice_number": "", "invoice_amount": "", "invoice_due_date": ""}
    currency = invoice.currency.code if invoice.currency_id else ""
    amount = f"{_money(invoice.total_gross)} {currency}".strip()
    return {
        "invoice_number": invoice.number or "",
        "invoice_amount": amount,
        "invoice_due_date": _date(invoice.due_date),
    }


def party_emails(party) -> list[str]:
    """Все адреса контрагента без повторов: сначала основной контакт, потом остальные
    контакты (email и каналы типа email), в конце «Email для счетов»."""
    if party is None:
        return []
    kind = "client" if isinstance(party, Client) else "carrier"
    contacts = list(
        Contact.objects.filter(**{kind: party})
        .prefetch_related("channels")
        .order_by("-is_primary", "id")
    )
    found: list[str] = []

    def add(value: str):
        value = (value or "").strip()
        if value and value.lower() not in {x.lower() for x in found}:
            found.append(value)

    for contact in contacts:
        add(contact.email)
        for ch in contact.channels.all():
            if ch.kind == ContactChannel.EMAIL:
                add(ch.value)
    add(party.invoice_email)
    return found


def resolve_party(*, client=None, carrier=None, order=None, trip=None):
    """Контрагент для адресов: явно заданный, иначе клиент заказа, иначе перевозчик рейса."""
    if client is not None:
        return client
    if carrier is not None:
        return carrier
    if order is not None:
        return order.client
    if trip is not None and trip.carrier_id:
        return trip.carrier
    return None
