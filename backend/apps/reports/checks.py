"""Автосверки отчёта по рейсу: что офису стоит проверить глазами.

Чистая функция над данными отчёта; нет данных для сверки - сверка молчит. Элемент:
{"code", "level": "warning"|"info", "message", "path"?}."""

from collections import defaultdict
from decimal import Decimal, InvalidOperation

from .models import DriverAdvance, ReportLine, TripReport
from .sheet import value_at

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
        "code": "odometer", "level": "warning",
        "message": f"Одометр: на листе {_fmt(sheet_km)}, при завершении рейса {end.odometer_km}",
    }]  # fmt: skip


def _cash(report: TripReport, header: dict, lines: list[ReportLine]) -> list[dict]:
    out: list[dict] = []
    received = {c: _num(v) for c, v in (header.get("cash_received") or {}).items()}
    remaining = {c: _num(v) for c, v in (header.get("cash_remaining") or {}).items()}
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
            out.append({"code": "cash_received", "level": "warning",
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
        out.append({"code": "cash_remaining", "level": "warning",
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
                    "message": f"{line.note}: {_fmt(line.liters)} л x {_fmt(price)} = "
                               f"{_fmt(expected.quantize(Decimal('0.01')))}, "
                               f"а сумма {_fmt(line.amount)}",
                })  # fmt: skip
        if line.flags:
            out.append({"code": "flagged", "level": "info", "path": line.source_path,
                        "message": f"{line.note}: {'; '.join(line.flags)}"})  # fmt: skip
        if line.driver_edited:
            was = _num((line.read_value or {}).get("amount"))
            was_text = _fmt(was) if was is not None else "-"
            out.append({
                "code": "edited", "level": "info", "path": line.source_path,
                "message": f"Исправлено водителем ({line.note}): было {was_text}, "
                           f"стало {_fmt(line.amount)}",
            })  # fmt: skip
    seen = {(x.spent_on, x.amount, x.currency_id) for x in sheet_lines}
    for line in lines:
        key = (line.spent_on, line.amount, line.currency_id)
        if line.source == ReportLine.MANUAL and key in seen:
            out.append({
                "code": "duplicate", "level": "warning",
                "message": f"Похоже на строку листа: {line.spent_on:%d.%m} {_fmt(line.amount)} "
                           f"{line.currency.code}{f' ({line.note})' if line.note else ''}",
            })  # fmt: skip
    return out


def run(report: TripReport) -> list[dict]:
    header = report.sheet_header or {}
    lines = list(report.lines.select_related("currency", "source_doc"))
    return [*_odometer(report, header), *_cash(report, header, lines), *_lines(lines)]
