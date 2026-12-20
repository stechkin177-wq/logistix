"""Отчётный лист в отчёте по рейсу: строки и шапка из прочитанного Gemini.

Строки строятся тем же разбором, что перенос листа в расходы (ocr.expenses_transfer), и хранятся
как ReportLine(source="sheet"): прочитанное (read_value) и причины сомнения (flags) остаются при
правке водителем. Повторная привязка того же листа пересобирает его строки, дублей нет."""

import re
from decimal import Decimal, InvalidOperation

from django.db import transaction

from apps.core.handbooks.models import HandbookValue
from apps.ocr import expenses_transfer

from .models import ReportLine, TripReport

HEADER_KEYS = (
    "start_odometer_km", "end_odometer_km", "remaining_fuel_tractor_l",
    "remaining_fuel_reefer_l", "reefer_engine_hours",
)  # fmt: skip
CASH_KEYS = ("cash_received", "cash_remaining")
_TOKEN = re.compile(r"([^.\[\]]+)|\[(\d+)\]")


def value_at(raw: dict, path: str):
    """Значение прочитанного JSON по пути «fuel_tractor[0].price» / «expenses.KZT[1]»."""
    node = raw
    for name, index in _TOKEN.findall(path):
        if index:
            node = node[int(index)] if isinstance(node, list) and int(index) < len(node) else None
        else:
            node = node.get(name) if isinstance(node, dict) else None
        if node is None:
            return None
    return node


def _decimal(value) -> Decimal | None:
    if value in (None, ""):
        return None
    try:
        return Decimal(str(value).replace(" ", "").replace(",", "."))
    except InvalidOperation:
        return None


def _flags_for(sheet: dict, key: str) -> list[str]:
    out: list[str] = []
    for path, reasons in (sheet.get("flags") or {}).items():
        if path == key or path.startswith(f"{key}."):
            out += [str(r) for r in (reasons or []) if str(r) not in out]
    return out


def _header_of(raw: dict) -> dict:
    out: dict = {}
    header = raw.get("header") or {}
    for key in HEADER_KEYS:
        if header.get(key) not in (None, ""):
            out[key] = header[key]
    for key in CASH_KEYS:
        cash = {c: v for c, v in (raw.get(key) or {}).items() if v not in (None, "", 0)}
        if cash:
            out[key] = cash
    return out


def rebuild_header(report: TripReport) -> None:
    header: dict = {}
    for doc in report.documents.order_by("created_at", "id"):
        for key, value in _header_of((doc.sheet or {}).get("raw") or {}).items():
            header[key] = {**header.get(key, {}), **value} if isinstance(value, dict) else value
    report.sheet_header = header
    report.save(update_fields=["sheet_header", "updated_at"])


@transaction.atomic
def attach_sheet(report: TripReport, doc) -> None:
    """Привязывает лист к отчёту и (пере)создаёт его строки и шапку отчёта."""
    if doc.trip_report_id != report.pk:
        doc.trip_report = report
        doc.save(update_fields=["trip_report"])
    ReportLine.objects.filter(report=report, source_doc=doc).delete()
    sheet = doc.sheet or {}
    raw = sheet.get("raw") or {}
    currencies = {v.code: v for v in HandbookValue.objects.filter(handbook__code="currency")}
    categories = {
        v.code: v for v in HandbookValue.objects.filter(handbook__code="expense_category")
    }
    position = report.lines.count()
    for item in expenses_transfer.proposed_lines(doc):
        currency = currencies.get(item["currency"])
        category = categories.get(item["category"]) or categories.get("OTHER")
        if currency is None or category is None:
            continue
        fuel = item["category"] == "FUEL"
        liters = _decimal(value_at(raw, f"{item['key']}.liters")) if fuel else None
        read = {"amount": item["amount"], "currency": item["currency"], "spent_on": item["date"]}
        if liters is not None:
            read["liters"] = str(liters)
        ReportLine.objects.create(
            report=report, kind=ReportLine.FUEL if fuel else ReportLine.EXPENSE,
            category=category, amount=Decimal(item["amount"]), currency=currency,
            liters=liters, spent_on=item["date"], note=item["title"][:255], position=position,
            source=ReportLine.SHEET, source_doc=doc, source_path=item["key"], read_value=read,
            flags=_flags_for(sheet, item["key"]),
        )  # fmt: skip
        position += 1
    rebuild_header(report)


@transaction.atomic
def detach_doc(report: TripReport, doc) -> None:
    """Убирает документ из отчёта: его строки удаляются, ручные остаются; документ офис видит."""
    ReportLine.objects.filter(report=report, source_doc=doc).delete()
    doc.trip_report = None
    doc.save(update_fields=["trip_report"])
    rebuild_header(report)
