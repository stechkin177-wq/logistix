"""Выгрузка грузов и рейсов в Excel (те же фильтры, что у списков).

Книга openpyxl в режиме write_only, лимит строк как у заказов: больше - 400 с просьбой сузить
фильтр. Текст защищён от инъекции формул (safe_text), даты - в часовом поясе компании.
"""

import io

from django.http import HttpResponse
from django.utils import timezone
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Font
from rest_framework.exceptions import ValidationError

from .consignments.services import first_load, last_unload
from .orders.export import (
    CONTENT_TYPE,
    DATETIME_FORMAT,
    EXPORT_LIMIT,
    MONEY_FORMAT,
    _cell,
    _local,
    safe_text,
)

CONSIGNMENT_HEADERS = [
    "Груз",
    "Заказ",
    "Клиент",
    "Погрузка (город)",
    "Выгрузка (город)",
    "Вес, кг",
    "Объём, м³",
    "Паллет",
    "Погрузка",
    "Статус груза",
    "Рейсов",
    "Контейнер",
    "Накладная",
    "Температура",
]
TRIP_HEADERS = [
    "Рейс",
    "Статус",
    "Перевозчик",
    "Машина",
    "Водитель",
    "Заказы",
    "Грузы",
    "Сборный",
    "Цена перевозчика",
    "Валюта",
    "Создан",
]


def _check_limit(qs) -> None:
    if qs.values("pk")[EXPORT_LIMIT : EXPORT_LIMIT + 1].exists():
        raise ValidationError(
            f"Слишком много строк для выгрузки (больше {EXPORT_LIMIT:,}): "
            "сузьте фильтр и повторите".replace(",", " ")
        )


def _book(sheet, headers, widths, rows, filename, zone) -> HttpResponse:
    wb = Workbook(write_only=True)
    ws = wb.create_sheet(sheet)
    for column, width in zip("ABCDEFGHIJKLMNOP", widths):
        ws.column_dimensions[column].width = width
    bold = Font(bold=True)
    head = []
    for title in headers:
        cell = WriteOnlyCell(ws, value=title)
        cell.font = bold
        head.append(cell)
    ws.append(head)
    for build in rows:
        ws.append(build(ws))
    buffer = io.BytesIO()
    wb.save(buffer)
    today = timezone.now().astimezone(zone).date()
    response = HttpResponse(buffer.getvalue(), content_type=CONTENT_TYPE)
    response["Content-Disposition"] = f'attachment; filename="{filename}-{today.isoformat()}.xlsx"'
    response["Cache-Control"] = "private, no-store"
    return response


def export_consignments(qs, zone) -> HttpResponse:
    """qs - отфильтрованный набор грузов (с order, order__client, status, points, boxes...)."""
    _check_limit(qs)
    items = list(qs[:EXPORT_LIMIT])

    def make(c):
        stops = list(c.points.all())
        load, unload = first_load(stops), last_unload(stops)

        def build(ws):
            return [
                safe_text(c.name),
                safe_text(c.order.number),
                safe_text(c.order.client.name),
                safe_text(load.city if load else ""),
                safe_text(unload.city if unload else ""),
                _cell(ws, c.weight_kg, MONEY_FORMAT),
                _cell(ws, c.volume_m3, MONEY_FORMAT),
                c.pallets,
                _cell(ws, _local(load.window_from if load else None, zone), DATETIME_FORMAT),
                safe_text(c.status.name),
                getattr(c, "trips_count", 0),
                safe_text(c.container_number),
                safe_text(c.waybill),
                safe_text(c.temperature),
            ]

        return build

    widths = (28, 18, 28, 18, 18, 12, 12, 8, 18, 16, 8, 18, 18, 14)
    return _book(
        "Грузы", CONSIGNMENT_HEADERS, widths, [make(c) for c in items], "consignments", zone
    )


def export_trips(qs, zone, *, with_price: bool = True) -> HttpResponse:
    """qs - отфильтрованный набор рейсов (с carrier, status, currency, consignments...)."""
    _check_limit(qs)
    items = list(qs[:EXPORT_LIMIT])

    def make(trip):
        cargos = list({c.pk: c for c in trip.consignments.all()}.values())
        orders = sorted({c.order.number for c in cargos})

        def build(ws):
            return [
                safe_text(trip.number),
                safe_text(trip.status.name),
                safe_text(trip.carrier.name if trip.carrier_id else ""),
                safe_text(trip.vehicle_plate),
                safe_text(trip.driver_name),
                safe_text(", ".join(orders)),
                safe_text(", ".join(c.name for c in cargos)),
                "да" if trip.is_consolidated else "нет",
                _cell(ws, trip.carrier_price if with_price else None, MONEY_FORMAT),
                safe_text(trip.currency.code),
                _cell(ws, _local(trip.created_at, zone), DATETIME_FORMAT),
            ]

        return build

    widths = (20, 16, 28, 16, 24, 28, 36, 10, 18, 8, 18)
    return _book("Рейсы", TRIP_HEADERS, widths, [make(t) for t in items], "trips", zone)
