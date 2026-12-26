"""Чеклист «Что должно быть в документе» по видам.

Пункт выполнен, если в тексте шаблона (тело и колонтитулы) встречается любое значение из
его набора: метка ``{{путь}}`` или список в ``data-repeat`` (внутри повтора по ``a.list``
метка ``{{x}}`` засчитывается как ``a.list[].x``). Пункты без меток (подписи) проверяются по
тексту. ``insert`` - что вставить кнопкой «дописать» (None - вставить нечего, только текстом).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .htmlrender import used_keys
from .htmltree import parse


@dataclass(frozen=True)
class Item:
    key: str
    title: str
    hint: str
    any_of: tuple[str, ...] = ()
    insert: str | None = None
    text_any: tuple[str, ...] = ()  # регулярные выражения по тексту (без разметки)


_SIGN = Item(
    "signatures",
    "Подписи сторон",
    "Строки для подписей и печатей в конце документа",
    text_any=(r"_{4,}", r"подпис", r"қолы", r"М\.\s?П\.", r"М\.\s?О\."),
)


def _number(key="doc.number"):
    return Item("number", "Номер и дата", "Номер документа и дата составления",
                (key, "doc.date", "doc.date_long"), "{{" + key + "}}")  # fmt: skip


CHECKLISTS: dict[str, tuple[Item, ...]] = {
    "contract": (
        _number(),
        Item("company", "Экспедитор", "Наша компания - сторона договора",
             ("company.name",), "{{company.name}}"),
        Item("client", "Клиент", "Вторая сторона договора", ("client.name",), "{{client.name}}"),
        Item("client_requisites", "Реквизиты клиента", "БИН/ИИН, адрес и банковский счёт клиента",
             ("client.bin_iin", "client.iban", "client.address"), "{{client.bin_iin}}"),
        Item("company_requisites", "Наши реквизиты", "БИН, адрес и банковский счёт компании",
             ("company.bin", "company.iban", "company.address"), "{{company.bin}}"),
        _SIGN,
    ),
    "order_request": (
        Item("number", "Номер и дата заявки", "Номер заказа и дата",
             ("order.number", "order.date", "doc.number"), "{{order.number}}"),
        Item("client", "Заказчик", "Клиент, который оформляет заявку",
             ("client.name",), "{{client.name}}"),
        Item("company", "Исполнитель", "Наша компания", ("company.name",), "{{company.name}}"),
        Item("cargo", "Грузы", "Таблица грузов заказа: наименование, вес, объём",
             ("order.consignments", "order.consignments[].name"), None),
        Item("route", "Маршрут", "Места и даты погрузки и выгрузки",
             ("order.stops", "order.consignments[].load.city", "order.consignments[].unload.city",
              "order.consignments[].stops"), None),
        Item("rate", "Ставка", "Стоимость перевозки и валюта",
             ("order.rate", "order.rate_words"), "{{order.rate}}"),
        _SIGN,
    ),
    "carrier_order": (
        _number(),
        Item("carrier", "Перевозчик", "Кто везёт: название и реквизиты перевозчика",
             ("carrier.name",), "{{carrier.name}}"),
        Item("vehicle", "Машина и водитель", "Госномер транспорта и ФИО водителя",
             ("trip.vehicle_plate", "trip.driver_name"), "{{trip.vehicle_plate}}"),
        Item("route", "Маршрут", "Погрузка и доставка: город, адрес, дата",
             ("trip.loading.city", "trip.delivery.city", "trip.stops",
              "trip.loading.address", "trip.delivery.address"), "{{trip.loading.city}}"),
        Item("cargo", "Груз", "Наименование, вес и объём груза",
             ("trip.consignments", "trip.consignments[].name"), None),
        Item("price", "Стоимость перевозки", "Сумма к оплате перевозчику",
             ("trip.carrier_price", "trip.carrier_price_words", "trip.price"),
             "{{trip.carrier_price}}"),
        _SIGN,
    ),
    "act": (
        _number(),
        Item("company", "Исполнитель", "Наша компания", ("company.name",), "{{company.name}}"),
        Item("client", "Заказчик", "Клиент, принявший услуги", ("client.name",), "{{client.name}}"),
        Item("services", "Услуги", "Перечень оказанных услуг (позиции счёта)",
             ("invoice.items", "invoice.items[].title"), None),
        Item("total", "Сумма", "Итог с НДС", ("invoice.gross", "invoice.net"), "{{invoice.gross}}"),
        Item("words", "Сумма прописью", "Итог словами",
             ("invoice.gross_words",), "{{invoice.gross_words}}"),
        _SIGN,
    ),
    "invoice_print": (
        Item("number", "Номер и дата счёта", "Номер и дата счёта",
             ("invoice.number", "invoice.date"), "{{invoice.number}}"),
        Item("supplier", "Поставщик и банк", "Наша компания и счёт для оплаты",
             ("company.iban", "company.bank"), "{{company.iban}}"),
        Item("buyer", "Покупатель", "Клиент", ("client.name",), "{{client.name}}"),
        Item("items", "Позиции", "Таблица позиций счёта",
             ("invoice.items", "invoice.items[].title"), None),
        Item("total", "Итого и НДС", "Сумма, НДС и итог к оплате",
             ("invoice.gross", "invoice.vat"), "{{invoice.gross}}"),
        Item("words", "Сумма прописью", "Итог словами",
             ("invoice.gross_words",), "{{invoice.gross_words}}"),
    ),
    "cmr": (
        Item("sender", "Отправитель", "Графа 1: кто и откуда отгружает",
             ("trip.sender.name", "company.name", "trip.loading.city", "trip.loading.address"),
             "{{trip.sender.name}}"),
        Item("consignee", "Получатель", "Графы 2-3: кто получает и где выгрузка",
             ("trip.consignee.name", "trip.delivery.city", "trip.delivery.address", "trip.stops"),
             "{{trip.consignee.name}}"),
        Item("cargo", "Груз", "Графы 6-12: наименование, места, вес",
             ("trip.consignments", "trip.consignments[].name"), None),
        Item("carrier", "Перевозчик и машина", "Графы 16-17: кто везёт и на чём",
             ("carrier.name", "trip.vehicle_plate"), "{{carrier.name}}"),
    ),
    "reconcile_act": (
        _number(),
        Item("company", "Наша компания", "Сторона акта: название компании",
             ("company.name",), "{{company.name}}"),
        Item("counterparty", "Контрагент", "Клиент или перевозчик, с которым сверка",
             ("counterparty.name",), "{{counterparty.name}}"),
        Item("period", "Период и валюта", "Даты начала и конца сверки, валюта",
             ("reconcile.date_from", "reconcile.date_to", "reconcile.currency"),
             "{{reconcile.date_from}}"),
        Item("rows", "Движения", "Таблица счетов и оплат за период",
             ("reconcile.rows", "reconcile.rows[].document"), None),
        Item("opening", "Сальдо на начало", "Остаток на начало периода",
             ("reconcile.opening",), "{{reconcile.opening}}"),
        Item("closing", "Сальдо на конец", "Остаток на конец периода и чья задолженность",
             ("reconcile.closing", "reconcile.closing_note"), "{{reconcile.closing}}"),
        _SIGN,
    ),
    "letter": (
        Item("company", "Бланк компании", "Название компании на бланке",
             ("company.name",), "{{company.name}}"),
        Item("number", "Исходящий номер", "Номер и дата письма",
             ("doc.number", "doc.date"), "{{doc.number}}"),
        Item("recipient", "Адресат", "Кому письмо",
             ("letter.recipient",), "{{letter.recipient}}"),
        Item("subject", "Тема", "Тема письма", ("letter.subject",), "{{letter.subject}}"),
        Item("body", "Текст письма", "Основной текст", ("letter.body",), "{{letter.body}}"),
    ),
}  # fmt: skip


def _plain_text(html: str) -> str:
    parts: list[str] = []

    def visit(node):
        for child in node.children:
            if isinstance(child, str):
                parts.append(child)
            else:
                visit(child)

    visit(parse(html or ""))
    return " ".join(parts)


def evaluate(kind: str, body_html: str, header_html: str = "", footer_html: str = "") -> dict:
    """{items:[{key,title,hint,ok,insert}], ok_count, total} для вида и текста шаблона."""
    if kind not in CHECKLISTS:
        raise ValueError(f"Неизвестный вид документа: {kind}")
    html = "\n".join(x or "" for x in (body_html, header_html, footer_html))
    keys = used_keys(html)
    text = None
    items = []
    for item in CHECKLISTS[kind]:
        ok = any(k in keys for k in item.any_of)
        if not ok and item.text_any:
            text = _plain_text(html) if text is None else text
            ok = any(re.search(p, text, re.I) for p in item.text_any)
        items.append(
            {"key": item.key, "title": item.title, "hint": item.hint, "ok": ok,
             "insert": item.insert}
        )  # fmt: skip
    ok_count = sum(1 for i in items if i["ok"])
    return {"items": items, "ok_count": ok_count, "total": len(items)}
