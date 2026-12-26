"""Автосверки отчёта по рейсу: что офису стоит проверить глазами.

Чистая функция над данными отчёта; нет данных для сверки - сверка молчит. Элемент:
{"code", "level": "warning"|"info", "message", "path"?}."""

import re
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from django.utils import timezone

from apps.core.handbooks.models import HandbookValue
from apps.ocr.currency import PRICE, by_price

from . import cash, trip_data
from .models import ReportLine, ReportMove, TripReport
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
    from apps.drivers.mobile import odometer_required
    from apps.fleet.models import MileageReading

    sheet_km = _num(header.get("end_odometer_km"))
    end = (
        MileageReading.objects.filter(trip=report.trip, source=MileageReading.TRIP_END)
        .order_by("-recorded_at", "-id")
        .first()
    )
    if sheet_km is None and end is None and header and odometer_required(report.trip):
        return [{
            "code": "no_odometer", "level": "warning", "key": "no_odometer",
            "title": "Нет пробега на конец рейса",
            "message": "Пробег не прочитан с листа и не введён при завершении рейса.",
            "options": [{"label": "Принять без пробега", "resolve": True}],
            "edit": {"target": "header", "key": "end_odometer_km"},
        }]  # fmt: skip
    if sheet_km is None:
        return []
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
    office = set(report.cash_entries.filter(line__isnull=False).values_list("line_id", flat=True))
    first: list[ReportLine] = []
    for line in [*sheet_lines, *(x for x in lines if x.source == ReportLine.MANUAL)]:
        if line.pk in office:
            continue
        twin = next(
            (x for x in first if x.source_doc_id != line.source_doc_id and _same(x, line)), None
        )
        if twin is None:
            if line.source == ReportLine.SHEET:
                first.append(line)
        else:
            first.remove(twin)  # одна строка листа повторяет только одну запись
            out.append({
                "code": "duplicate", "level": "warning", "key": f"duplicate:{line.pk}",
                "line": line.pk, "title": "Похоже на повтор строки",
                "options": [
                    {"label": "Это не повтор", "resolve": True},
                    {"label": "Убрать строку", "resolve": True, "delete_line": line.pk},
                ],
                "message": f"Похоже на повтор строки листа: {line.spent_on:%d.%m} "
                           f"{_fmt(line.amount)} {line.currency.code}"
                           f"{f' ({line.note})' if line.note else ''}",
            })  # fmt: skip
    return out


def _stems(text: str) -> set[str]:
    return {w[:4] for w in re.findall(r"[а-яёa-z]{4,}", text.lower())}


def _same(a: ReportLine, b: ReportLine) -> bool:
    """Одна и та же трата, записанная дважды. Одинаковые сумма и день ещё не повтор: стоянка 500 и
    душ 500. Строка листа без даты сравнивается без неё."""
    undated = any((x.read_value or {}).get("undated") for x in (a, b))
    if a.currency_id != b.currency_id or (a.spent_on != b.spent_on and not undated):
        return False
    if a.kind != b.kind or a.amount != b.amount:
        return False
    if a.kind == ReportLine.FUEL:
        return a.liters == b.liters or (bool(a.amount) and None in (a.liters, b.liters))
    left, right = _stems(a.note), _stems(b.note)
    if left and right:
        return bool(left & right)
    return not undated or a.category_id == b.category_id


def _dates(report: TripReport, lines: list[ReportLine]) -> list[dict]:
    """Расходы вне дат рейса: опечатка в дате или расход другого рейса."""
    start, end = trip_data.period(report)
    out = []
    for line in lines:
        day = line.spent_on
        if line.source == ReportLine.PERDIEM:
            continue
        late = end is not None and day > end + timedelta(days=1)
        if late or (start is not None and day < start - timedelta(days=1)):
            when = f"рейс закончился {end:%d.%m}" if late else f"рейс начался {start:%d.%m}"
            out.append({
                "code": "outside", "level": "info", "path": line.source_path,
                "message": f"{line.note or 'Расход'} {cash.money(line.amount)} "
                           f"{line.currency.code}: {day:%d.%m.%Y}, а {when}",
            })  # fmt: skip
    return out


def _days(report: TripReport, lines: list[ReportLine]) -> list[dict]:
    """Дни по странам против длины рейса и командировочные листа против нормы компании."""
    if not any(cash.number(c.get("amount") or 0) for c in trip_data.countries()):
        return []
    days, out = trip_data.days_of(report), []
    start, end = trip_data.period(report)
    total, length = sum(days.values()), (end - start).days + 1 if start and end else None
    if not days:
        # отчёт без данных рейса (старый способ) суточных не касается
        if (report.trip_data or {}).get("remaining") is not None:
            out.append({
                "code": "no_days", "level": "warning", "key": "no_days",
                "title": "Нет дней по странам",
                "message": "Водитель не указал дни в странах: командировочные не посчитаны.",
                "options": [{"label": "Принять без командировочных", "resolve": True}],
            })  # fmt: skip
    elif length and abs(total - length) > 1:
        out.append({
            "code": "days", "level": "warning", "key": "days",
            "title": "Дни не сходятся",
            "message": f"По странам {total} дн., а рейс шёл {length} дн. "
                       f"({start:%d.%m} - {end:%d.%m}). Командировочные считаются по дням в странах.",
            "options": [{"label": f"Верно {total}", "resolve": True}],
        })  # fmt: skip
    by_currency: dict[str, list[dict]] = {}
    for n in trip_data.norms(report):
        by_currency.setdefault(n["currency"], []).append(n)
    for code, rows in by_currency.items():  # у двух стран может быть одна валюта: норма общая
        n = {
            "currency": code, "amount": sum((x["amount"] for x in rows), Decimal(0)),
            "code": rows[0]["code"] if len(rows) == 1 else code,
            "text": " + ".join(f"{x['name']} {x['days']} дн. x {cash.money(x['rate'])}" for x in rows),
        }  # fmt: skip
        mine = [
            x for x in lines
            if x.source != ReportLine.PERDIEM and trip_data.is_per_diem(x)
            and x.currency.code == n["currency"]
        ]
        paid = sum((x.amount for x in mine), Decimal(0))
        if not mine or abs(paid - n["amount"]) <= cash.tolerance(n["currency"]):
            continue
        due = _fmt(n["amount"])
        item = {
            "code": "per_diem", "level": "warning", "key": f"per_diem:{n['code']}",
            "title": f"Командировочные {n['currency']} не по норме",
            "message": f"{n['text']} = "
                       f"{cash.money(n['amount'])}, в отчёте {cash.money(paid)} {n['currency']}",
            "options": [{"label": f"{cash.money(paid)} · как в отчёте", "resolve": True}],
        }  # fmt: skip
        if len(mine) == 1:
            item["options"].insert(0, {
                "label": f"{cash.money(n['amount'])} · по норме", "resolve": True,
                "set": {"target": "line", "line": mine[0].pk, "field": "amount", "value": due},
            })  # fmt: skip
        out.append(item)
    return out


def _pages(report: TripReport) -> list[dict]:
    """Приложена только главная страница листа: расходы со второй не посчитаны."""
    pages = {
        str(((d.sheet or {}).get("raw") or {}).get("page_type") or "")
        for d in active_documents(report) if (d.sheet or {}).get("raw")
    }  # fmt: skip
    if pages != {"main"} or report.lines.filter(source=ReportLine.MANUAL).exists():
        return []
    return [{
        "code": "one_page", "level": "info",
        "message": "Приложена только первая страница листа: расходов со второй в отчёте нет",
    }]  # fmt: skip


def _transfer_twins(report: TripReport) -> list[dict]:
    """Один перевод записан дважды: с двух снимков листа или с листа и руками."""
    out, first = [], []
    rows = report.moves.filter(kind=ReportMove.TRANSFER).select_related("currency").order_by("id")
    for m in sorted(rows, key=lambda x: x.source != ReportMove.SHEET):
        twin = next(
            (x for x in first if x.source_doc_id != m.source_doc_id
             and (x.currency_id, x.amount) == (m.currency_id, m.amount)
             # на листе у перевода даты может не быть: тогда стоит дата документа
             and (x.on == m.on or ReportMove.SHEET in (x.source, m.source))),
            None,
        )  # fmt: skip
        if twin is None:
            if m.source == ReportMove.SHEET:
                first.append(m)
            continue
        first.remove(twin)
        out.append({
            "code": "duplicate", "level": "warning", "key": f"twin:{m.pk}",
            "title": "Похоже на повтор перевода",
            "options": [
                {"label": "Это не повтор", "resolve": True},
                {"label": "Убрать перевод", "resolve": True, "delete_move": m.pk},
            ],
            "message": f"Перевод {cash.money(m.amount)} {m.currency.code} записан дважды"
                       f"{f' ({m.note})' if m.note else ''}",
        })  # fmt: skip
    return out


def _moves(report: TripReport) -> list[dict]:
    """Перевод с листа, у которого не написана валюта."""
    codes = list(
        HandbookValue.objects.filter(handbook__code="currency", is_active=True)
        .order_by("order", "id").values_list("code", flat=True)
    )  # fmt: skip
    return [
        {
            "code": "move_currency", "level": "warning", "key": f"move:{m.pk}",
            "title": "Перевод: в какой валюте?",
            "message": f"{m.note or 'Перевод на карту'}: {cash.money(m.amount)}, "
                       "валюта на листе не указана",
            "options": [
                {"label": f"{cash.money(m.amount)} {code}", "resolve": True,
                 "set": {"target": "move", "move": m.pk, "value": code}}
                for code in codes
            ],
        }
        for m in report.moves.filter(unsure=True)
    ]  # fmt: skip


def _previous(report: TripReport) -> list[dict]:
    """Прошлый рейс водителя ещё не принят, а деньги с него остались: в этот они не попали."""
    trip = report.trip
    earlier = (
        TripReport.objects.filter(
            driver_id=report.driver_id, trip__completed_at__lt=trip.completed_at or timezone.now(),
            status__in=[TripReport.SUBMITTED, TripReport.REJECTED],
        )
        .exclude(pk=report.pk).select_related("trip").order_by("-trip__completed_at").first()
        if report.driver_id else None
    )  # fmt: skip
    if earlier is None:
        return []
    left = [
        f"{cash.money(row.remaining)} {code}" for code, row in cash.balances(earlier).items()
        if row.remaining and row.remaining > 0
    ]  # fmt: skip
    if not left:
        return []
    return [{
        "code": "previous", "level": "warning", "key": f"previous:{earlier.pk}",
        "title": f"Сначала примите отчёт {earlier.trip.number}",
        "message": f"С рейса {earlier.trip.number} у водителя осталось {', '.join(left)}. "
                   "После приёмки остаток сам перейдёт сюда.",
        "options": [{"label": "Принять без остатка", "resolve": True}],
    }]  # fmt: skip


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
        *_previous(report), *_odometer(report, header), *cash.checks(report, lines),
        *_moves(report), *_transfer_twins(report), *_days(report, lines), *_lines(report, lines),
        *_sheet_lines(report, lines), *_dates(report, lines), *_pages(report),
    ]  # fmt: skip
