"""Автосверки отчёта по рейсу: что офису стоит проверить глазами.

Чистая функция над данными отчёта; нет данных для сверки - сверка молчит. Элемент:
{"code", "level": "warning"|"info", "message", "path"?}."""

from decimal import Decimal, InvalidOperation

from apps.core.handbooks.models import HandbookValue
from apps.ocr.currency import PRICE, by_price

from . import cash
from .models import ReportLine, TripReport
from .sheet import (
    CURRENCY_FLAG,
    active_documents,
    asks_currency,
    expected_lines,
    is_foreign,
    value_at,
)

ODOMETER_TOLERANCE_KM = 5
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


def _lines(report: TripReport, lines: list[ReportLine]) -> list[dict]:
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
        flags = [f for f in line.flags if f != CURRENCY_FLAG]  # про валюту - своё замечание
        if flags and not line.driver_confirmed:
            out.append({"code": "flagged", "level": "info", "path": line.source_path,
                        "key": f"flagged:{line.pk}", "line": line.pk, "actionable": True,
                        "title": f"Сомнительно прочитано: {line.note or 'строка'}",
                        "edit": {"target": "line", "line": line.pk, "field": "amount"},
                        "message": f"{line.note}: {'; '.join(flags)}"})  # fmt: skip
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
    office = set(report.cash_entries.filter(line__isnull=False).values_list("line_id", flat=True))
    for line in lines:
        key = (line.spent_on, line.amount, line.currency_id)
        if key not in first_doc or line.pk in office:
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


def currency_doubts(report: TripReport, lines: list[ReportLine], expected: dict) -> list[dict]:
    """Строки, где валюта под вопросом: {line, reason, options}; options[0] - вероятная валюта.
    sure - валюта известна (лист или цена литра), а не «просто не указана»."""
    known = list(
        HandbookValue.objects.filter(handbook__code="currency", is_active=True)
        .order_by("order", "id")
        .values_list("code", flat=True)
    )
    foreign = is_foreign(report, lines)
    used = {x.currency.code for x in lines}
    out = []

    def add(line, reason, codes, sure=True):
        options = [c for c in dict.fromkeys([*codes, line.currency.code]) if c in known]
        if not sure or len(options) > 1:
            out.append({"line": line, "reason": reason, "options": options, "sure": sure})

    for line in lines:
        code = line.currency.code
        item = expected.get((line.source_doc_id, line.source_path)) or {}
        untouched = code == (line.read_value or {}).get("currency")
        size = f"{cash.money(line.amount)} {code}"
        per_litre = (
            cash.money(line.amount / line.liters) if line.kind == ReportLine.FUEL and line.liters
            else ""
        )  # fmt: skip
        if item and untouched and item["currency"] != code:
            # валюту строки никто не менял, а лист даёт другую (отчёт сдан до исправления чтения)
            why = f"а на листе {item['currency']}"
            if item["currency_by"] == PRICE:
                why = f"но {per_litre} за литр похоже на {item['currency']}"
            add(line, f"записано {size}, {why}", [item["currency"]])
            continue
        fits = by_price(line.amount, line.liters) if line.kind == ReportLine.FUEL else []
        if fits and code not in fits:
            add(line, f"записано {size}, но {per_litre} за литр похоже на {', '.join(fits)}", fits)
        elif untouched and not line.driver_confirmed and asks_currency(
            line, item.get("currency_by"), foreign
        ):  # fmt: skip
            reason = f"{cash.money(line.amount)}, валюта не указана"
            if item.get("missing"):
                reason = (
                    f"{cash.money(line.amount)} {item['missing']}, такой валюты нет в справочнике. "
                    "Добавьте её в настройках или выберите другую"
                )
            rest = sorted(known, key=lambda c: (c not in used, known.index(c)))
            add(line, reason, [*fits, *rest], sure=False)
    return out


def _sheet_lines(report: TripReport, lines: list[ReportLine]) -> list[dict]:
    """Строки отчёта против листа: убранные водителем и с сомнительной валютой."""
    present = {(x.source_doc_id, x.source_path) for x in lines if x.source == ReportLine.SHEET}
    expected = {
        (doc.pk, item["key"]): item
        for doc in active_documents(report) for item in expected_lines(doc)
    }  # fmt: skip
    out = []
    for d in currency_doubts(report, lines, expected):
        line = d["line"]
        out.append({
            "code": "currency", "level": "warning", "path": line.source_path,
            "key": f"currency:{line.pk}", "line": line.pk,
            "title": "Проверьте валюту" if d["sure"] else "В какой валюте?",
            "options": [
                {"label": f"{cash.money(line.amount)} {code}", "resolve": True,
                 "set": {"target": "line", "line": line.pk, "field": "currency", "value": code}}
                for code in d["options"]
            ],
            "message": f"{line.note or line.category.name}: {d['reason']}",
        })  # fmt: skip
    for (doc, key), item in expected.items():
        if (doc, key) not in present:
            out.append({
                "code": "removed", "level": "warning", "path": key,
                "key": f"removed:{doc}:{key}", "title": "Водитель убрал строку листа",
                "message": f"Водитель убрал строку листа: {item['title']}, "
                           f"{_fmt(Decimal(item['amount']))} {item['currency']}",
            })  # fmt: skip
    return out


def run(report: TripReport) -> list[dict]:
    header = report.sheet_header or {}
    lines = list(report.lines.select_related("currency", "category", "source_doc"))
    return [
        *_odometer(report, header), *cash.checks(report, lines), *_lines(report, lines),
        *_sheet_lines(report, lines),
    ]  # fmt: skip
