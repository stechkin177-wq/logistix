"""Стартовые HTML-шаблоны документов: 7 видов × русский и казахский.

Содержательно повторяют прежние стартовые docx (starter.py): шапка с номером и датой,
стороны с реквизитами, таблицы с повтором строк (``data-repeat``), итоги, подписи.
Колонтитулы - название и реквизиты компании. Модуль без моделей и БД: его использует
и миграция данных.
"""

from __future__ import annotations

from .htmlrender import DEFAULT_PAGE

LANGUAGES = ("ru", "kk")

DISCLAIMER = {
    "ru": "ОБРАЗЕЦ - проверьте формулировки у юриста перед использованием",
    "kk": "ҮЛГІ - пайдаланар алдында мәтінді заңгермен тексеріңіз",
}

STARTER_NAMES: dict[str, dict[str, str]] = {
    "contract": {"ru": "Договор перевозки (экспедирования)",
                 "kk": "Тасымалдау (экспедициялау) шарты"},
    "order_request": {"ru": "Заявка клиента", "kk": "Клиенттің өтінімі"},
    "carrier_order": {"ru": "Договор-заявка перевозчику", "kk": "Тасымалдаушыға шарт-өтінім"},
    "act": {"ru": "Акт выполненных работ", "kk": "Орындалған жұмыстар актісі"},
    "invoice_print": {"ru": "Счёт на оплату", "kk": "Төлемшот"},
    "cmr": {"ru": "CMR (товарно-транспортная накладная)", "kk": "CMR (тауар-көлік жүкқұжаты)"},
    "letter": {"ru": "Письмо на бланке", "kk": "Бланкідегі хат"},
    "reconcile_act": {
        "ru": "Акт сверки взаиморасчётов",
        "kk": "Өзара есеп айырысуды салыстыру актісі",
    },
}  # fmt: skip

STARTER_CSS = """.disclaimer { font-size: 8pt; color: #999999; text-align: right; }
.doc-title { text-align: center; }
.requisites td { width: 50%; }
.signatures td { width: 50%; padding-top: 16pt; }
.totals td { text-align: right; }
"""


class _L:
    """Строки на двух языках: _L(ru, kk)[lang]."""

    def __init__(self, ru: str, kk: str):
        self.ru, self.kk = ru, kk

    def __getitem__(self, lang: str) -> str:
        return self.kk if lang == "kk" else self.ru


W = {
    "contact": _L("Контакт", "Байланыс"),
    "address": _L("Адрес", "Мекенжай"),
    "bank": _L("Банк", "Банк"),
    "bin": _L("БИН", "БСН"),
    "bin_iin": _L("БИН/ИИН", "БСН/ЖСН"),
    "sign": _L("подпись", "қолы"),
    "stamp": _L("М.П.", "М.О."),
    "forwarder": _L("Экспедитор", "Экспедитор"),
    "client": _L("Клиент", "Клиент"),
    "customer": _L("Заказчик", "Тапсырыс беруші"),
    "contractor": _L("Исполнитель", "Орындаушы"),
    "carrier": _L("Перевозчик", "Тасымалдаушы"),
    "supplier": _L("Поставщик", "Жеткізуші"),
    "buyer": _L("Покупатель", "Сатып алушы"),
    "sender": _L("Отправитель", "Жөнелтуші"),
    "consignee": _L("Получатель", "Алушы"),
    "cargo": _L("Груз", "Жүк"),
    "weight": _L("Вес, кг", "Салмағы, кг"),
    "volume": _L("Объём, м3", "Көлемі, м3"),
    "pallets": _L("Паллет", "Паллет"),
    "loading": _L("Погрузка", "Тиеу"),
    "unloading": _L("Выгрузка", "Түсіру"),
    "order": _L("Заказ", "Тапсырыс"),
    "title": _L("Наименование", "Атауы"),
    "net": _L("Сумма без НДС", "ҚҚС-сыз сомасы"),
    "total_net": _L("Итого без НДС", "ҚҚС-сыз барлығы"),
    "vat": _L("НДС", "ҚҚС"),
    "total": _L("Всего с НДС", "ҚҚС-пен барлығы"),
}


def _party(prefix: str, lang: str) -> str:
    return (
        f"{{{{{prefix}.name}}}}, {W['bin_iin'][lang]} {{{{{prefix}.bin_iin}}}}<br>"
        f"{W['address'][lang]}: {{{{{prefix}.address}}}}<br>"
        f"{W['bank'][lang]}: {{{{{prefix}.bank}}}}, IBAN: {{{{{prefix}.iban}}}}<br>"
        f"{W['contact'][lang]}: {{{{{prefix}.contact.name}}}}, {{{{{prefix}.contact.position}}}}, "
        f"{{{{{prefix}.contact.phone}}}}, {{{{{prefix}.contact.email}}}}"
    )


def _cargo_party(prefix: str, lang: str) -> str:
    return (
        f"{{{{{prefix}.name}}}}<br>{W['address'][lang]}: {{{{{prefix}.address}}}}<br>"
        f"{W['contact'][lang]}: {{{{{prefix}.contact}}}}"
    )


def _company(lang: str) -> str:
    return (
        f"{{{{company.name}}}}, {W['bin'][lang]} {{{{company.bin}}}}<br>"
        f"{W['address'][lang]}: {{{{company.address}}}}<br>"
        f"{W['bank'][lang]}: {{{{company.bank}}}}, IBAN: {{{{company.iban}}}}"
    )


def _requisites(left_title: str, left: str, right_title: str, right: str) -> str:
    return (
        '<table border="0" class="requisites">\n'
        f"<tr><td><b>{left_title}:</b><br>{left}</td>"
        f"<td><b>{right_title}:</b><br>{right}</td></tr>\n"
        "</table>\n"
    )


def _signatures(left: str, right: str, lang: str) -> str:
    line = f"____________ / ____________ / ({W['sign'][lang]})"
    return (
        '<table border="0" class="signatures">\n'
        f"<tr><td>{left}</td><td>{right}</td></tr>\n"
        f"<tr><td>{line}<br>{W['stamp'][lang]}</td><td>{line}<br>{W['stamp'][lang]}</td></tr>\n"
        "</table>\n"
    )


def _table(headers: list[str], repeat: str, cells: list[str]) -> str:
    head = "".join(f"<th>{h}</th>" for h in headers)
    row = "".join(f"<td>{c}</td>" for c in cells)
    return (
        "<table>\n"
        f"<thead><tr>{head}</tr></thead>\n"
        f'<tbody><tr data-repeat="{repeat}">{row}</tr></tbody>\n'
        "</table>\n"
    )


def _disclaimer(lang: str) -> str:
    return f'<p class="disclaimer">{DISCLAIMER[lang]}</p>\n'


def _contract(lang: str) -> str:
    t = _L
    return (
        _disclaimer(lang)
        + '<h1 class="doc-title">'
        + t("Договор перевозки (экспедирования) №", "Тасымалдау (экспедициялау) шарты №")[lang]
        + " {{doc.number}}</h1>\n"
        + '<p style="text-align: right">{{doc.date_long}}</p>\n'
        + "<p>"
        + t(
            "{{company.name}} (далее - Экспедитор) и {{client.name}} (далее - Клиент) "
            "заключили настоящий договор о нижеследующем.",
            "{{company.name}} (бұдан әрі - Экспедитор) және {{client.name}} (бұдан әрі - Клиент) "
            "төмендегілер туралы осы шартты жасасты.",
        )[lang]
        + "</p>\n"
        + "<h2>" + t("1. Предмет договора", "1. Шарттың мәні")[lang] + "</h2>\n"
        + "<p>"
        + t(
            "Экспедитор обязуется организовать перевозку грузов Клиента на основании заявок, "
            "а Клиент обязуется оплатить услуги.",
            "Экспедитор өтінімдер негізінде Клиенттің жүктерін тасымалдауды ұйымдастыруға, "
            "ал Клиент қызметтерге ақы төлеуге міндеттенеді.",
        )[lang]
        + "</p>\n"
        + "<h2>" + t("2. Стоимость и порядок расчётов", "2. Құны және есеп айырысу тәртібі")[lang]
        + "</h2>\n"
        + "<p>"
        + t(
            "Стоимость услуг определяется в заявках. Оплата - по выставленным счетам.",
            "Қызметтердің құны өтінімдерде айқындалады. Төлем - ұсынылған шоттар бойынша.",
        )[lang]
        + "</p>\n"
        + "<h2>" + t("3. Срок действия", "3. Қолданылу мерзімі")[lang] + "</h2>\n"
        + "<p>"
        + t(
            "Договор действует с даты подписания до полного исполнения обязательств.",
            "Шарт қол қойылған күннен бастап міндеттемелер толық орындалғанға дейін әрекет етеді.",
        )[lang]
        + "</p>\n"
        + "<h2>" + t("4. Реквизиты сторон", "4. Тараптардың деректемелері")[lang] + "</h2>\n"
        + _requisites(W["forwarder"][lang], _company(lang),
                      W["client"][lang], _party("client", lang))
        + _signatures(
            f"{W['forwarder'][lang]}: {{{{company.name}}}}",
            f"{W['client'][lang]}: {{{{client.name}}}}",
            lang,
        )
    )  # fmt: skip


def _order_request(lang: str) -> str:
    t = _L
    return (
        _disclaimer(lang)
        + '<h1 class="doc-title">'
        + t("Заявка клиента № {{order.number}} от {{order.date}}",
            "Клиенттің № {{order.number}} өтінімі, {{order.date}}")[lang]
        + "</h1>\n"
        + "<p>"
        + t("К договору № {{order.contract_number}}. Заказ клиента: {{order.client_ref}}",
            "№ {{order.contract_number}} шартқа. Клиенттің тапсырысы: {{order.client_ref}}")[lang]
        + "</p>\n"
        + _requisites(W["customer"][lang], _party("client", lang),
                      W["contractor"][lang], _company(lang))
        + "<h2>" + t("Грузы и маршрут", "Жүктер және бағыт")[lang] + "</h2>\n"
        + _table(
            ["№", W["cargo"][lang], W["weight"][lang], W["volume"][lang], W["pallets"][lang],
             W["loading"][lang], W["unloading"][lang]],
            "order.consignments",
            ["{{@n}}", "{{name}}", "{{weight_kg}}", "{{volume_m3}}", "{{pallets}}",
             "{{load.city}}, {{load.address}}, {{load.date}}",
             "{{unload.city}}, {{unload.address}}, {{unload.date}}"],
        )
        + "<p>"
        + t("Ставка: {{order.rate}} {{order.currency}} ({{order.rate_words}}). "
            "Отсрочка платежа: {{order.payment_delay_days}} дн.",
            "Мөлшерлеме: {{order.rate}} {{order.currency}} ({{order.rate_words}}). "
            "Төлемді кейінге қалдыру: {{order.payment_delay_days}} күн.")[lang]
        + "</p>\n"
        + "<p>" + t("Комментарий", "Түсініктеме")[lang] + ": {{order.comment}}</p>\n"
        + "<p>" + t("Менеджер", "Менеджер")[lang] + ": {{order.manager}}</p>\n"
        + _signatures(f"{W['customer'][lang]}: {{{{client.name}}}}",
                      f"{W['contractor'][lang]}: {{{{company.name}}}}", lang)
    )  # fmt: skip


def _carrier_order(lang: str) -> str:
    t = _L
    return (
        _disclaimer(lang)
        + '<h1 class="doc-title">'
        + t("Договор-заявка перевозчику №", "Тасымалдаушыға шарт-өтінім №")[lang]
        + " {{doc.number}}</h1>\n"
        + "<p>{{doc.date_long}}. " + t("Рейс №", "Рейс №")[lang] + " {{trip.number}}</p>\n"
        + _requisites(W["customer"][lang], _company(lang),
                      W["carrier"][lang], _party("carrier", lang))
        + "<h2>" + t("Условия перевозки", "Тасымалдау шарттары")[lang] + "</h2>\n"
        + "<p>"
        + t("Транспорт: {{trip.vehicle_plate}}, водитель: {{trip.driver_name}}.",
            "Көлік: {{trip.vehicle_plate}}, жүргізуші: {{trip.driver_name}}.")[lang]
        + "<br>"
        + t("Погрузка: {{trip.loading.city}}, {{trip.loading.address}}, {{trip.loading.date}}.",
            "Тиеу: {{trip.loading.city}}, {{trip.loading.address}}, {{trip.loading.date}}.")[lang]
        + "<br>"
        + t("Доставка: {{trip.delivery.city}}, {{trip.delivery.address}}, {{trip.delivery.date}}.",
            "Жеткізу: {{trip.delivery.city}}, {{trip.delivery.address}}, "
            "{{trip.delivery.date}}.")[lang]
        + "</p>\n"
        + _table(
            ["№", W["cargo"][lang], W["weight"][lang], W["volume"][lang], W["order"][lang],
             W["loading"][lang], W["unloading"][lang]],
            "trip.consignments",
            ["{{@n}}", "{{name}}", "{{weight_kg}}", "{{volume_m3}}", "{{order}}",
             "{{load.city}}, {{load.address}}", "{{unload.city}}, {{unload.address}}"],
        )
        + "<p>"
        + t("Стоимость перевозки: {{trip.carrier_price}} {{trip.currency}} "
            "({{trip.carrier_price_words}}).",
            "Тасымалдау құны: {{trip.carrier_price}} {{trip.currency}} "
            "({{trip.carrier_price_words}}).")[lang]
        + "</p>\n"
        + _signatures(f"{W['customer'][lang]}: {{{{company.name}}}}",
                      f"{W['carrier'][lang]}: {{{{carrier.name}}}}", lang)
    )  # fmt: skip


def _items_table(lang: str, detailed: bool = False) -> str:
    """Таблица позиций счёта; detailed - с количеством, единицей и ценой (счёт на оплату)."""
    if not detailed:
        return _table(
            ["№", W["title"][lang], f"{W['net'][lang]}, {{{{invoice.currency}}}}"],
            "invoice.items",
            ["{{n}}", "{{title}}", "{{amount_net}}"],
        )
    return _table(
        [
            "№",
            W["title"][lang],
            _L("Кол-во", "Саны")[lang],
            _L("Ед.", "Бірл.")[lang],
            _L("Цена", "Бағасы")[lang],
            f"{W['net'][lang]}, {{{{invoice.currency}}}}",
        ],
        "invoice.items",
        ["{{n}}", "{{title}}", "{{quantity}}", "{{unit}}", "{{price}}", "{{amount_net}}"],
    )


def _totals(lang: str, total_label: str) -> str:
    return (
        '<table border="0" class="totals">\n'
        f"<tr><td>{W['total_net'][lang]}: {{{{invoice.net}}}}</td></tr>\n"
        f"<tr><td>{W['vat'][lang]} ({{{{invoice.vat_rate}}}}%): {{{{invoice.vat}}}}</td></tr>\n"
        f"<tr><td><b>{total_label}: {{{{invoice.gross}}}}</b></td></tr>\n"
        "</table>\n"
        f"<p>{_L('Сумма прописью', 'Сомасы жазбаша')[lang]}: {{{{invoice.gross_words}}}}</p>\n"
    )


def _act(lang: str) -> str:
    t = _L
    return (
        _disclaimer(lang)
        + '<h1 class="doc-title">'
        + t("Акт выполненных работ №", "Орындалған жұмыстар актісі №")[lang]
        + " {{doc.number}}</h1>\n"
        + '<p style="text-align: right">{{doc.date_long}}</p>\n'
        + "<p>"
        + t("Исполнитель {{company.name}} оказал, а Заказчик {{client.name}} принял услуги "
            "по заказу № {{order.number}} (счёт № {{invoice.number}} от {{invoice.date}}).",
            "Орындаушы {{company.name}} № {{order.number}} тапсырыс бойынша қызметтерді көрсетті, "
            "ал Тапсырыс беруші {{client.name}} қабылдады (шот № {{invoice.number}}, "
            "{{invoice.date}}).")[lang]
        + "</p>\n"
        + _items_table(lang)
        + _totals(lang, W["total"][lang])
        + "<p>"
        + t("Стороны претензий по объёму, качеству и срокам услуг не имеют.",
            "Тараптардың қызметтердің көлеміне, сапасына және мерзіміне шағымдары жоқ.")[lang]
        + "</p>\n"
        + _signatures(f"{W['contractor'][lang]}: {{{{company.name}}}}",
                      f"{W['customer'][lang]}: {{{{client.name}}}}", lang)
    )  # fmt: skip


def _invoice_print(lang: str) -> str:
    t = _L
    return (
        _disclaimer(lang)
        + '<h1 class="doc-title">'
        + t("Счёт на оплату № {{invoice.number}} от {{invoice.date}}",
            "№ {{invoice.number}} төлемшот, {{invoice.date}}")[lang]
        + "</h1>\n"
        + _requisites(W["supplier"][lang], _company(lang), W["buyer"][lang], _party("client", lang))
        + "<p>"
        + t("Заказ № {{order.number}}. Срок оплаты: {{invoice.due_date}}",
            "Тапсырыс № {{order.number}}. Төлеу мерзімі: {{invoice.due_date}}")[lang]
        + "</p>\n"
        + _items_table(lang, detailed=True)
        + _totals(lang, t("Всего к оплате", "Барлығы төлеуге")[lang])
        + _signatures(t("Руководитель", "Басшы")[lang] + ": {{company.name}}",
                      t("Главный бухгалтер", "Бас бухгалтер")[lang], lang)
    )  # fmt: skip


def _cmr(lang: str) -> str:
    t = _L
    row = '<tr><td style="width: 35%">{}</td><td>{}</td></tr>\n'
    return (
        _disclaimer(lang)
        + '<h1 class="doc-title">'
        + t("CMR (товарно-транспортная накладная) №", "CMR (тауар-көлік жүкқұжаты) №")[lang]
        + " {{doc.number}}</h1>\n"
        + "<p>" + t("Дата", "Күні")[lang] + ": {{doc.date}}. "
        + t("Рейс №", "Рейс №")[lang] + " {{trip.number}}</p>\n"
        + "<table>\n"
        + row.format("1. " + W["sender"][lang], _cargo_party("trip.sender", lang))
        + row.format("2. " + W["consignee"][lang], _cargo_party("trip.consignee", lang))
        + row.format("3. " + t("Место доставки", "Жеткізу орны")[lang],
                     "{{trip.delivery.city}}, {{trip.delivery.address}}<br>{{trip.delivery.date}}")
        + row.format("4. " + t("Место и дата погрузки", "Тиеу орны мен күні")[lang],
                     "{{trip.loading.city}}, {{trip.loading.address}}<br>{{trip.loading.date}}")
        + row.format("16. " + W["carrier"][lang], _party("carrier", lang))
        + row.format("17. " + t("Транспорт", "Көлік")[lang],
                     "{{trip.vehicle_plate}}<br>" + t("Водитель", "Жүргізуші")[lang]
                     + ": {{trip.driver_name}}")
        + "</table>\n"
        + "<p><b>" + t("6-12. Грузовые места", "6-12. Жүк орындары")[lang] + "</b></p>\n"
        + _table(
            ["№", W["cargo"][lang], W["weight"][lang], W["volume"][lang], W["pallets"][lang]],
            "trip.consignments",
            ["{{@n}}", "{{name}}", "{{weight_kg}}", "{{volume_m3}}", "{{pallets}}"],
        )
        + _signatures(f"{W['sender'][lang]}: {{{{trip.sender.name}}}}",
                      f"{W['carrier'][lang]}: {{{{carrier.name}}}}", lang)
    )  # fmt: skip


def _letter(lang: str) -> str:
    t = _L
    return (
        _disclaimer(lang)
        + "<p>"
        + t("Исх. № {{doc.number}} от {{doc.date}}", "Шығ. № {{doc.number}}, {{doc.date}}")[lang]
        + "</p>\n"
        + '<p style="text-align: right">' + t("Кому", "Кімге")[lang]
        + ": {{letter.recipient}}</p>\n"
        + '<h2 style="text-align: center">{{letter.subject}}</h2>\n'
        + "<p>{{letter.body}}</p>\n"
        + "<p>" + t("С уважением", "Құрметпен")[lang] + ",<br>{{company.name}}</p>\n"
    )  # fmt: skip


def _reconcile_act(lang: str) -> str:
    t = _L
    sign_img = (
        '<table border="0" class="signatures">\n'
        "<tr><td>{{company.signature_image}} {{company.stamp_image}}</td><td></td></tr>\n"
        "</table>\n"
    )
    return (
        _disclaimer(lang)
        + '<h1 class="doc-title">'
        + t("Акт сверки взаиморасчётов №", "Өзара есеп айырысуды салыстыру актісі №")[lang]
        + " {{doc.number}}</h1>\n"
        + '<p style="text-align: center">'
        + t("за период с {{reconcile.date_from}} по {{reconcile.date_to}}, валюта: "
            "{{reconcile.currency}}",
            "{{reconcile.date_from}} - {{reconcile.date_to}} кезеңі үшін, валюта: "
            "{{reconcile.currency}}")[lang]
        + "</p>\n"
        + '<p style="text-align: right">{{doc.date_long}}</p>\n'
        + "<p>"
        + t("Мы, нижеподписавшиеся, {{company.name}} и {{counterparty.name}}, составили "
            "настоящий акт о том, что состояние взаиморасчётов за указанный период следующее.",
            "Біз, төменде қол қойғандар, {{company.name}} және {{counterparty.name}}, "
            "көрсетілген кезеңдегі өзара есеп айырысу жағдайы туралы осы актіні жасадық.")[lang]
        + "</p>\n"
        + _requisites(W["contractor"][lang], _company(lang),
                      "{{reconcile.role}}", _party("counterparty", lang))
        + "<p>"
        + t("Сальдо на начало периода ({{reconcile.date_from}}): {{reconcile.opening}} "
            "{{reconcile.currency}}. {{reconcile.opening_note}}.",
            "Кезең басындағы сальдо ({{reconcile.date_from}}): {{reconcile.opening}} "
            "{{reconcile.currency}}. {{reconcile.opening_note}}.")[lang]
        + "</p>\n"
        + _table(
            ["№", t("Дата", "Күні")[lang], t("Документ", "Құжат")[lang],
             t("Дебет", "Дебет")[lang], t("Кредит", "Кредит")[lang],
             t("Сальдо", "Сальдо")[lang]],
            "reconcile.rows",
            ["{{@n}}", "{{date}}", "{{document}}", "{{debit}}", "{{credit}}", "{{balance}}"],
        )
        + '<table border="0" class="totals">\n'
        + "<tr><td>" + t("Обороты за период", "Кезеңдегі айналым")[lang]
        + ": " + t("дебет", "дебет")[lang] + " {{reconcile.turnover_debit}}, "
        + t("кредит", "кредит")[lang] + " {{reconcile.turnover_credit}}</td></tr>\n"
        + "<tr><td><b>" + t("Сальдо на конец периода ({{reconcile.date_to}})",
                            "Кезең соңындағы сальдо ({{reconcile.date_to}})")[lang]
        + ": {{reconcile.closing}} {{reconcile.currency}}. "
        + "{{reconcile.closing_note}}</b></td></tr>\n"
        + "</table>\n"
        + "<p>" + t("Сальдо прописью", "Сальдо жазбаша")[lang]
        + ": {{reconcile.closing_words}}</p>\n"
        + "<p>"
        + t("Разногласия по акту просим сообщить в течение 5 рабочих дней с момента получения; "
            "при отсутствии возражений акт считается подтверждённым.",
            "Акт бойынша келіспеушіліктерді алған күннен бастап 5 жұмыс күні ішінде хабарлауды "
            "сұраймыз; қарсылық болмаса, акт расталған болып саналады.")[lang]
        + "</p>\n"
        + _signatures(f"{W['contractor'][lang]}: {{{{company.name}}}}",
                      "{{reconcile.role}}: {{counterparty.name}}", lang)
        + sign_img
    )  # fmt: skip


_BUILDERS = {
    "reconcile_act": _reconcile_act,
    "contract": _contract,
    "order_request": _order_request,
    "carrier_order": _carrier_order,
    "act": _act,
    "invoice_print": _invoice_print,
    "cmr": _cmr,
    "letter": _letter,
}


def _header(lang: str) -> str:
    return (
        '<p style="font-size: 8pt; color: #666666; text-align: right">'
        f"{{{{company.name}}}}, {W['bin'][lang]} {{{{company.bin}}}}<br>{{{{company.address}}}}</p>"
    )


def _footer(lang: str) -> str:
    return (
        '<p style="font-size: 8pt; color: #888888; text-align: center">'
        f"{{{{company.name}}}} · {W['bank'][lang]}: {{{{company.bank}}}}, "
        "IBAN: {{company.iban}}</p>"
    )


def starter_language(language: str) -> str:
    return language if language in LANGUAGES else "ru"


def starter_name(kind: str, language: str = "ru") -> str:
    return STARTER_NAMES[kind][starter_language(language)]


def starter_content(kind: str, language: str = "ru") -> dict:
    """Стартовое содержимое шаблона: body_html, header_html, footer_html, css, page."""
    if kind not in _BUILDERS:
        raise ValueError(f"Неизвестный вид документа: {kind}")
    lang = starter_language(language)
    return {
        "body_html": _BUILDERS[kind](lang),
        "header_html": _header(lang),
        "footer_html": _footer(lang),
        "css": STARTER_CSS,
        "page": dict(DEFAULT_PAGE),
    }
