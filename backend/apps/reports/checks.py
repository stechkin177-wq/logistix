"""Автосверки отчёта по рейсу: что офису стоит проверить глазами.

Чистая функция над данными отчёта; нет данных для сверки - сверка молчит. Элемент:
{"code", "level": "warning"|"info", "message", "path"?}."""

from collections import defaultdict
from decimal import Decimal, InvalidOperation

from apps.core.handbooks.models import HandbookValue

from .models import DriverAdvance, ReportLine, TripReport
from .sheet import active_documents, expected_lines, value_at

ODOMETER_TOLERANCE_KM = 5
CASH_TOLERANCE = Decimal("1")
PRICE_TOLERANCE = Decimal("0.01")  # 1 %


def _num(value) -> Decimal | None:
    if value in (None, ""):
        return None
    try:
        return Decimal(str(value).replace(" ", "").replace(",", "."))
    except InvalidOperation:
        return None


def _fmt(value: Decimal) -> str:
    return f"{value.normalize():f}"


def _odometer(report: TripReport, header: dict) -> list[dict]:
    from apps.fleet.models import MileageReading

    sheet_km = _num(header.get("end_odometer_km"))
    if sheet_km is None:
        return []
    end = (
        MileageReading.objects.filter(trip=report.trip, source=MileageReading.TRIP_END)
        .order_by("-recorded_at", "-id")
        .first()
    )
    if end is None or abs(sheet_km - end.odometer_km) <= ODOMETER_TOLERANCE_KM:
        return []
    return [{
        "code": "odometer", "level": "warning", "key": "odometer",
        "message": f"Одометр: на листе {_fmt(sheet_km)}, при завершении рейса {end.odometer_km}",
        "title": "Одометр не совпал",
        "options": [
            {"label": f"{_fmt(sheet_km)} · как на листе", "resolve": True},
            {"label": f"{end.odometer_km} · как в рейсе", "resolve": True,
             "set": {"target": "header", "key": "end_odometer_km", "value": str(end.odometer_km)}},
        ],
        "edit": {"target": "header", "key": "end_odometer_km"},
    }]  # fmt: skip


def _cash(report: TripReport, header: dict, lines: list[ReportLine]) -> list[dict]:
    out: list[dict] = []
    def cash(key):
        value = header.get(key)
        return {c: _num(v) for c, v in value.items()} if isinstance(value, dict) else {}

    received, remaining = cash("cash_received"), cash("cash_remaining")
    if received:
        advances: dict[str, Decimal] = defaultdict(Decimal)
        for a in DriverAdvance.objects.filter(trip=report.trip).select_related("currency"):
            advances[a.currency.code] += a.amount
        diff = [
            f"{cur}: на листе {_fmt(v)}, авансов в учёте {_fmt(advances.get(cur, Decimal(0)))}"
            for cur, v in received.items()
            if v is not None and abs(v - advances.get(cur, Decimal(0))) > CASH_TOLERANCE
        ]
        if diff:
            out.append({"code": "cash_received", "level": "warning", "key": "cash_received",
                        "title": "Наличные: получено не совпало с авансами",
                        "message": "Получено наличными - " + "; ".join(diff)})  # fmt: skip
    spent: dict[str, Decimal] = defaultdict(Decimal)
    for line in lines:
        spent[line.currency.code] += line.amount
    diff = []
    for cur, rest in remaining.items():
        got = received.get(cur)
        if rest is None or got is None:
            continue
        expected = got - spent.get(cur, Decimal(0))
        if abs(expected - rest) > CASH_TOLERANCE:
            diff.append(f"{cur}: на листе {_fmt(rest)}, по расчёту {_fmt(expected)}")
    if diff:
        out.append({"code": "cash_remaining", "level": "warning", "key": "cash_remaining",
                    "title": "Остаток денег не сходится",
                    "message": "Остаток денег - " + "; ".join(diff)})  # fmt: skip
    return out


def _lines(lines: list[ReportLine]) -> list[dict]:
    out: list[dict] = []
    sheet_lines = [x for x in lines if x.source == ReportLine.SHEET]
    for line in sheet_lines:
        raw = ((line.source_doc.sheet or {}).get("raw") or {}) if line.source_doc_id else {}
        price = _num(value_at(raw, f"{line.source_path}.price")) if line.source_path else None
        if line.kind == ReportLine.FUEL and price and line.liters and line.amount:
            expected = line.liters * price
            if abs(expected - line.amount) > line.amount * PRICE_TOLERANCE:
                out.append({
                    "code": "fuel_price", "level": "warning", "path": line.source_path,
                    "key": f"fuel_price:{line.pk}", "line": line.pk, "title": "Топливо: сумма не сходится с ценой",
                    "options": [{
                        "label": f"{_fmt(expected.quantize(Decimal('0.01')))} · по цене за литр",
                        "resolve": True,
                        "set": {"target": "line", "line": line.pk, "field": "amount",
                                "value": _fmt(expected.quantize(Decimal('0.01')))},
                    }],
                    "edit": {"target": "line", "line": line.pk, "field": "amount"},
                    "message": f"{line.note}: {_fmt(line.liters)} л x {_fmt(price)} = "
                               f"{_fmt(expected.quantize(Decimal('0.01')))}, "
                               f"а сумма {_fmt(line.amount)}",
                })  # fmt: skip
        if line.flags and not line.driver_confirmed:
            out.append({"code": "flagged", "level": "info", "path": line.source_path,
                        "key": f"flagged:{line.pk}", "line": line.pk, "actionable": True,
                        "title": f"Сомнительно прочитано: {line.note or 'строка'}",
                        "edit": {"target": "line", "line": line.pk, "field": "amount"},
                        "message": f"{line.note}: {'; '.join(line.flags)}"})  # fmt: skip
        elif line.flags:
            out.append({"code": "confirmed", "level": "info", "path": line.source_path,
                        "message": f"Водитель сверил с листом ({line.note}): "
                                   f"{'; '.join(line.flags)}"})  # fmt: skip
        if line.driver_edited:
            was = _num((line.read_value or {}).get("amount"))
            was_text = _fmt(was) if was is not None else "-"
            out.append({
                "code": "edited", "level": "info", "path": line.source_path,
                "message": f"Исправлено водителем ({line.note}): было {was_text}, "
                           f"стало {_fmt(line.amount)}",
            })  # fmt: skip
    # одинаковые строки: ручная повторяет строку листа или один лист снят дважды
    first_doc: dict[tuple, int | None] = {}
    for line in sheet_lines:
        first_doc.setdefault((line.spent_on, line.amount, line.currency_id), line.source_doc_id)
    for line in lines:
        key = (line.spent_on, line.amount, line.currency_id)
        if key not in first_doc:
            continue
        if line.source == ReportLine.MANUAL or first_doc[key] != line.source_doc_id:
            out.append({
                "code": "duplicate", "level": "warning", "key": f"duplicate:{line.pk}",
                "line": line.pk, "title": "Похоже на повтор строки",
                "options": [
                    {"label": "Это не повтор", "resolve": True},
                    {"label": "Удалить строку", "resolve": True, "delete_line": line.pk},
                ],
                "message": f"Похоже на повтор строки листа: {line.spent_on:%d.%m} "
                           f"{_fmt(line.amount)} {line.currency.code}"
                           f"{f' ({line.note})' if line.note else ''}",
            })  # fmt: skip
    return out


def _removed(report: TripReport, lines: list[ReportLine]) -> list[dict]:
    """Строки листа, которые водитель убрал из отчёта: прочитанное остаётся видно офису."""
    present = {(x.source_doc_id, x.source_path) for x in lines if x.source == ReportLine.SHEET}
    currencies = set(
        HandbookValue.objects.filter(handbook__code="currency", is_active=True).values_list(
            "code", flat=True
        )
    )
    out = []
    for doc in active_documents(report):
        for item in expected_lines(doc):
            if item["currency"] in currencies and (doc.pk, item["key"]) not in present:
                out.append({
                    "code": "removed", "level": "warning", "path": item["key"],
                    "key": f"removed:{doc.pk}:{item['key']}", "title": "Водитель убрал строку листа",
                    "message": f"Водитель убрал строку листа: {item['title']}, "
                               f"{_fmt(Decimal(item['amount']))} {item['currency']}",
                })  # fmt: skip
    return out


def run(report: TripReport) -> list[dict]:
    header = report.sheet_header or {}
    lines = list(report.lines.select_related("currency", "source_doc"))
    return [
        *_odometer(report, header), *_cash(report, header, lines), *_lines(lines),
        *_removed(report, lines),
    ]  # fmt: skip
