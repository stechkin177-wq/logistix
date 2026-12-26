"""Сбор контекста подстановки по видам документов.

Контекст - словарь из JSON-примитивов (строки, списки, словари): он сохраняется в снимок
выданного документа и по нему же собирается файл. Набор ключей совпадает с метками
`catalog.placeholders(kind)`. Отсутствующие данные дают пустые строки и пустые списки.
"""

from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.utils import timezone

from apps.core.legal_images import context_values as legal_image_values
from apps.core.models import LegalEntity

from .catalog import _KIND_BLOCKS, KINDS
from .words import amount_in_words, date_long

# точка без времени (окно «с» необязательно) в сортировках идёт в конец
_EPOCH = datetime.min.replace(tzinfo=UTC)

_CENTS = Decimal("0.01")


def _date(value) -> str:
    if not value:
        return ""
    if isinstance(value, datetime):
        if timezone.is_aware(value):
            value = timezone.localtime(value)
        value = value.date()
    return value.strftime("%d.%m.%Y")


def _dec(value) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        return Decimal(value)
    except (InvalidOperation, TypeError, ValueError):
        return None


def _money(value) -> str:
    """1234567.891 -> «1 234 567,89» (обычные пробелы)."""
    amount = _dec(value)
    if amount is None:
        return ""
    amount = amount.quantize(_CENTS, rounding=ROUND_HALF_UP)
    whole, frac = f"{abs(amount):.2f}".split(".")
    groups = f"{int(whole):,}".replace(",", " ")
    return f"{'-' if amount < 0 else ''}{groups},{frac}"


def _qty(value) -> str:
    """Количество без хвостовых нулей: 1500.50 -> «1500,5», 20000.00 -> «20000»."""
    number = _dec(value)
    if number is None:
        return ""
    text = f"{number:f}"
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text.replace(".", ",")


def _words(value, currency: str, language: str) -> str:
    amount = _dec(value)
    if amount is None:
        return ""
    return amount_in_words(amount, currency, language)


def _str(value) -> str:
    return "" if value is None else str(value)


def _code(handbook_value) -> str:
    return handbook_value.code if handbook_value is not None else ""


def _vat_percent(handbook_value) -> str:
    code = _code(handbook_value)
    if not code:
        return ""
    return code if code.isdigit() else "0"


def _target(source, doc_currency: str, on: date | None) -> tuple[str, Decimal]:
    """(код валюты суммы в документе, множитель).

    Валюта документа не выбрана, совпадает с валютой источника или курса нет - сумма остаётся в
    валюте источника (множитель 1): курс не придумываем."""
    code = _code(source)
    if not doc_currency or source is None or doc_currency == code or on is None:
        return code, Decimal(1)
    from apps.core.handbooks.models import HandbookValue
    from apps.core.models import Company
    from apps.core.tenancy import get_current_company_id
    from apps.finance.errors import FinanceError
    from apps.finance.fx import resolve_rate

    target = HandbookValue.objects.filter(handbook__code="currency", code=doc_currency).first()
    if target is None:
        return code, Decimal(1)
    company = Company.objects.get(pk=get_current_company_id())
    try:
        rate, _source, _date_of_rate = resolve_rate(company, source, target, on)
        if rate < 1:  # курс квантуется до 6 знаков: малый курс считаем через обратный (точнее)
            inverse, _source, _date_of_rate = resolve_rate(company, target, source, on)
            if inverse > 0:
                return doc_currency, Decimal(1) / inverse
    except FinanceError:
        return code, Decimal(1)
    return doc_currency, rate


def _scaled(value, factor: Decimal):
    amount = _dec(value)
    return None if amount is None else amount * factor


def _company(order=None, invoice=None, trip=None, currency: str = "") -> dict:
    entity = invoice.legal_entity if invoice is not None else None  # исполнитель счёта
    if order is None and invoice is not None:
        order = invoice.order
    if order is None and trip is not None:
        first = (
            trip.consignments.filter(order__deleted_at__isnull=True)
            .select_related("order__legal_entity")
            .order_by("id")
            .first()
        )
        order = first.order if first else None
    if order is not None and entity is None:
        entity = order.legal_entity
    if entity is None:
        entity = LegalEntity.objects.filter(is_default=True).first()
    # БИК и КБе - из счёта по умолчанию юрлица (bank/iban юрлица - его зеркало)
    account = entity.accounts.filter(is_default=True).first() if entity else None
    fields = (
        "name", "bin", "address", "city", "phone", "email", "bank", "iban", "signer_name",
        "signer_position", "payment_code", "full_name", "vat_certificate", "country",
        "postal_code", "fax", "website", "mail_country", "mail_city", "mail_address",
        "mail_postal_code", "mail_phone", "mail_email", "signer_genitive", "inn", "kpp",
        "okpo", "ogrn",
    )  # fmt: skip
    values = {f: _str(getattr(entity, f, "")) for f in fields}
    if currency:  # валюта документа выбрана явно: реквизиты - только счёта юрлица в этой валюте
        from apps.forwarding.requisites import account_in_currency

        account = account_in_currency(entity, currency)
        values["bank"] = _str(account and account.bank)
        values["iban"] = _str(account and account.iban)
    if not values["signer_genitive"]:  # не заполнено - «Должность ФИО» без склонения
        values["signer_genitive"] = f"{values['signer_position']} {values['signer_name']}".strip()
    return {
        **values,
        "bic": _str(account and account.bic),
        "kbe": _str(account and account.kbe),
        # печать, подпись, логотип: data-URI или пустая строка (см. htmlrender: выводятся картинкой)
        **legal_image_values(entity),
    }


_MAIN_CODE_LABELS = {
    "bin_iin": "БИН/ИИН",
    "inn": "ИНН",
    "rnn": "РНН",
    "vat_number": "НДС/VAT",
    "vat_payer_code": "Код НДС плательщика",
    "okpo": "ОКПО",
    "kpp": "КПП",
    "ogrn": "ОГРН",
}


def _party(party, currency: str = "", strict: bool = False) -> dict:
    """Блок клиента или перевозчика. Банковские реквизиты - из счёта, основного для валюты
    документа (иначе из счёта по умолчанию); подписант - контакт с признаком «Подписант»."""
    contacts = list(party.contacts.order_by("-is_primary", "id")) if party is not None else []
    contact = contacts[0] if contacts else None
    signer = next((c for c in contacts if c.is_signer), None)
    account = None
    if party is not None:
        from apps.forwarding.requisites import account_for_currency, account_in_currency

        # strict: валюта документа выбрана явно - счёта в ней нет, значит банковских реквизитов нет
        find = account_in_currency if strict else account_for_currency
        account = find(party, currency)
    main_code = getattr(party, "main_code", "bin_iin") if party is not None else "bin_iin"
    return {
        "name": _str(party and party.name),
        "full_name": _str(party and (party.full_name or party.name)),
        "working_name": _str(party and (party.working_name or party.name)),
        "bin_iin": _str(party and party.bin_iin),
        "inn": _str(party and party.inn),
        "rnn": _str(party and party.rnn),
        "vat_number": _str(party and party.vat_number),
        "vat_payer_code": _str(party and party.vat_payer_code),
        "okpo": _str(party and party.okpo),
        "kpp": _str(party and party.kpp),
        "ogrn": _str(party and party.ogrn),
        "main_code": _str(party and party.main_code_value()),
        "main_code_label": _MAIN_CODE_LABELS.get(main_code, ""),
        "type": _str(party and party.type and party.type.name),
        "address": _str(party and party.address),
        "bank": _str(account.bank if account else (None if strict else party and party.bank)),
        "iban": _str(account.iban if account else (None if strict else party and party.iban)),
        "bic": _str(account and account.bic),
        "swift": _str(account and account.swift),
        "corr_account": _str(account and account.corr_account),
        "correspondent_bank": _str(account and account.correspondent_bank),
        "transit_account": _str(account and account.transit_account),
        # подписант договоров и актов: ФИО для документов, иначе ФИО контакта
        "signer_name": _str(signer and (signer.document_name or signer.name)),
        "signer_position": _str(signer and signer.position),
        "contact": {
            "name": _str(contact and contact.name),
            "position": _str(contact and contact.position),
            "phone": _str(contact and contact.phone),
            "email": _str(contact and contact.email),
        },
    }


def _point(point) -> dict:
    return {
        "city": _str(point and point.city),
        "address": _str(point and point.street),
        "date": _date(point and point.window_from),
    }


_KIND_NAMES = {
    "load": ("Погрузка", "Тиеу"),
    "unload": ("Выгрузка", "Түсіру"),
    "transit": ("Промежуточная остановка", "Аралық аялдама"),
    "transfer": ("Передача / перегрузка", "Тапсыру / қайта тиеу"),
    "customs": ("Граница / таможня", "Шекара / кеден"),
}


def _ordered_stops(consignment) -> list:
    return sorted(consignment.points.all(), key=lambda p: (p.seq, p.pk))


def _points_of(consignment) -> tuple:
    """Первая погрузка и последняя выгрузка маршрута (прежние ключи load/unload)."""
    stops = _ordered_stops(consignment)
    load = next((p for p in stops if p.kind == "load"), None)
    unload = next((p for p in reversed(stops) if p.kind == "unload"), None)
    return load, unload


def _stop(point, number: int, language: str) -> dict:
    names = _KIND_NAMES.get(point.kind, (point.kind, point.kind))
    return {
        "n": str(number),
        "kind": point.kind,
        "kind_name": names[1] if language == "kk" else names[0],
        "city": point.city,
        "address": point.street,
        "date": _date(point.window_from),
        "date_to": _date(point.window_to),
    }


def _stops(consignment, language: str) -> list[dict]:
    return [_stop(p, n, language) for n, p in enumerate(_ordered_stops(consignment), start=1)]


def _merged_stops(consignments, language: str) -> list[dict]:
    """Маршрут нескольких грузов одним списком: одинаковые остановки (вид, город, адрес,
    начало окна) показываются один раз, порядок - по началу окна, затем по порядку в грузе."""
    seen, merged = set(), []
    for c in consignments:
        for p in _ordered_stops(c):
            key = (p.kind, p.city, p.street, p.window_from)
            if key not in seen:
                seen.add(key)
                merged.append(p)
    merged.sort(key=lambda p: (p.window_from is None, p.window_from or _EPOCH, p.seq, p.pk))
    return [_stop(p, n, language) for n, p in enumerate(merged, start=1)]


def _legs(trip) -> list[dict]:
    """Участки рейса (действующие грузы): груз, заказ, откуда - куда, статус, доли."""
    links = (
        trip.links.filter(
            consignment__deleted_at__isnull=True, consignment__order__deleted_at__isnull=True
        )
        .select_related("consignment__order", "from_stop", "to_stop")
        .order_by("consignment_id", "leg_seq", "id")
    )
    items = []
    for n, link in enumerate(links, start=1):
        first, last = link.from_stop, link.to_stop
        items.append(
            {
                "n": str(n),
                "consignment": link.consignment.name,
                "order": link.consignment.order.number,
                "from_city": _str(first and first.city),
                "from_address": _str(first and first.street),
                "to_city": _str(last and last.city),
                "to_address": _str(last and last.street),
                "status": link.status,
                "weight_kg": _qty(link.weight_kg),
                "volume_m3": _qty(link.volume_m3),
                "pallets": _str(link.pallets),
            }
        )
    return items


def _consignment(consignment, language: str = "ru") -> dict:
    load, unload = _points_of(consignment)
    return {
        "name": consignment.name,
        "weight_kg": _qty(consignment.weight_kg),
        "volume_m3": _qty(consignment.volume_m3),
        "pallets": _str(consignment.pallets),
        "load": _point(load),
        "unload": _point(unload),
        "stops": _stops(consignment, language),
    }


def _order(order, language: str, doc_currency: str = "", on: date | None = None) -> dict:
    if order is None:
        return {
            "number": "",
            "date": "",
            "contract_number": "",
            "contract_date": "",
            "client_ref": "",
            "rate": "",
            "rate_words": "",
            "currency": "",
            "transport_condition": "",
            "payment_delay_days": "",
            "comment": "",
            "manager": "",
            "consignments": [],
            "stops": [],
        }
    currency, factor = _target(order.currency, doc_currency, on)
    rate = _scaled(order.client_rate, factor)
    consignments = list(order.consignments.prefetch_related("points").order_by("id"))
    return {
        "number": order.number,
        "date": _date(order.order_date or order.created_at),
        "contract_number": order.contract_number,
        # дата договора - из реестра договоров; у прежних заказов (договор текстом) пусто
        "contract_date": _date(order.contract.date) if order.contract_id else "",
        "client_ref": order.client_ref,
        "rate": _money(rate),
        "rate_words": _words(rate, currency, language),
        "currency": currency,
        "transport_condition": _str(order.transport_condition and order.transport_condition.name),
        "payment_delay_days": _str(order.payment_delay_days),
        "comment": order.comment,
        "manager": order.manager.full_name or "" if order.manager_id else "",
        "consignments": [_consignment(c, language) for c in consignments],
        "stops": _merged_stops(consignments, language),
    }


def _trip(trip, language: str, doc_currency: str = "", on: date | None = None) -> dict:
    currency, factor = _target(trip.currency, doc_currency, on)
    price = _scaled(trip.carrier_price, factor)
    consignments = list(
        trip.consignments.filter(order__deleted_at__isnull=True)
        .select_related("order__client")
        .prefetch_related("points")
        .order_by("id")
    )
    orders: dict[int, dict] = {}
    items = []
    loads, unloads = [], []
    for c in consignments:
        orders.setdefault(c.order_id, {"number": c.order.number, "client": c.order.client.name})
        load, unload = _points_of(c)
        if load is not None:
            loads.append(load)
        if unload is not None:
            unloads.append(unload)
        items.append({**_consignment(c, language), "order": c.order.number})
    loading = min(
        loads, key=lambda p: (p.window_from is None, p.window_from or _EPOCH), default=None
    )
    delivery = max(
        unloads, key=lambda p: (p.window_from is not None, p.window_from or _EPOCH), default=None
    )
    return {
        "number": trip.number,
        # price/price_words устарели (используйте carrier_price); оставлены для старых шаблонов
        "price": _money(price),
        "price_words": _words(price, currency, language),
        "carrier_price": _money(price),
        "carrier_price_words": _words(price, currency, language),
        "currency": currency,
        "vehicle_plate": trip.vehicle_plate,
        "trailer_plate": trip.trailer.plate if trip.trailer_id else "",
        "driver_name": trip.driver_name,
        "loading": _point(loading),
        "delivery": _point(delivery),
        "sender": _place_party(loads, loading),
        "consignee": _place_party(unloads, delivery),
        "orders": list(orders.values()),
        "consignments": items,
        "stops": _merged_stops(consignments, language),
        "legs": _legs(trip),
    }


def _place_party(points, point) -> dict:
    """Отправитель или получатель груза: место (компания), контакт и адрес из маршрута груза.

    Грузов несколько - названия через запятую; адрес - того места, что стоит в графе маршрута."""
    names = list(dict.fromkeys(p.place.strip() for p in points if p.place.strip()))
    where = [_str(point and point.city), _str(point and point.street)]
    return {
        "name": ", ".join(names),
        "address": ", ".join(x for x in where if x),
        "contact": _str(point and point.contact),
    }


def _own_carrier(trip) -> bool:
    """Груз везёт сама компания: перевозчика нет, а машина, водитель или «своя» уже указаны."""
    return (
        trip is not None
        and trip.carrier_id is None
        and bool(trip.own_transport or trip.vehicle_id or trip.driver_id or trip.vehicle_plate)
    )


def _company_as_carrier(company: dict) -> dict:
    """Наша компания в графе «Перевозчик» - теми же ключами, что и наёмный перевозчик."""
    return {
        **_party(None),
        **{k: company[k] for k in (
            "name", "full_name", "address", "bank", "iban", "bic", "inn", "okpo", "kpp", "ogrn",
            "signer_name", "signer_position",
        )},
        "full_name": company["full_name"] or company["name"],
        "working_name": company["name"],
        "bin_iin": company["bin"],
        "main_code": company["bin"],
        "main_code_label": _MAIN_CODE_LABELS["bin_iin"],
        "contact": {
            "name": company["signer_name"],
            "position": company["signer_position"],
            "phone": company["phone"],
            "email": company["email"],
        },
    }  # fmt: skip


def _vat_label(invoice, language: str) -> str:
    """«НДС (12%)», «Без НДС», а при разных ставках - сумма НДС по каждой."""
    word, without = ("ҚҚС", "ҚҚС-сыз") if language == "kk" else ("НДС", "Без НДС")
    if language == "en":
        word, without = "VAT", "No VAT"
    sums: dict[str, Decimal] = {}
    for item in invoice.items.select_related("vat_rate").order_by("id"):
        code = _code(item.vat_rate if item.vat_rate_id else invoice.vat_rate)
        sums[code] = sums.get(code, Decimal(0)) + (item.amount_net or 0)
    codes = [c for c in sums if c] or [_code(invoice.vat_rate)]
    if len(codes) == 1:
        return f"{word} ({codes[0]}%)" if codes[0].isdigit() else without
    parts = [
        f"{c}% - {_money((sums[c] * int(c) / 100).quantize(Decimal('0.01')))}"
        if c.isdigit()
        else f"{without.lower()} - {_money(sums[c])}"
        for c in codes
    ]
    return f"{word} ({'; '.join(parts)})"


def _invoice(invoice, language: str) -> dict:
    currency = _code(invoice.currency)
    items = [
        {
            "n": str(n),
            "title": item.title,
            "amount_net": _money(item.amount_net),
            "quantity": _qty(item.quantity),
            "unit": item.unit,
            # цена за единицу; у услуги заказа цены нет - показывается сумма позиции
            "price": _money(item.unit_price if item.unit_price is not None else item.amount_net),
            "vat_rate": _vat_percent(item.vat_rate)
            if item.vat_rate_id
            else _vat_percent(invoice.vat_rate),
        }
        for n, item in enumerate(invoice.items.select_related("vat_rate").order_by("id"), start=1)
    ]
    return {
        "number": invoice.number,
        "date": _date(invoice.issue_date),
        "due_date": _date(invoice.due_date),
        "currency": currency,
        "vat_rate": _vat_percent(invoice.vat_rate),
        "vat_label": _vat_label(invoice, language),
        "items": items,
        "net": _money(invoice.total_net),
        "vat": _money(invoice.total_vat),
        "gross": _money(invoice.total_gross),
        "gross_words": _words(invoice.total_gross, currency, language),
    }


def build_context(
    kind: str,
    *,
    client=None,
    order=None,
    trip=None,
    invoice=None,
    letter: dict | None = None,
    number: str,
    issue_date: date,
    language: str,
    currency: str = "",
) -> dict:
    """Контекст подстановки для вида документа; вызывается в контексте компании (RLS).

    currency - «валюта документа» (код); пусто - валюта заказа/рейса/счёта и счёт по умолчанию.
    Задана: банковские реквизиты юрлица и контрагентов - только счёта в этой валюте (нет счёта -
    пусто), суммы заказа и рейса пересчитываются по курсу компании (нет курса - остаются как есть).
    """
    if kind not in KINDS:
        raise ValueError(f"Неизвестный вид документа: {kind}")
    blocks = _KIND_BLOCKS[kind]
    if invoice is not None:  # суммы счёта не пересчитываются: реквизиты - в его же валюте
        currency = ""
    if invoice is not None and order is None:
        order = invoice.order
    ctx: dict = {
        "doc": {
            "number": number,
            "date": _date(issue_date),
            "date_long": date_long(issue_date, language),
        },
        "company": _company(order=order, invoice=invoice, trip=trip, currency=currency),
    }
    if "client" in blocks:
        owner = client or (order.client if order is not None else None)
        if invoice is not None and invoice.client_id:
            owner = invoice.client
        if currency:
            ctx["client"] = _party(owner, currency, strict=True)
        else:
            if invoice is not None:
                own = _code(invoice.currency)
            else:
                own = _code(order.currency) if order is not None else ""
            ctx["client"] = _party(owner, own)
    if "carrier" in blocks:
        ctx["carrier"] = _party(
            trip.carrier if trip is not None else None,
            currency or (_code(trip.currency) if trip is not None else ""),
            strict=bool(currency),
        )
        if kind == "cmr" and _own_carrier(trip):
            ctx["carrier"] = _company_as_carrier(ctx["company"])
    if "order" in blocks:
        ctx["order"] = _order(order, language, currency, issue_date)
    if "trip" in blocks:
        ctx["trip"] = (
            _trip(trip, language, currency, issue_date)
            if trip is not None
            else {
                **{
                    k: ""
                    for k in (
                        "number",
                        "price",
                        "price_words",
                        "carrier_price",
                        "carrier_price_words",
                        "currency",
                    )
                },
                **{k: "" for k in ("vehicle_plate", "trailer_plate", "driver_name")},
                "loading": _point(None),
                "delivery": _point(None),
                "sender": _place_party([], None),
                "consignee": _place_party([], None),
                "orders": [],
                "consignments": [],
                "stops": [],
                "legs": [],
            }
        )
    if "invoice" in blocks:
        ctx["invoice"] = (
            _invoice(invoice, language)
            if invoice is not None
            else {
                **{k: "" for k in ("number", "date", "due_date", "currency", "vat_rate", "vat_label")},
                **{k: "" for k in ("net", "vat", "gross", "gross_words")},
                "items": [],
            }
        )
    if "letter" in blocks:
        data = letter or {}
        ctx["letter"] = {k: _str(data.get(k)) for k in ("recipient", "subject", "body")}
    return ctx
