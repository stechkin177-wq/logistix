"""Перенос проверенного отчётного листа в расходы рейса: предложение строк и создание расходов.

Автоматически ничего не создаётся: офис видит таблицу строк, правит категории и суммы и
подтверждает. Правки из «Сверки с фото» (review.edits) учитываются. Уже перенесённые строки
запоминаются в review.transferred и повторно не создаются."""

import re
from datetime import date
from decimal import Decimal, InvalidOperation

from django.utils import timezone

from apps.core.handbooks.models import HandbookValue

from . import currency as money

# ключевые слова названия расхода -> категория справочника expense_category
KEYWORDS = [
    (("платн", "дорог", "toll", "транспортник", "стоянк", "парк"), "ROAD"),
    (("шин", "резин"), "TIRES"),
    (("ремонт",), "REPAIR"),
    (("то ", "масл", "обслуж", "фильтр"), "MAINTENANCE"),
    (("командиров", "суточн", "водител"), "DRIVER"),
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
    text = str(value).replace(" ", "").replace(",", ".")
    parts = text.split("+")
    try:
        total = sum((Decimal(p) for p in parts), Decimal("0"))
    except InvalidOperation:
        return None
    return total if total > 0 else None


def parse_date(raw, fallback: date) -> date:
    """ДД.ММ[.ГГ[ГГ]] -> дата; при неудаче - fallback (дата документа)."""
    match = re.match(r"^\s*(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\s*$", str(raw or ""))
    if not match:
        return fallback
    day, month, year = int(match[1]), int(match[2]), match[3]
    year = (int(year) + 2000 if year and len(year) == 2 else int(year)) if year else fallback.year
    try:
        return date(year, month, day)
    except ValueError:
        return fallback


def _value(raw: dict, edits: dict, path: str, key: str):
    return edits.get(f"{path}.{key}", raw.get(key))


def _named_currency(item: dict, edits: dict, path: str, name: str):
    return money.detect(
        _value(item, edits, path, "currency"), item.get("country"), [name, item.get("note")]
    )


def proposed_lines(doc) -> list[dict]:
    """Строки для переноса: {key, title, category, amount, currency, currency_by, date}; amount -
    строкой, currency_by - откуда известна валюта (currency.detect): unknown - надо спросить."""
    sheet = (doc.sheet or {}).get("raw") or {}
    edits = (doc.review or {}).get("edits") or {}
    done = set((doc.review or {}).get("transferred") or [])
    fallback = (doc.created_at or timezone.now()).date()
    lines: list[dict] = []

    def add(path, title, category, amount, currency, when):
        code, by = currency
        value = amount_of(amount)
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
            found = money.detect(
                _value(item, edits, path, "currency"), item.get("country"), [item.get("note")],
                amount_of(amount), amount_of(liters), amount_of(_value(item, edits, path, "price")),
            )  # fmt: skip
            add(path, title, "FUEL", amount, found, _value(item, edits, path, "date"))
    for i, item in enumerate(sheet.get("main_expenses") or []):
        path = f"main_expenses[{i}]"
        name = str(_value(item, edits, path, "category") or "Расход")
        # валюта основных расходов - по колонке страны листа (Россия - рубли, Китай - юани, Европа - евро)
        code = money.of_country(_value(item, edits, path, "country"))
        found = (code, money.COUNTRY) if code else money.detect(texts=[name])
        add(
            path, name, category_for(name), _value(item, edits, path, "amount"),
            found, None,
        )  # fmt: skip
    for i, item in enumerate(sheet.get("car_costs") or []):
        path = f"car_costs[{i}]"
        name = str(_value(item, edits, path, "description") or "Затраты на авто")
        add(
            path, name, category_for(name, "MAINTENANCE"), _value(item, edits, path, "amount"),
            _named_currency(item, edits, path, name), _value(item, edits, path, "date"),
        )  # fmt: skip
    for i, item in enumerate(sheet.get("maintenance") or []):
        path = f"maintenance[{i}]"
        name = str(_value(item, edits, path, "description") or "Обслуживание и ремонт")
        add(
            path, name, category_for(name, "MAINTENANCE"), _value(item, edits, path, "cost"),
            _named_currency(item, edits, path, name), _value(item, edits, path, "date"),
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
