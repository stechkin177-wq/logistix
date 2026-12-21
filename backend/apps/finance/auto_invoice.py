"""«Что делать без меня»: черновик счёта клиенту после завершения рейса.

Включается настройкой компании auto_invoice_after_trip. Счёт создаётся ТОЛЬКО черновиком: система
его не выставляет и не отправляет, а зовёт сотрудников с правом finance.create проверить и
отправить самим. Черновик делается, когда все рейсы заказа завершены, у заказа ещё нет
действующего счёта клиенту и есть строки дохода, не вошедшие в другие счета. Ошибка здесь не
мешает завершению рейса: она пишется в журнал, рейс завершается как обычно.
"""

import logging

from django.db import transaction

from apps.forwarding.finance_lines.models import OrderService

from .models import CompanyFinancialSettings, Invoice, InvoiceItem

logger = logging.getLogger(__name__)

OPEN_TRIP_EXCLUDE = ("COMPLETED", "CANCELLED")


def _enabled(company) -> bool:
    from apps.forwarding.trips.resources import effective_modules

    return bool(company.auto_invoice_after_trip) and "finance" in effective_modules(company.pk)


def _order_done(order) -> bool:
    """Все действующие рейсы заказа завершены (отменённые не мешают)."""
    from apps.forwarding.models import Trip

    trips = Trip.objects.filter(consignments__order=order, deleted_at__isnull=True).distinct()
    return trips.exists() and not trips.exclude(status__code__in=OPEN_TRIP_EXCLUDE).exists()


def _has_active_out_invoice(order) -> bool:
    return (
        Invoice.objects.filter(order=order, direction="out", deleted_at__isnull=True)
        .exclude(status="cancelled")
        .exists()
    )


def _free_income_lines(order) -> list:
    busy = InvoiceItem.objects.filter(
        invoice__direction="out", invoice__deleted_at__isnull=True, line__order=order
    ).exclude(invoice__status="cancelled")
    return list(
        OrderService.objects.filter(order=order, income__gt=0)
        .exclude(pk__in=busy.values("line_id"))
        .order_by("-is_base", "pk")
    )


def draft_for_order(order, user=None) -> Invoice | None:
    """Черновик счёта клиенту по свободным строкам дохода заказа; None, если делать нечего."""
    from . import invoices

    if order.deleted_at is not None or _has_active_out_invoice(order) or not _order_done(order):
        return None
    lines = _free_income_lines(order)
    if not lines:
        return None
    settings_ = CompanyFinancialSettings.objects.filter(company_id=order.company_id).first()
    vat = settings_.default_vat_rate if settings_ else None
    if vat is None:  # без ставки НДС по умолчанию счёт не собрать: пропускаем молча
        logger.info("Черновик счёта по заказу %s не создан: нет ставки НДС", order.pk)
        return None
    items = [{"title": ln.title, "amount_net": ln.income, "line": ln} for ln in lines]
    return invoices.create_draft(
        direction="out",
        party=order.client,
        order=order,
        currency=order.currency,
        vat_rate=vat,
        items=items,
        user=user,
        comment="Черновик подготовлен автоматически после завершения рейса",
    )


def after_trip_completed(trip, user=None) -> list[Invoice]:
    """Вызывается при переходе рейса в «Завершён». Возвращает созданные черновики."""
    from apps.forwarding.orders.models import Order
    from apps.notifications import services as notifications

    if not _enabled(trip.company):
        return []
    created = []
    orders = Order.objects.filter(
        consignments__trip_links__trip=trip, deleted_at__isnull=True
    ).distinct()
    for order in orders.select_related("client", "currency").order_by("pk"):
        try:
            with transaction.atomic():
                invoice = draft_for_order(order, user=user)
        except Exception:  # noqa: BLE001 - автоматика не должна ронять завершение рейса
            logger.exception("Черновик счёта по заказу %s не создан", order.pk)
            continue
        if invoice is None:
            continue
        created.append(invoice)
        amount = sum((i.amount_net for i in invoice.items.all()), start=0)
        notifications.notify(
            "invoice.draft_ready",
            notifications.office_users("finance.create"),
            {
                "order": order.number,
                "client": order.client.name,
                "amount": f"{amount:,.2f} {order.currency.code}".replace(",", " "),
                "invoice_id": invoice.pk,
            },
            link=f"/finance/invoices/{invoice.pk}",
        )
    return created
