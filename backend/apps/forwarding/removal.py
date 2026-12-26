"""Что нельзя убрать в корзину: запись, на которую опираются незакрытые рейсы, заказы и деньги.

Проверки одинаковы при любом учёте (legacy, shadow, new). Отказ - 409 с понятной причиной: что
мешает и что сделать сначала. Ничего не удаляется и не пересчитывается само."""

from rest_framework import status
from rest_framework.exceptions import APIException

DONE_TRIP = ("COMPLETED", "CANCELLED")
DONE_ORDER = ("completed", "cancelled")
SHOWN = 3


class RemovalBlocked(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "in_use"


def _listed(numbers) -> str:
    numbers = [str(n) for n in numbers]
    more = len(numbers) - SHOWN
    return ", ".join(numbers[:SHOWN]) + (f" и ещё {more}" if more > 0 else "")


def _refuse(what: str, reason: str, numbers, then: str) -> None:
    raise RemovalBlocked(f"Нельзя убрать {what}: {reason} {_listed(numbers)}. {then}")


def _open_trips(**where) -> list[str]:
    from .models import Trip

    return list(
        Trip.objects.filter(**where).exclude(status__code__in=DONE_TRIP)
        .order_by("-pk").values_list("number", flat=True)
    )  # fmt: skip


def _invoice_names(invoices) -> list[str]:
    return [i.number or f"черновик #{i.pk}" for i in invoices]


def _unpaid(**where) -> list[str]:
    """Черновики и выставленные счета с остатком."""
    from apps.finance.invoices import annotate_paid
    from apps.finance.models import Invoice

    rows = annotate_paid(Invoice.objects.filter(**where).exclude(status="cancelled"))
    return _invoice_names(
        i for i in rows.order_by("-pk") if i.status == "draft" or i.total_gross > i.paid
    )


def active_invoices(**where) -> list[str]:
    from apps.finance.models import Invoice

    return _invoice_names(
        Invoice.objects.filter(**where).exclude(status="cancelled").order_by("-pk")
    )


def check_client(client) -> None:
    from .models import Order

    orders = list(
        Order.objects.filter(client=client).exclude(status__code__in=DONE_ORDER)
        .order_by("-pk").values_list("number", flat=True)
    )  # fmt: skip
    if orders:
        _refuse("клиента", "есть незавершённые заказы", orders, "Сначала завершите их")
    if unpaid := _unpaid(client=client):
        _refuse("клиента", "есть неоплаченные счета", unpaid, "Сначала закройте долг")


def check_carrier(carrier) -> None:
    if trips := _open_trips(carrier=carrier):
        _refuse("перевозчика", "есть незавершённые рейсы", trips, "Сначала завершите их")
    if unpaid := _unpaid(carrier=carrier):
        _refuse("перевозчика", "есть неоплаченные счета", unpaid, "Сначала закройте долг")


def check_vehicle(vehicle) -> None:
    trips = _open_trips(vehicle=vehicle) + _open_trips(trailer=vehicle)
    if trips:
        _refuse(
            "машину", "она в незавершённых рейсах", trips,
            "Сначала завершите рейс или замените в нём машину",
        )  # fmt: skip


def check_driver(driver) -> None:
    from apps.reports.models import TripReport

    if trips := _open_trips(driver=driver):
        _refuse(
            "водителя", "он в незавершённых рейсах", trips,
            "Сначала завершите рейс или замените в нём водителя",
        )  # fmt: skip
    waiting = list(
        TripReport.objects.filter(
            driver=driver, status=TripReport.SUBMITTED, trip__deleted_at__isnull=True
        ).order_by("-pk").values_list("trip__number", flat=True)
    )  # fmt: skip
    if waiting:
        _refuse("водителя", "не проверены отчёты по рейсам", waiting, "Сначала примите их")


def check_order(order, *, perms=(), reason=None) -> None:
    """Заказ со счётом или со строками в закрытом месяце."""
    from apps.finance import periods

    from .finance_lines.models import OrderService

    if invoices := active_invoices(order=order):
        _refuse("заказ", "по нему есть счета", invoices, "Сначала отмените их")
    lines = OrderService.objects.filter(order=order).exclude(income=0, expense=0)
    for day in sorted(set(lines.values_list("date", flat=True))):
        periods.check_system_date(order.company_id, day, perms, reason)


class InvoicesRemain(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "order_has_invoices"


def check_cancel(order, new_status, confirmed: bool) -> None:
    """Отмена заказа счета не трогает: сотрудник должен это увидеть и подтвердить."""
    if new_status.code != "cancelled" or confirmed:
        return
    if invoices := active_invoices(order=order):
        raise InvoicesRemain(
            f"По заказу {order.number} есть счета: {_listed(invoices)}. Они останутся в силе, "
            "и долг по ним не пропадёт. Если они не нужны, отмените их отдельно"
        )


def check_trip(trip, *, perms=(), reason=None) -> None:
    """Рейс с отчётом водителя, со счётом перевозчика или завершённый в закрытом месяце."""
    from apps.finance import periods
    from apps.reports import handover

    from .finance_lines.models import OrderService

    if handover.has_started_report(trip):
        raise RemovalBlocked(
            f"Нельзя убрать рейс {trip.number}: по нему есть отчёт водителя. "
            "Если рейс не состоялся, поставьте ему статус «Отменён»"
        )
    if invoices := active_invoices(trip=trip):
        _refuse("рейс", "по нему есть счета", invoices, "Сначала отмените их")
    lines = OrderService.objects.filter(trip=trip).exclude(income=0, expense=0)
    if numbers := sorted(set(lines.values_list("order__number", flat=True))):
        _refuse(
            "рейс", "его суммы стоят в заказах", numbers,
            "Сначала уберите их в деньгах заказа",
        )  # fmt: skip
    if trip.completed_at is not None:
        from django.utils import timezone

        periods.check_system_date(
            trip.company_id, timezone.localtime(trip.completed_at).date(), perms, reason
        )
