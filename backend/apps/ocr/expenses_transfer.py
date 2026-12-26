"""Перенос проверенного отчётного листа в расходы рейса: предложение строк и создание расходов.

Автоматически ничего не создаётся: офис видит таблицу строк, правит категории и суммы и
подтверждает. Правки из «Сверки с фото» (review.edits) учитываются. Уже перенесённые строки
запоминаются в review.transferred и повторно не создаются."""

import re
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.utils import timezone

from apps.core.handbooks.models import HandbookValue

from . import currency as money

# ключевые слова названия расхода -> категория справочника expense_category
KEYWORDS = [
    (("платн", "дорог", "toll", "транспортн", "стоянк", "парк", "мост", "паром", "платон"), "ROAD"),
    (("шин", "резин"), "TIRES"),
    (("ремонт",), "REPAIR"),
    (("то ", "масл", "обслуж", "фильтр"), "MAINTENANCE"),
    (("командиров", "суточн", "водител", "душ", "стирк", "гостиниц", "хостел"), "DRIVER"),
    (("гаи", "штраф", "налог"), "TAX"),
]


def category_for(text: str, default: str = "OTHER") -> str:
    low = f"{text.lower()} "
    for words, code in KEYWORDS:
        if any(w in low for w in words):
            return code
    return default


def amount_of(value) -> Decimal | None:
    """Число или сумма вида «2000+200»; нечисловое - None."""
    if value is None or value == "":
        return None
    total = plain_number(value)
    return total if total is not None and total > 0 else None


_THOUSANDS = re.compile(r"\d{1,3}(?:[.,]\d{3})+")
_MIXED = re.compile(r"(\d{1,3}(?:\.\d{3})+),(\d{1,2})|(\d{1,3}(?:,\d{3})+)\.(\d{1,2})")
# обозначение валюты рядом с суммой: «70 000 тг», «5000р», «50$», «1500=»
_SIGNS = re.compile(r"тенге|тнг|тг|рублей|руб|р|kzt|rub|usd|eur|cny|byn|[₸₽$€¥=]", re.IGNORECASE)


def plain_number(value) -> Decimal | None:
    """Денежная клетка листа: «2000+200», «100.000» (точка между тысячами), прочерк - ноль."""
    if value is None or isinstance(value, bool):
        return None
    text = re.sub(r"\s", "", str(value))
    if text and not text.strip("-–—"):
        return Decimal(0)
    text = _SIGNS.sub("", text).rstrip(".")
    if not text:
        return None
    total = Decimal(0)
    for part in text.split("+"):
        if mixed := _MIXED.fullmatch(part):  # «1.500,50» и «1,500.50»
            whole, cents = mixed[1] or mixed[3], mixed[2] or mixed[4]
            part = f"{re.sub(r'[.,]', '', whole)}.{cents}"
        elif _THOUSANDS.fullmatch(part):
            part = re.sub(r"[.,]", "", part)
        try:
            total += Decimal(part.replace(",", "."))
        except InvalidOperation:
            return None
    return total if total.is_finite() else None


def liters_of(value) -> Decimal | None:
    """Литры и цена: «733.460» - это дробь, а не тысячи."""
    if value in (None, ""):
        return None
    try:
        total = sum(
            (Decimal(p) for p in str(value).replace(" ", "").replace(",", ".").split("+")),
            Decimal(0),
        )
    except InvalidOperation:
        return None
    return total if total.is_finite() and total > 0 else None


def day_of(doc) -> date:
    """Дата для строк листа без даты: конец рейса, а не день, когда лист сфотографировали."""
    made = timezone.localtime(doc.created_at or timezone.now()).date()
    trip = getattr(doc, "trip", None)
    done = trip.completed_at if trip is not None else None
    return min(made, timezone.localtime(done).date()) if done else made


def parse_date(raw, fallback: date) -> date:
    """ДД.ММ[.ГГ[ГГ]] -> дата; при неудаче - fallback (дата документа)."""
    match = re.match(r"^\s*(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\s*$", str(raw or ""))
    if not match:
        return fallback
    day, month, year = int(match[1]), int(match[2]), match[3]
    year = (int(year) + 2000 if year and len(year) == 2 else int(year)) if year else fallback.year
    try:
        found = date(year, month, day)
        # лист рейса через Новый год: «28.12» при рейсе, закрытом в январе, - прошлый год
        if not match[3] and found > fallback + timedelta(days=60):
            found = date(year - 1, month, day)
    except ValueError:
        return fallback
    return found


def _value(raw: dict, edits: dict, path: str, key: str):
    return edits.get(f"{path}.{key}", raw.get(key))


def _named_currency(item: dict, edits: dict, path: str, name: str):
    return money.detect(
        _value(item, edits, path, "currency"), item.get("country"), [name, item.get("note")]
    )


def proposed_lines(doc, *, cards=False) -> list[dict]:
    """Строки для переноса: {key, title, category, amount, currency, currency_by, date}; amount -
    строкой, currency_by - откуда известна валюта (currency.detect): unknown - надо спросить.
    cards=True - и заправки без суммы: их оплатила топливная карта компании (fuel_card)."""
    sheet = (doc.sheet or {}).get("raw") or {}
    edits = (doc.review or {}).get("edits") or {}
    done = set((doc.review or {}).get("transferred") or [])
    fallback = day_of(doc)
    lines: list[dict] = []

    def add(path, title, category, amount, currency, when, country=None, **extra):
        code, by = currency
        if by != money.WRITTEN and (sign := money.written(None, amount)):  # «50$» - валюта рядом с суммой
            code, by = sign, money.WRITTEN
        value = amount_of(amount)
        if extra.get("fuel_card"):
            value = Decimal(0)
        written = str(amount or "").strip()
        if value is None and cards and written and plain_number(amount) is None:
            # в листе что-то написано, но это не число: строку не теряем, сумму впишет человек
            value = Decimal(0)
            extra["guess"] = f"сумма не прочитана: «{written[:40]}»"
        if value is None or path in done:
            return
        lines.append(
            {
                "key": path,
                "title": title[:200],
                "category": category,
                "amount": f"{value:.2f}",
                "currency": code,
                "currency_by": by,
                "date": parse_date(when, fallback).isoformat(),
                "dated": bool(when),
                "country": str(country or "").strip().upper()[:2],
                **extra,
            }
        )

    for section, label in (
        ("fuel_tractor", "Заправка тягача"),
        ("fuel_reefer", "Заправка рефрижератора"),
    ):
        for i, item in enumerate(sheet.get(section) or []):
            path = f"{section}[{i}]"
            liters = _value(item, edits, path, "liters")
            title = f"{label}, {liters} л" if liters else label
            amount = _value(item, edits, path, "amount")
            price = liters_of(_value(item, edits, path, "price"))
            volume = liters_of(liters)
            extra = {"reefer": section == "fuel_reefer"}
            if cards and amount_of(amount) is None and volume:
                if price:  # цена написана - платили деньгами, итог просто не посчитан
                    amount = (volume * price).quantize(Decimal("0.01"))
                    extra["guess"] = "сумма посчитана по цене литра"
                else:
                    extra["fuel_card"] = True
            found = money.detect(
                _value(item, edits, path, "currency"), item.get("country"), [item.get("note")],
                amount_of(amount), volume, price,
            )  # fmt: skip
            if extra.get("fuel_card"):
                found = (money.DEFAULT, money.WRITTEN)
            add(
                path, title, "FUEL", amount, found, _value(item, edits, path, "date"),
                item.get("country"), **extra,
            )  # fmt: skip
    for i, item in enumerate(sheet.get("main_expenses") or []):
        path = f"main_expenses[{i}]"
        name = str(_value(item, edits, path, "category") or "Расход")
        # валюта основных расходов - по колонке страны листа (Россия - рубли, Китай - юани, Европа - евро)
        code = money.of_country(_value(item, edits, path, "country"))
        found = (code, money.COUNTRY) if code else money.detect(texts=[name])
        add(
            path, name, category_for(name), _value(item, edits, path, "amount"),
            found, None, item.get("country"),
        )  # fmt: skip
    for i, item in enumerate(sheet.get("car_costs") or []):
        path = f"car_costs[{i}]"
        name = str(_value(item, edits, path, "description") or "Затраты на авто")
        add(
            path, name, category_for(name, "MAINTENANCE"), _value(item, edits, path, "amount"),
            _named_currency(item, edits, path, name), _value(item, edits, path, "date"),
            item.get("country"),
        )  # fmt: skip
    for i, item in enumerate(sheet.get("maintenance") or []):
        path = f"maintenance[{i}]"
        name = str(_value(item, edits, path, "description") or "Обслуживание и ремонт")
        add(
            path, name, category_for(name, "MAINTENANCE"), _value(item, edits, path, "cost"),
            _named_currency(item, edits, path, name), _value(item, edits, path, "date"),
            item.get("country"),
        )  # fmt: skip
    for currency, items in (sheet.get("expenses") or {}).items():
        code = money.written(currency)
        found = (code, money.WRITTEN) if code else (money.DEFAULT, money.UNKNOWN)
        for i, item in enumerate(items or []):
            path = f"expenses.{currency}[{i}]"
            name = str(_value(item, edits, path, "description") or "Расход в рейсе")
            add(path, name, category_for(name), _value(item, edits, path, "amount"), found, None)
    return lines


def categories() -> list[dict]:
    return [
        {"code": v.code, "name": v.name}
        for v in HandbookValue.objects.filter(
            handbook__code="expense_category", is_active=True
        ).order_by("order", "id")
    ]
