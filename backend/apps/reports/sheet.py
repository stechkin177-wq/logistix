"""Отчётный лист в отчёте по рейсу: строки и шапка из прочитанного Gemini.

Строки строятся тем же разбором, что перенос листа в расходы (ocr.expenses_transfer), и хранятся
как ReportLine(source="sheet"): прочитанное (read_value) и причины сомнения (flags) остаются при
правке водителем. Повторная привязка того же листа пересобирает его строки, дублей нет."""

import logging
import re
from decimal import Decimal, InvalidOperation
from types import SimpleNamespace

from django.db import transaction
from django.utils import timezone

from apps.core.handbooks.models import HandbookValue
from apps.ocr import currency as money
from apps.ocr import expenses_transfer

from . import moves
from .models import ReportLine, TripReport

HEADER_KEYS = (
    "start_odometer_km", "end_odometer_km", "remaining_fuel_tractor_l",
    "remaining_fuel_reefer_l", "reefer_engine_hours",
)  # fmt: skip
CASH_KEYS = ("cash_received", "cash_remaining")
LIST_SECTIONS = ("fuel_tractor", "fuel_reefer", "main_expenses", "car_costs", "maintenance")
MAX_AMOUNT = Decimal("999999999")  # как у ручной строки (services.clean_lines)
MAX_LITERS = Decimal("99999")  # поле liters: 8 знаков, 2 после запятой
logger = logging.getLogger(__name__)
CURRENCY_FLAG = "валюта не указана"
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


def _is_zero(value) -> bool:
    return expenses_transfer.plain_number(value) == 0


def _flags_for(sheet: dict, key: str) -> list[str]:
    out: list[str] = []
    for path, reasons in (sheet.get("flags") or {}).items():
        if path == key or path.startswith(f"{key}."):
            out += [str(r) for r in (reasons or []) if str(r) not in out]
    return out


def _header_of(raw: dict) -> dict:
    """Шапка листа; ответ модели не проверен схемой, поэтому каждое значение - с проверкой типа."""
    out: dict = {}
    header = raw.get("header")
    if isinstance(header, dict):
        for key in HEADER_KEYS:
            if header.get(key) not in (None, "") and not isinstance(header[key], dict | list):
                out[key] = header[key]
    for key in CASH_KEYS:
        value = raw.get(key)
        if not isinstance(value, dict):
            continue
        cash = {
            money.written(c) or str(c): v for c, v in value.items()
            # «остаток 0» - это ответ водителя, его надо сверить; «получено 0» - пустая клетка
            if v not in (None, "") and not isinstance(v, dict | list)
            and (key == "cash_remaining" or not _is_zero(v))
        }  # fmt: skip
        if cash:
            out[key] = cash
    return out


def _clean_raw(raw) -> dict:
    """Разделы листа в ожидаемой форме: строки-словари; остальное (мусор модели) отбрасывается."""
    if not isinstance(raw, dict):
        return {}
    out = {k: v for k, v in raw.items() if k not in (*LIST_SECTIONS, "expenses")}
    for key in LIST_SECTIONS:
        if isinstance(raw.get(key), list):
            out[key] = [x for x in raw[key] if isinstance(x, dict)]
    expenses = raw.get("expenses")
    if isinstance(expenses, dict):
        out["expenses"] = {
            str(c): [x for x in rows if isinstance(x, dict)]
            for c, rows in expenses.items() if isinstance(rows, list)
        }  # fmt: skip
    return out


def expected_lines(doc) -> list[dict]:
    """Строки, которые лист даёт отчёту: разбор переноса в расходы над очищенным JSON, без
    сумм сверх лимита. Элемент - как у expenses_transfer.proposed_lines плюс "liters"."""
    sheet = doc.sheet or {}
    raw = _clean_raw(sheet.get("raw"))
    view = SimpleNamespace(
        sheet={**sheet, "raw": raw}, review=doc.review, created_at=doc.created_at, trip=doc.trip,
    )
    try:
        proposed = expenses_transfer.proposed_lines(view, cards=True)
    except (AttributeError, TypeError, ValueError, KeyError) as exc:
        logger.warning("Лист %s: строки не разобраны: %s", doc.pk, exc)
        return []
    known = set(
        HandbookValue.objects.filter(handbook__code="currency", is_active=True).values_list(
            "code", flat=True
        )
    )
    out = []
    for item in proposed:
        if Decimal(item["amount"]) > MAX_AMOUNT:
            continue
        liters = None
        if item["category"] == "FUEL":
            liters = _decimal(value_at(raw, f"{item['key']}.liters"))
            if liters is not None and not (0 < liters <= MAX_LITERS):
                liters = None
        if item["currency"] not in known:  # нет в справочнике: строку не теряем, а спрашиваем
            item = {**item, "currency": money.DEFAULT, "currency_by": money.UNKNOWN,
                    "missing": item["currency"]}  # fmt: skip
        out.append({**item, "liters": liters})
    return out


def active_documents(report: TripReport):
    """Документы отчёта, которые водитель не убирал."""
    return report.documents.filter(removed_from_report_at__isnull=True).order_by("created_at", "id")


def is_foreign(report: TripReport, lines) -> bool:
    """В отчёте есть другие валюты, поэтому строку без валюты нельзя молча считать в тенге."""
    header = report.sheet_header or {}
    codes = {
        c for key in CASH_KEYS for c, v in (header.get(key) or {}).items()
        if expenses_transfer.plain_number(v)
    }  # fmt: skip
    return any(
        c != money.DEFAULT for c in codes | {x.currency.code for x in lines if not x.fuel_card}
    )


def asks_currency(line: ReportLine, by: str | None, foreign: bool) -> bool:
    """Валюту строки листа определить не удалось - её должен назвать человек. Ремонт или мойка
    в рейсе, где всё в тенге, вопросов не вызывают; заправка без цены литра - вызывает всегда."""
    return (
        by == money.UNKNOWN and not line.fuel_card and (foreign or line.kind == ReportLine.FUEL)
    )


def _mark_currency(report: TripReport) -> None:
    """Отметка «валюта не указана» для водителя: зависит от всех страниц листа сразу."""
    lines = list(report.lines.select_related("currency"))
    foreign = is_foreign(report, lines)
    for line in lines:
        by = (line.read_value or {}).get("currency_by")
        if line.source != ReportLine.SHEET or by is None:
            continue
        ask = asks_currency(line, by, foreign)
        if ask != (CURRENCY_FLAG in line.flags):
            rest = [f for f in line.flags if f != CURRENCY_FLAG]
            line.flags = [*rest, CURRENCY_FLAG] if ask else rest
            line.save(update_fields=["flags"])


def rebuild_header(report: TripReport) -> None:
    header: dict = {}
    for doc in active_documents(report):
        for key, value in _header_of((doc.sheet or {}).get("raw") or {}).items():
            if isinstance(value, dict):
                # ноль со второй страницы не затирает сумму, прочитанную на первой
                old = header.get(key, {})
                value = {**old, **{c: v for c, v in value.items() if not _is_zero(v) or c not in old}}
            header[key] = value
    report.sheet_header = header
    report.save(update_fields=["sheet_header", "updated_at"])


@transaction.atomic
def attach_sheet(report: TripReport, doc) -> None:
    """Привязывает лист к отчёту и (пере)создаёт его строки и шапку отчёта."""
    if doc.trip_report_id != report.pk or doc.removed_from_report_at is not None:
        doc.trip_report, doc.removed_from_report_at = report, None
        doc.save(update_fields=["trip_report", "removed_from_report_at"])
    ReportLine.objects.filter(report=report, source_doc=doc).delete()
    sheet = doc.sheet or {}
    currencies = {
        v.code: v for v in HandbookValue.objects.filter(handbook__code="currency", is_active=True)
    }
    categories = {
        v.code: v
        for v in HandbookValue.objects.filter(handbook__code="expense_category", is_active=True)
    }
    position = report.lines.count()
    for item in expected_lines(doc):
        currency = currencies.get(item["currency"])
        category = categories.get(item["category"]) or categories.get("OTHER")
        if currency is None or category is None:
            continue
        fuel = item["category"] == "FUEL"
        liters = item["liters"]
        flags = _flags_for(sheet, item["key"])
        if fuel and liters is None and "литры не распознаны" not in flags:
            flags.append("литры не распознаны")
        if item.get("guess"):
            flags.append(item["guess"])
        read = {"amount": item["amount"], "currency": item["currency"], "spent_on": item["date"],
                "currency_by": item["currency_by"]}  # fmt: skip
        if not item["dated"]:
            read["undated"] = True  # даты на листе нет, стоит день конца рейса
        if liters is not None:
            read["liters"] = str(liters)
        ReportLine.objects.create(
            report=report, kind=ReportLine.FUEL if fuel else ReportLine.EXPENSE,
            category=category, amount=Decimal(item["amount"]), currency=currency,
            liters=liters, spent_on=item["date"], note=item["title"][:255], position=position,
            source=ReportLine.SHEET, source_doc=doc, source_path=item["key"], read_value=read,
            flags=flags, country=item["country"], reefer=item.get("reefer", False),
            fuel_card=item.get("fuel_card", False),
        )  # fmt: skip
        position += 1
    moves.import_sheet(report, doc)
    rebuild_header(report)
    _mark_currency(report)


@transaction.atomic
def detach_doc(report: TripReport, doc) -> None:
    """Убирает документ из отчёта: его строки удаляются, ручные остаются; документ офис видит.
    Связь с отчётом остаётся (отметка removed_from_report_at): лист не перенести в расходы из
    «Распознавания», повтор загрузки из офлайн-очереди не вернёт его в отчёт."""
    ReportLine.objects.filter(report=report, source_doc=doc).delete()
    report.moves.filter(source_doc=doc).delete()
    doc.removed_from_report_at = timezone.now()
    doc.save(update_fields=["removed_from_report_at"])
    rebuild_header(report)
    _mark_currency(report)
