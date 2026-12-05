# ruff: noqa: E501
"""Конвертер шаблонов TransPRO в наши HTML-шаблоны (одноразовый, запускается вручную).

    python convert_transpro.py <каталог с *.json из TransPRO> <каталог результата>

Ключи значений TransPRO переводятся в ключи каталога Logistix (apps/documents/catalog.py).
Значения, которых у нас нет (подписант, город договора, БИК, КБе, упаковка и т.п.), заменяются
пустыми линиями для заполнения вручную либо убираются вместе со своей строкой/колонкой.
"""

import json
import re
import sys
from pathlib import Path

KIND = {
    "CONTRACT": "contract", "CLIENT_ORDER": "order_request", "CARRIER_ORDER": "carrier_order",
    "ACT": "act", "INVOICE": "invoice_print", "CMR": "cmr", "LETTER": "letter",
}  # fmt: skip

MAP = {
    "company.fullName": "company.name", "company.taxId": "company.bin",
    "company.legalAddress": "company.address", "company.accountNumber": "company.iban",
    "company.bankName": "company.bank", "client.taxId": "client.bin_iin",
    "client.legalAddress": "client.address", "client.contactPhone": "client.contact.phone",
    "carrier.taxId": "carrier.bin_iin", "order.clientNumber": "order.client_ref",
    "order.contractNumber": "order.contract_number", "order.rateWords": "order.rate_words",
    "trip.vehicle": "trip.vehicle_plate", "trip.driver": "trip.driver_name",
    "invoice.dueDate": "invoice.due_date", "invoice.total": "invoice.gross",
    "invoice.vatAmount": "invoice.vat", "invoice.totalWords": "invoice.gross_words",
}  # fmt: skip
# значения без аналога: подпись/должность подписанта и т.п. - пустое место для заполнения
BLANK = {
    "company.signerName": "______________", "company.signerPosition": "",
    "company.legalCity": "________", "order.contractDate": "________",
    "company.phone": "", "company.email": "", "company.kbe": "__", "company.bankBic": "",
    "company.paymentPurposeCode": "___", "trip.trailer": "", "order.transportCondition": "",
    "order.loadingContact": "", "order.unloadingContact": "",
}  # fmt: skip

STOPS_TABLE = (
    '<p><b>Маршрут</b></p>\n<table style="width:100%">\n'
    "  <tr><th>№</th><th>Точка</th><th>Город</th><th>Адрес</th><th>Дата</th></tr>\n"
    '  <tr data-repeat="{src}.stops"><td>{{{{@n}}}}</td><td>{{{{kind_name}}}}</td>'
    "<td>{{{{city}}}}</td><td>{{{{address}}}}</td><td>{{{{date}}}}</td></tr>\n</table>"
)  # fmt: skip
GOODS_TABLE = (
    '<table style="width:100%">\n'
    "  <tr><th>№</th><th>Наименование</th><th>Паллет</th><th>Вес, кг</th><th>Объём, м³</th></tr>\n"
    '  <tr data-repeat="{src}.consignments"><td>{{{{@n}}}}</td><td>{{{{name}}}}</td>'
    "<td>{{{{pallets}}}}</td><td>{{{{weight_kg}}}}</td><td>{{{{volume_m3}}}}</td></tr>\n</table>"
)  # fmt: skip
ITEMS_TABLE = (
    '<table style="width:100%">\n'
    "  <tr><th>№</th><th>Наименование</th><th>Сумма без НДС</th></tr>\n"
    '  <tr data-repeat="invoice.items"><td>{{@n}}</td><td>{{title}}</td><td>{{amount_net}}</td></tr>\n'
    "</table>"
)  # fmt: skip

DROP_ROWS = (  # строки таблиц «ключ — значение», у которых нет данных в Logistix
    "Условия перевозки", "Адрес пункта погрузки", "Дата погрузки", "Адрес пункта выгрузки",
    "Дата выгрузки", "Маршрут перевозки", "Наименование груза", "Общий вес",
    "Место разгрузки", "Место и дата погрузки", "Получатель", "Приложенные документы",
)  # fmt: skip


def _row_cells(row: str) -> str:
    return re.sub(r"<[^>]+>", " ", row)


def convert(kind: str, body: str) -> str:
    src = "trip" if kind in ("carrier_order", "cmr") else "order"

    # 1. строки «ключ — значение» без аналога
    def drop(m):
        row = m.group(0)
        head = _row_cells(row).strip()
        return "" if any(head.startswith(x) or f"{x}" in head[:60] for x in DROP_ROWS) else row

    body = re.sub(r"[ \t]*<tr>.*?</tr>[ \t]*\n?", drop, body, flags=re.S)
    # 2. таблицы повторов
    if "data-repeat" in body:
        pat = re.compile(r"<p><b>Грузовые места</b></p>\s*<table.*?</table>", re.S)
        body = pat.sub(
            lambda m: (
                "<p><b>Грузовые места</b></p>\n\n"
                + GOODS_TABLE.format(src=src)
                + "\n\n"
                + STOPS_TABLE.format(src=src)
            ),
            body,
            count=1,
        )
    if "{{#invoice.lines}}" in body:
        body = re.sub(
            r"<table>\s*<tr><th>№</th><th>Наименование</th><th>Кол-во.*?</table>",
            ITEMS_TABLE,
            body,
            flags=re.S,
        )
        body = re.sub(r"<p>Всего наименований.*?</p>\s*", "", body, flags=re.S)
    if kind == "act":
        body = re.sub(
            r"<table>\s*<tr><th>№</th><th>Наименование работ.*?</table>",
            ITEMS_TABLE,
            body,
            flags=re.S,
        )
        body = body.replace(
            "Итого: <b>—</b><br>В том числе НДС: —",
            "Итого: <b>{{invoice.gross}} {{invoice.currency}}</b><br>В том числе НДС: {{invoice.vat}} {{invoice.currency}}",
        )
        body = body.replace(
            "<b>Всего оказано услуг на сумму:</b> —",
            "<b>Всего оказано услуг на сумму:</b> {{invoice.gross_words}}",
        )
    # 2a. подписи к значениям без аналога убираем вместе со значением
    body = re.sub(r",?\s*БИК\s*\{\{company\.bankBic\}\}", "", body)
    body = re.sub(r",?\s*тел\.:\s*\{\{company\.phone\}\}", "", body)
    body = re.sub(r"<td>БИК<br>\{\{company\.bankBic\}\}</td>\s*", "", body)
    body = re.sub(
        r"\s*<span style=\"font-size:9pt\">\{\{company\.signerPosition\}\}</span>", "", body
    )
    body = re.sub(
        r"[ \t]*<tr><td[^>]*>[^<]*</td><td>[^\n]*\{\{order\.(?:cargo|weight)\}\}[^\n]*</tr>[ \t]*\n?",
        "",
        body,
    )

    # 3. подстановки
    def sub(m):
        key = m.group(1).strip()
        if key in MAP:
            return "{{" + MAP[key] + "}}"
        if key in BLANK:
            return BLANK[key]
        return m.group(0)

    body = re.sub(r"\{\{\s*([^#/}][^}]*?)\s*\}\}", sub, body)
    body = body.replace(
        "{{invoice.gross}} {{invoice.currency}}", "{{invoice.gross}} {{invoice.currency}}"
    )
    body = re.sub(r"(?:, )?БИК\s*(?=[<,\s]|$)", "", body) if False else body
    body = re.sub(r"( / )(\s*)/", r"\1\2/", body)
    if kind == "carrier_order":  # у заявки перевозчику стороны: мы и перевозчик
        for a, b in (
            ("client.bin_iin", "carrier.bin_iin"),
            ("client.contact.phone", "carrier.contact.phone"),
            ("client.address", "carrier.address"),
            ("client.name", "carrier.name"),
            ("order.rate_words", "trip.carrier_price_words"),
            ("order.rate", "trip.carrier_price"),
            ("order.currency", "trip.currency"),
        ):
            body = body.replace(a, b)
        body = body.replace(
            '<td style="width:40%">Заказчик</td>', '<td style="width:40%">Перевозчик</td>'
        )
        body = body.replace("Адрес и телефон Заказчика", "Адрес и телефон Перевозчика")
        body = re.sub(r"[ \t]*<tr><td>Номер заказа у Заказчика</td>.*?</tr>\n?", "", body)
        body = body.replace(
            "к договору № {{order.contract_number}} от ________ г.",
            "к договору № ________ от ________ г.",
        )
        body = body.replace(
            '<td style="border:none">Заказчик<br>', '<td style="border:none">Перевозчик<br>'
        )
    if kind == "letter":
        body = body.replace(
            "<b>{{client.name}}</b><br>{{client.address}}", "<b>{{letter.recipient}}</b>"
        )
        body = body.replace("<b>О ...</b>", "<b>{{letter.subject}}</b>").replace(
            "<p>Текст письма.</p>", "<p>{{letter.body}}</p>"
        )
    if kind == "cmr":
        body = body.replace("{{order.number}}", "{{trip.number}}").replace("к заказу", "к рейсу")
    return body.strip() + "\n"


def main(src_dir: str, out_dir: str) -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    for tp_kind, kind in KIND.items():
        raw = json.loads((Path(src_dir) / f"{tp_kind}.json").read_text())
        j = raw.get("item", raw)
        meta = {
            "kind": kind, "name": j["name"], "page": {
                "size": j["pageSize"], "landscape": j["landscape"],
                "margin_top_mm": j["marginTopMm"], "margin_right_mm": j["marginRightMm"],
                "margin_bottom_mm": j["marginBottomMm"], "margin_left_mm": j["marginLeftMm"]},
            "header_html": convert(kind, j["headerHtml"]) if j["headerHtml"] else "",
            "footer_html": j["footerHtml"] or "", "css": j["styles"] or "",
            "body_html": convert(kind, j["bodyHtml"]),
        }  # fmt: skip
        (out / f"{kind}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))
        print(kind, "OK")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
