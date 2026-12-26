"""Справочник меток шаблонов: единый источник правды.

Одна таблица данных описывает каждую метку (имя, описание, пример значения, блок).
Из неё строятся список меток для API (`placeholders`) и тестовый контекст
для пробного рендера загруженных шаблонов (`sample_context`).
"""

import base64
import struct
import zlib
from datetime import date
from decimal import Decimal

from .words import amount_in_words, date_long

KINDS = frozenset(
    {
        "contract",
        "order_request",
        "carrier_order",
        "act",
        "invoice_print",
        "cmr",
        "letter",
        "reconcile_act",
    }
)

# Какие блоки меток входят в какой вид документа.
_KIND_BLOCKS = {
    "contract": ("doc", "company", "client"),
    "order_request": ("doc", "company", "client", "order"),
    "carrier_order": ("doc", "company", "carrier", "trip"),
    "act": ("doc", "company", "client", "invoice", "order"),
    "invoice_print": ("doc", "company", "client", "invoice", "order"),
    "cmr": ("doc", "company", "carrier", "trip"),
    "letter": ("doc", "company", "letter"),
    "reconcile_act": ("doc", "company", "counterparty", "reconcile"),
}

_SAMPLE_DAY = date(2026, 3, 15)
_AMOUNT = Decimal("1250000.50")
_NET = Decimal("1116071.88")
_VAT = Decimal("133928.62")


def _sample_png() -> str:
    """Маленькая серая картинка-образец для пробного рендера и предпросмотра шаблонов."""
    width, height = 120, 60
    row = b"\x00" + b"\xd9\xdd\xe3" * width
    raw = row * height

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


_SAMPLE_IMAGE = _sample_png()


def _s(ru: str, kk: str | None = None):
    """Строка-пример; в списках к ней добавляется номер элемента."""

    def make(lang: str, i: int) -> str:
        text = kk if (lang == "kk" and kk is not None) else ru
        return f"{text} {i + 1}" if i else text

    return make


def _const(value):
    return lambda lang, i: value


def _words(amount: Decimal, currency: str = "KZT"):
    return lambda lang, i: amount_in_words(amount, currency, lang)


def _date_long():
    return lambda lang, i: date_long(_SAMPLE_DAY, lang)


def _date(shift: int = 0):
    return lambda lang, i: date.fromordinal(_SAMPLE_DAY.toordinal() + shift + i).strftime(
        "%d.%m.%Y"
    )


def _party(prefix: str, label: str) -> list[tuple]:
    return [
        (f"{prefix}.name", f"Название: {label}", _s('ТОО "Пример"', 'ЖШС "Мысал"')),
        (f"{prefix}.bin_iin", f"БИН/ИИН: {label}", _const("123456789012")),
        (f"{prefix}.type", f"Тип организации: {label}", _s("ТОО", "ЖШС")),
        (
            f"{prefix}.address",
            f"Адрес: {label}",
            _s("г. Алматы, ул. Абая, 1", "Алматы қ., Абай к., 1"),
        ),
        (f"{prefix}.bank", f"Банк: {label}", _s("АО Народный банк", "Халық банкі АҚ")),
        (f"{prefix}.iban", f"IBAN: {label}", _const("KZ86125KZT5004100100")),
        (f"{prefix}.full_name", f"Полное название: {label}", _s('ТОО "Пример"', 'ЖШС "Мысал"')),
        (f"{prefix}.working_name", f"Рабочее название: {label}", _s("Пример", "Мысал")),
        (f"{prefix}.inn", f"ИНН: {label}", _const("7701234567")),
        (f"{prefix}.rnn", f"РНН: {label}", _const("600900123456")),
        (f"{prefix}.vat_number", f"НДС/VAT номер: {label}", _const("KZ600900123456")),
        (f"{prefix}.vat_payer_code", f"Код НДС плательщика: {label}", _const("62001")),
        (f"{prefix}.okpo", f"ОКПО: {label}", _const("12345678")),
        (f"{prefix}.kpp", f"КПП: {label}", _const("770101001")),
        (f"{prefix}.ogrn", f"ОГРН: {label}", _const("1027700132195")),
        (
            f"{prefix}.main_code",
            f"Основной код в документах (выбранный в карточке): {label}",
            _const("123456789012"),
        ),
        (f"{prefix}.main_code_label", f"Название основного кода: {label}", _const("БИН/ИИН")),
        (f"{prefix}.bic", f"БИК банка (счёт в валюте документа): {label}", _const("HSBKKZKX")),
        (f"{prefix}.swift", f"SWIFT банка: {label}", _const("HSBKKZKX")),
        (f"{prefix}.corr_account", f"Корр. счёт банка: {label}", _const("KZ00125KZT0000000001")),
        (
            f"{prefix}.correspondent_bank",
            f"Банк-корреспондент: {label}",
            _s("Citibank N.A.", "Citibank N.A."),
        ),
        (f"{prefix}.transit_account", f"Транзитный счёт: {label}", _const("KZ00125KZT0000000002")),
        (
            f"{prefix}.signer_name",
            f"ФИО подписанта (для документов): {label}",
            _s("Иванов И. И.", "Иванов И. И."),
        ),
        (f"{prefix}.signer_position", f"Должность подписанта: {label}", _s("Директор", "Директор")),
        (f"{prefix}.contact.name", f"Контактное лицо: {label}", _s("Иванов Иван", "Иванов Иван")),
        (f"{prefix}.contact.position", f"Должность контакта: {label}", _s("Директор", "Директор")),
        (f"{prefix}.contact.phone", f"Телефон контакта: {label}", _const("+7 701 000 00 00")),
        (f"{prefix}.contact.email", f"Email контакта: {label}", _const("info@example.kz")),
    ]


def _point(prefix: str, label: str) -> list[tuple]:
    return [
        (f"{prefix}.city", f"Город: {label}", _s("Алматы", "Алматы")),
        (f"{prefix}.address", f"Адрес: {label}", _s("ул. Складская, 5", "Қоймалық к., 5")),
        (f"{prefix}.date", f"Дата: {label}", _date(1)),
    ]


def _cargo_party(prefix: str, label: str, sample: str) -> list[tuple]:
    """Отправитель или получатель: из маршрута груза (место, адрес, контакт)."""
    return [
        (f"{prefix}.name", label, _s(sample, sample)),
        (f"{prefix}.address", f"{label}: адрес", _s("Алматы, ул. Складская, 5")),
        (f"{prefix}.contact", f"{label}: контакт", _s("Иванов Иван, +7 700 000 00 00")),
    ]


def _stop(prefix: str, label: str) -> list[tuple]:
    """Остановка маршрута: порядок, вид, город, адрес, окно (с и по)."""
    return [
        (f"{prefix}[].n", f"Порядковый номер остановки: {label}", lambda lang, i: str(i + 1)),
        (
            f"{prefix}[].kind",
            f"Вид остановки (load, unload, transit, transfer, customs): {label}",
            lambda lang, i: ("load", "unload")[i % 2],
        ),
        (
            f"{prefix}[].kind_name",
            f"Вид остановки словами: {label}",
            lambda lang, i: (("Тиеу", "Түсіру") if lang == "kk" else ("Погрузка", "Выгрузка"))[
                i % 2
            ],
        ),
        (f"{prefix}[].city", f"Город остановки: {label}", _s("Алматы", "Алматы")),
        (
            f"{prefix}[].address",
            f"Адрес остановки: {label}",
            _s("ул. Складская, 5", "Қоймалық к., 5"),
        ),
        (f"{prefix}[].date", f"Начало окна остановки: {label}", _date(1)),
        (f"{prefix}[].date_to", f"Конец окна остановки: {label}", _date(2)),
    ]


def _cargo(prefix: str) -> list[tuple]:
    return [
        (f"{prefix}[].name", "Наименование груза", _s("Продукты питания", "Азық-түлік")),
        (f"{prefix}[].weight_kg", "Вес груза, кг", _const("20000")),
        (f"{prefix}[].volume_m3", "Объём груза, м3", _const("82")),
        (f"{prefix}[].pallets", "Количество паллет", _const("33")),
    ]


def _build_blocks() -> dict[str, list[tuple]]:
    return {
        "doc": [
            ("doc.number", "Номер документа", _const("ДОК-2026-001")),
            ("doc.date", "Дата документа", _date()),
            ("doc.date_long", "Дата документа словами", _date_long()),
        ],
        "company": [
            ("company.name", "Название вашей компании", _s('ТОО "Логистикс"', 'ЖШС "Логистикс"')),
            ("company.bin", "БИН вашей компании", _const("987654321098")),
            (
                "company.address",
                "Адрес вашей компании",
                _s("г. Астана, пр. Республики, 10", "Астана қ., Республика д., 10"),
            ),
            ("company.city", "Город вашей компании (шапка договора)", _s("Астана", "Астана")),
            ("company.phone", "Телефон вашей компании", _const("+7 717 200 00 00")),
            ("company.email", "Email вашей компании", _const("office@logistix.kz")),
            ("company.bank", "Банк вашей компании", _s("АО Kaspi Bank", "Kaspi Bank АҚ")),
            ("company.iban", "IBAN вашей компании", _const("KZ12722S000012345678")),
            ("company.bic", "БИК банка вашей компании", _const("CASPKZKA")),
            ("company.kbe", "КБе вашей компании", _const("17")),
            ("company.payment_code", "Код назначения платежа (КНП)", _const("859")),
            ("company.signer_name", "ФИО подписанта", _s("Иванов И. И.", "Иванов И. И.")),
            ("company.signer_position", "Должность подписанта", _s("Директор", "Директор")),
            (
                "company.full_name",
                "Полное название (для договоров)",
                _s(
                    'Товарищество с ограниченной ответственностью "Логистикс"',
                    'Жауапкершілігі шектеулі серіктестік "Логистикс"',
                ),
            ),
            (
                "company.signer_genitive",
                "В лице кого (родительный падеж)",
                _s("директора Иванова И. И.", "директоры Иванов И. И."),
            ),
            ("company.vat_certificate", "Свидетельство НДС", _const("60001")),
            ("company.country", "Страна", _s("Казахстан", "Қазақстан")),
            ("company.postal_code", "Индекс", _const("010000")),
            ("company.fax", "Факс", _const("+7 717 200 00 01")),
            ("company.website", "Сайт", _const("logistix.kz")),
            ("company.mail_country", "Корреспонденция: страна", _s("Казахстан", "Қазақстан")),
            ("company.mail_city", "Корреспонденция: город", _s("Астана", "Астана")),
            (
                "company.mail_address",
                "Корреспонденция: адрес",
                _s("пр. Туран 1, офис 5", "Тұран д-лы 1, 5-кеңсе"),
            ),
            ("company.mail_postal_code", "Корреспонденция: индекс", _const("010000")),
            ("company.mail_phone", "Корреспонденция: телефон", _const("+7 717 200 00 00")),
            ("company.mail_email", "Корреспонденция: email", _const("post@logistix.kz")),
            ("company.inn", "ИНН", _const("1234567890")),
            ("company.kpp", "КПП", _const("123456789")),
            ("company.okpo", "ОКПО", _const("12345678")),
            ("company.ogrn", "ОГРН", _const("1234567890123")),
            ("company.stamp_image", "Печать вашей компании (картинка)", _const(_SAMPLE_IMAGE)),
            (
                "company.signature_image",
                "Подпись руководителя вашей компании (картинка)",
                _const(_SAMPLE_IMAGE),
            ),
            ("company.logo_image", "Логотип вашей компании (картинка)", _const(_SAMPLE_IMAGE)),
        ],
        "client": _party("client", "клиент"),
        "carrier": _party("carrier", "перевозчик"),
        "counterparty": _party("counterparty", "контрагент акта сверки (клиент или перевозчик)"),
        "order": [
            ("order.number", "Номер заказа", _const("З-2026-0042")),
            ("order.date", "Дата заказа", _date()),
            ("order.contract_number", "Номер договора", _const("Д-15/2026")),
            ("order.contract_date", "Дата договора", _date(-30)),
            ("order.client_ref", "Номер заказа клиента", _const("PO-7788")),
            ("order.rate", "Ставка по заказу", _const("1250000.50")),
            ("order.rate_words", "Ставка по заказу прописью", _words(_AMOUNT)),
            ("order.currency", "Валюта заказа", _const("KZT")),
            (
                "order.transport_condition",
                "Условия перевозки",
                _s("Тентованный полуприцеп, 20 т", "Тентті жартылай тіркеме, 20 т"),
            ),
            ("order.payment_delay_days", "Отсрочка платежа, дней", _const("10")),
            (
                "order.comment",
                "Комментарий к заказу",
                _s("Температурный режим +2..+6", "Температура +2..+6"),
            ),
            ("order.manager", "Менеджер заказа", _s("Петров Пётр", "Петров Пётр")),
            *_cargo("order.consignments"),
            *_point("order.consignments[].load", "погрузка"),
            *_point("order.consignments[].unload", "выгрузка"),
            *_stop("order.consignments[].stops", "маршрут груза"),
            *_stop("order.stops", "маршрут заказа"),
        ],
        "trip": [
            ("trip.number", "Номер рейса", _const("Р-2026-0017")),
            (
                "trip.price",
                "Стоимость рейса (устарело, используйте carrier_price)",
                _const("900000.00"),
            ),
            (
                "trip.price_words",
                "Стоимость рейса прописью (устарело, используйте carrier_price_words)",
                _words(Decimal("900000.00")),
            ),
            ("trip.carrier_price", "К оплате перевозчику", _const("900000.00")),
            (
                "trip.carrier_price_words",
                "К оплате перевозчику прописью",
                _words(Decimal("900000.00")),
            ),
            ("trip.currency", "Валюта рейса", _const("KZT")),
            ("trip.vehicle_plate", "Госномер транспорта", _const("123ABC02")),
            ("trip.trailer_plate", "Госномер прицепа", _const("45ABC02")),
            ("trip.driver_name", "ФИО водителя", _s("Сидоров Сидор", "Сидоров Сидор")),
            *_point("trip.loading", "погрузка рейса"),
            *_point("trip.delivery", "доставка рейса"),
            *_cargo_party("trip.sender", "Отправитель груза", "Склад «Север»"),
            *_cargo_party("trip.consignee", "Получатель груза", "Магазин «Юг»"),
            ("trip.orders[].number", "Номер заказа в рейсе", _const("З-2026-0042")),
            ("trip.orders[].client", "Клиент заказа в рейсе", _s('ТОО "Пример"', 'ЖШС "Мысал"')),
            *_cargo("trip.consignments"),
            ("trip.consignments[].order", "Номер заказа грузового места", _const("З-2026-0042")),
            *_point("trip.consignments[].load", "погрузка"),
            *_point("trip.consignments[].unload", "выгрузка"),
            *_stop("trip.consignments[].stops", "маршрут груза"),
            *_stop("trip.stops", "маршрут рейса"),
            ("trip.legs[].n", "Порядковый номер участка рейса", lambda lang, i: str(i + 1)),
            ("trip.legs[].consignment", "Груз участка", _s("Продукты питания", "Азық-түлік")),
            ("trip.legs[].order", "Номер заказа участка", _const("З-2026-0042")),
            ("trip.legs[].from_city", "Участок: город начала", _s("Астана", "Астана")),
            (
                "trip.legs[].from_address",
                "Участок: адрес начала",
                _s("ул. Складская, 5", "Қоймалық к., 5"),
            ),
            ("trip.legs[].to_city", "Участок: город конца", _s("Алматы", "Алматы")),
            ("trip.legs[].to_address", "Участок: адрес конца", _s("ул. Абая, 1", "Абай к., 1")),
            (
                "trip.legs[].status",
                "Статус участка (planned, in_progress, done, cancelled)",
                _const("planned"),
            ),
            ("trip.legs[].weight_kg", "Доля участка: вес, кг (пусто - весь груз)", _const("20000")),
            ("trip.legs[].volume_m3", "Доля участка: объём, м3 (пусто - весь груз)", _const("82")),
            ("trip.legs[].pallets", "Доля участка: паллеты (пусто - весь груз)", _const("33")),
        ],
        "invoice": [
            ("invoice.number", "Номер счёта", _const("СЧ-2026-0100")),
            ("invoice.date", "Дата счёта", _date()),
            ("invoice.due_date", "Срок оплаты счёта", _date(10)),
            ("invoice.currency", "Валюта счёта", _const("KZT")),
            ("invoice.vat_rate", "Ставка НДС, %", _const("12")),
            ("invoice.vat_label", "НДС со ставкой или «Без НДС»", _s("НДС (12%)", "ҚҚС (12%)")),
            ("invoice.items[].n", "Номер позиции счёта", lambda lang, i: str(i + 1)),
            (
                "invoice.items[].title",
                "Наименование позиции счёта",
                _s("Транспортные услуги", "Көлік қызметтері"),
            ),
            (
                "invoice.items[].amount_net",
                "Сумма позиции без НДС",
                lambda lang, i: str(558035 + i),
            ),
            ("invoice.items[].quantity", "Количество позиции счёта", _const("1")),
            ("invoice.items[].unit", "Единица измерения позиции", _s("усл.", "қызм.")),
            ("invoice.items[].price", "Цена за единицу без НДС", lambda lang, i: str(558035 + i)),
            ("invoice.items[].vat_rate", "Ставка НДС позиции, %", _const("12")),
            ("invoice.net", "Итого без НДС", _const(str(_NET))),
            ("invoice.vat", "Сумма НДС", _const(str(_VAT))),
            ("invoice.gross", "Итого с НДС", _const(str(_AMOUNT))),
            ("invoice.gross_words", "Итого с НДС прописью", _words(_AMOUNT)),
        ],
        "reconcile": [
            ("reconcile.role", "Кто контрагент: Клиент или Перевозчик", _s("Клиент", "Клиент")),
            ("reconcile.date_from", "Начало периода сверки", _date(-30)),
            ("reconcile.date_to", "Конец периода сверки", _date()),
            ("reconcile.currency", "Валюта акта сверки", _const("KZT")),
            ("reconcile.opening", "Сальдо на начало периода (по модулю)", _const("150000.00")),
            (
                "reconcile.opening_note",
                "Сальдо на начало словами (чья задолженность)",
                _s("Задолженность клиента", "Клиенттің берешегі"),
            ),
            ("reconcile.turnover_debit", "Обороты за период: дебет", _const("1250000.50")),
            ("reconcile.turnover_credit", "Обороты за период: кредит", _const("900000.00")),
            ("reconcile.closing", "Сальдо на конец периода (по модулю)", _const("500000.50")),
            (
                "reconcile.closing_note",
                "Сальдо на конец словами (чья задолженность)",
                _s("Задолженность клиента", "Клиенттің берешегі"),
            ),
            ("reconcile.closing_words", "Сальдо на конец прописью", _words(Decimal("500000.50"))),
            ("reconcile.rows[].n", "Номер строки движений", lambda lang, i: str(i + 1)),
            ("reconcile.rows[].date", "Дата движения", _date(1)),
            (
                "reconcile.rows[].document",
                "Документ: счёт или оплата",
                _s("Счёт № СЧ-2026-0100", "Шот № СЧ-2026-0100"),
            ),
            ("reconcile.rows[].debit", "Дебет", _const("1250000.50")),
            ("reconcile.rows[].credit", "Кредит", _const("900000.00")),
            ("reconcile.rows[].balance", "Сальдо после движения", lambda lang, i: str(250000 + i)),
        ],
        "letter": [
            ("letter.recipient", "Адресат письма", _s('ТОО "Пример"', 'ЖШС "Мысал"')),
            ("letter.subject", "Тема письма", _s("О сроках поставки", "Жеткізу мерзімдері туралы")),
            (
                "letter.body",
                "Текст письма",
                _s("Уважаемые партнёры, сообщаем вам...", "Құрметті серіктестер..."),
            ),
        ],
    }


_BLOCKS = _build_blocks()


def _entries(kind: str) -> list[tuple]:
    if kind not in KINDS:
        raise ValueError(f"Неизвестный вид документа: {kind}")
    return [e for block in _KIND_BLOCKS[kind] for e in _BLOCKS[block]]


def placeholders(kind: str) -> list[dict]:
    return [{"name": name, "description": desc} for name, desc, _ in _entries(kind)]


def _put(node: dict, segments: list[str], make, lang: str, index: int | None) -> None:
    head, rest = segments[0], segments[1:]
    if head.endswith("[]"):
        key = head[:-2]
        items = node.setdefault(key, [{}, {}])
        for i, item in enumerate(items):
            _put(item, rest, make, lang, i)
        return
    if not rest:
        node[head] = make(lang, index or 0)
        return
    _put(node.setdefault(head, {}), rest, make, lang, index)


def sample_context(kind: str, language: str = "ru") -> dict:
    ctx: dict = {}
    for name, _desc, make in _entries(kind):
        _put(ctx, name.split("."), make, language, None)
    return ctx


def context_keys(ctx: dict) -> set[str]:
    keys: set[str] = set()

    def walk(value, prefix: str) -> None:
        if isinstance(value, dict):
            for k, v in value.items():
                walk(v, f"{prefix}.{k}" if prefix else k)
        elif isinstance(value, list):
            for item in value:
                walk(item, f"{prefix}[]")
        else:
            keys.add(prefix)

    walk(ctx, "")
    return keys


# --- каталог значений для меню редактора HTML-шаблонов ----------------------------------------

GROUP_ORDER = (
    "doc", "company", "client", "carrier", "counterparty", "reconcile", "order", "trip",
    "invoice", "letter",
)  # fmt: skip
GROUP_LABELS = {
    "doc": "Документ",
    "company": "Наша компания",
    "client": "Клиент",
    "carrier": "Перевозчик",
    "counterparty": "Контрагент",
    "reconcile": "Акт сверки",
    "order": "Заказ",
    "trip": "Рейс",
    "invoice": "Счёт",
    "letter": "Письмо",
}
TABLE_LABELS = {
    "order.consignments": "Грузы заказа",
    "order.consignments[].stops": "Маршрут груза",
    "order.stops": "Точки маршрута заказа",
    "trip.orders": "Заказы в рейсе",
    "trip.consignments": "Грузы рейса",
    "trip.consignments[].stops": "Маршрут груза",
    "trip.stops": "Точки маршрута рейса",
    "trip.legs": "Участки рейса",
    "invoice.items": "Позиции счёта",
    "reconcile.rows": "Движения по расчётам",
}
ROW_FIELDS = (
    {"name": "@n", "label": "Номер строки (с 1)", "example": "1"},
    {"name": "@index", "label": "Номер строки (с 0)", "example": "0"},
)


def _example(make, language: str) -> str:
    value = make(language, 0)
    if isinstance(value, str) and value.startswith("data:image/"):
        return "(картинка)"
    return "" if value is None else str(value)


def placeholder_tree(kind: str, language: str = "ru") -> dict:
    """Меню «Значение»: {groups:[{key,label,items}], tables:[{name,label,fields,parent?}]}.

    Обычные метки группируются по первому сегменту имени; метки элементов списков
    (``a.list[].x``) собираются в таблицы со списком полей элемента. Вложенный список
    (``a.list[].sub[].x``) - отдельная таблица с ``name`` = имя внутри элемента и ``parent``.
    """
    language = language if language in ("ru", "kk") else "ru"
    groups: dict[str, list[dict]] = {}
    tables: dict[str, dict] = {}
    for name, desc, make in _entries(kind):
        if "[]" not in name:
            group = name.split(".", 1)[0]
            groups.setdefault(group, []).append(
                {"name": name, "label": desc, "example": _example(make, language)}
            )
            continue
        list_path, field = name.rsplit("[].", 1)
        if list_path not in tables:
            if "[]." in list_path:
                parent, inner = list_path.rsplit("[].", 1)
                table = {"name": inner, "parent": parent.replace("[]", "")}
            else:
                table = {"name": list_path}
            table["label"] = TABLE_LABELS.get(list_path, list_path)
            table["fields"] = [dict(f) for f in ROW_FIELDS]
            tables[list_path] = table
        tables[list_path]["fields"].append(
            {"name": field, "label": desc, "example": _example(make, language)}
        )
    ordered = [g for g in GROUP_ORDER if g in groups] + sorted(set(groups) - set(GROUP_ORDER))
    return {
        "groups": [
            {"key": g, "label": GROUP_LABELS.get(g, g), "items": groups[g]} for g in ordered
        ],
        "tables": list(tables.values()),
    }
