"""Счета: черновик, выставление, отмена, производные суммы и статус.

Правила - в спецификации 2026-11-01-finance-3a-design.md, раздел 4. Все изменяющие функции
вызываются внутри контекста компании (tenant_context) и работают в транзакции.
"""

import re
import uuid
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import DecimalField, OuterRef, Q, Subquery, Sum, Value
from django.db.models.functions import Coalesce

from apps.core.audit import services as audit
from apps.core.numbering.services import next_number
from apps.forwarding.finance_lines.models import OrderService, company_today
from apps.forwarding.models import Carrier, Client, Trip
from apps.forwarding.orders.models import Order

from . import fx, invoice_links, periods, shadow
from .errors import FinanceError
from .models import Invoice, InvoiceItem, Payment
from .money import HUNDRED, ZERO, quantize_money, to_kzt, vat_percent
from .rates import rate_on

CANCELLED_ORDER_CODE = "cancelled"
MAX_TOTAL = Decimal("999999999999.99")  # предел max_digits=14, decimal_places=2
LIGHT_FIELDS = (
    "due_date",
    "external_number",
    "comment",
    "language",
    "print_template",
    "no_stamps",
    "composed_by",
    "legal_entity",
)
# реквизиты печатной формы и условий; правятся у черновика (часть - и у выставленного счёта)
FORM_FIELDS = (
    "contract",
    "composed_by",
    "legal_entity",
    "language",
    "print_template",
    "delay_days",
    "price_mode",
    "no_stamps",
    "number",
    "issue_date",
)
DRAFT_FIELDS = (
    "party",
    "order",
    "trip",
    "currency",
    "vat_rate",
    "due_date",
    "external_number",
    "comment",
    *FORM_FIELDS,
)
# разбивка фрахта на два счёта: плечо до границы и после (доли в процентах, в сумме 100)
SPLITS = {"30_70": (30, 70), "50_50": (50, 50), "70_30": (70, 30)}  # запас, если справочника нет


def available_splits() -> dict[str, tuple[int, int]]:
    """Правила разбивки из справочника «Правила разбивки счёта» (код «30_70» - доли в процентах).

    Без корректных активных значений (справочник не заведён) - прежний набор SPLITS."""
    from apps.core.handbooks.models import HandbookValue

    result: dict[str, tuple[int, int]] = {}
    values = HandbookValue.objects.filter(handbook__code="invoice_split_rule", is_active=True)
    for value in values.order_by("order", "id"):
        match = re.fullmatch(r"(\d{1,2})_(\d{1,2})", value.code or "")
        if match and int(match[1]) > 0 and int(match[1]) + int(match[2]) == 100:
            result[value.code] = (int(match[1]), int(match[2]))
    return result or dict(SPLITS)


_MONEY = DecimalField(max_digits=18, decimal_places=2)


# --- проверки ------------------------------------------------------------------------


def _not_editable():
    return FinanceError("invoice_not_editable", "Выставленный счёт нельзя изменить")


def _order_ids_of_trip(trip: Trip) -> set[int]:
    return set(trip.consignments.values_list("order_id", flat=True))


def _check_header(direction, party, order, trip, currency):
    """Контрагент, заказ/рейс и валюта согласованы между собой."""
    if direction == "out":
        if not isinstance(party, Client):
            raise FinanceError("party_mismatch", "Счёт клиенту выставляется клиенту")
        if order is None:
            raise FinanceError("party_mismatch", "Укажите заказ счёта")
        if order.client_id != party.pk:
            raise FinanceError("party_mismatch", "Заказ принадлежит другому клиенту")
    else:
        if not isinstance(party, Carrier):
            raise FinanceError("party_mismatch", "Счёт от перевозчика принимается от перевозчика")
        if trip is None and order is None:
            raise FinanceError("party_mismatch", "Укажите рейс или заказ счёта")
        if trip is not None and trip.carrier_id != party.pk:
            raise FinanceError("party_mismatch", "Рейс выполняет другой перевозчик")
    if order is not None and order.currency_id != currency.pk:
        raise FinanceError("currency_mismatch", "Валюта счёта должна совпадать с валютой заказа")
    if trip is not None and trip.currency_id != currency.pk:
        raise FinanceError("currency_mismatch", "Валюта счёта должна совпадать с валютой рейса")


def _check_form(direction, party, contract, number, exclude: Invoice | None = None):
    """Договор принадлежит контрагенту счёта; вручную заданный номер не занят."""
    if contract is not None:
        owner = contract.client_id if direction == "out" else contract.carrier_id
        if owner != party.pk:
            raise FinanceError("party_mismatch", "Договор принадлежит другому контрагенту")
    if number:
        busy = Invoice.all_objects.filter(direction=direction, number=number)
        if exclude is not None:
            busy = busy.exclude(pk=exclude.pk)
        if busy.exists():
            raise FinanceError("number_taken", "Счёт с таким номером уже есть", status_code=409)


def _check_items(
    invoice_like: dict,
    items: list[dict],
    exclude: Invoice | None,
    currency,
    split_group: str = "",
):
    """Строки принадлежат заказу (рейса), заказ доступен, строка не в другом активном счёте."""
    direction, order, trip = invoice_like["direction"], invoice_like["order"], invoice_like["trip"]
    allowed = {order.pk} if order is not None else _order_ids_of_trip(trip)
    items = [it for it in items if it.get("line") is not None]  # ручные позиции без строки заказа
    ids = [it["line"].pk for it in items]
    if len(set(ids)) != len(ids):
        raise FinanceError("item_already_invoiced", "Строка заказа указана в счёте дважды")
    lines = {
        ln.pk: ln
        for ln in OrderService.objects.select_for_update(of=("self",))
        .select_related("order__status")
        .filter(pk__in=ids)
        .order_by("pk")
    }
    for item in items:
        line = lines.get(item["line"].pk)
        if line is None or line.order_id not in allowed:
            raise FinanceError("party_mismatch", "Строка не относится к заказу счёта")
        if line.order.deleted_at is not None or line.order.status.code == CANCELLED_ORDER_CODE:
            raise FinanceError("line_unavailable", "Заказ удалён или отменён")
        if line.order.currency_id != currency.pk:
            raise FinanceError(
                "currency_mismatch", "Валюта счёта должна совпадать с валютой заказа строки"
            )
    busy = InvoiceItem.objects.filter(
        line_id__in=ids,
        invoice__direction=direction,
        invoice__deleted_at__isnull=True,
    ).exclude(invoice__status="cancelled")
    if exclude is not None:
        busy = busy.exclude(invoice=exclude)
    if split_group:  # части одной разбивки делят строки фрахта между собой
        busy = busy.exclude(invoice__split_group=split_group)
    whole = busy.filter(invoice__split_group="")
    if whole.exists() or (busy.exists() and not _parts_fit(items, lines, busy, direction)):
        raise FinanceError("item_already_invoiced", "Строка заказа уже включена в другой счёт")


def _parts_fit(items, lines, busy, direction) -> bool:
    """Часть разбивки 30/70 отменили: на невыставленный остаток строки можно сделать новый счёт."""
    used: dict[int, Decimal] = {}
    for line_id, amount in busy.values_list("line_id", "amount_net"):
        used[line_id] = used.get(line_id, ZERO) + amount
    for item in items:
        line = lines[item["line"].pk]
        if line.pk not in used:
            continue
        limit = line.income if direction == "out" else line.expense
        if used[line.pk] + (item.get("amount_net") or limit) > limit:
            return False
    return True


def _totals(items: list, vat_rate):
    """(без НДС, НДС, всего) по позициям; сумма выше предела хранения - ошибка 400, не 500.

    НДС считается от суммы позиций каждой ставки (у позиции может быть своя ставка, иначе - ставка
    счёта): при единой ставке это НДС от общей суммы, как и раньше. Позиции, введённые «с НДС»
    (amount_gross), складываются как введены, а НДС выделяется из их суммы: итог не расходится
    с договорённостью на копейку."""
    default = vat_percent(vat_rate)
    groups: dict[Decimal, Decimal] = defaultdict(lambda: ZERO)
    gross_groups: dict[Decimal, Decimal] = defaultdict(lambda: ZERO)
    for it in items:
        own = it.get("vat_rate")
        percent = vat_percent(own) if own is not None else default
        if it.get("amount_gross") is not None:
            gross_groups[percent] += Decimal(it["amount_gross"])
        else:
            groups[percent] += Decimal(it["amount_net"])
    net = quantize_money(sum(groups.values(), ZERO))
    vat = sum(
        (
            quantize_money(quantize_money(amount) * percent / HUNDRED)
            for percent, amount in groups.items()
        ),
        ZERO,
    )
    for percent, amount in gross_groups.items():
        inside = quantize_money(amount * percent / (HUNDRED + percent))
        vat += inside
        net += quantize_money(amount) - inside
    gross = net + vat
    if gross > MAX_TOTAL:
        raise FinanceError("amount_too_large", "Сумма счёта слишком велика")
    return net, vat, gross


def _settle_gross(items: list[dict], vat_rate, price_mode: str) -> list[dict]:
    """Сумма без НДС у позиций «с НДС» всегда выводится сервером из суммы с НДС и текущей ставки;
    при цене «без НДС» сумма с НДС не хранится."""
    out = []
    for it in items:
        gross = it.get("amount_gross") if price_mode == "gross" else None
        it = {**it, "amount_gross": gross}
        if gross is not None:
            own = it.get("vat_rate")
            percent = vat_percent(own if own is not None else vat_rate)
            it["amount_net"] = quantize_money(Decimal(gross) * HUNDRED / (HUNDRED + percent))
        out.append(it)
    return out


def _item_dicts(invoice: Invoice) -> list[dict]:
    """Позиции счёта в виде, который понимают проверки, итоги и запись."""
    return [
        {
            "title": i.title,
            "amount_net": i.amount_net,
            "amount_gross": i.amount_gross,
            "line": i.line,
            "quantity": i.quantity,
            "unit": i.unit,
            "unit_price": i.unit_price,
            "vat_rate": i.vat_rate,
        }
        for i in invoice.items.select_related("line", "vat_rate")
    ]


def _check_manual(items: list[dict]) -> None:
    """Ручная позиция (без строки заказа): название, количество > 0 и сумма заданы."""
    for n, it in enumerate(items, start=1):
        if it.get("line") is not None:
            continue
        if not str(it.get("title", "")).strip():
            raise FinanceError("item_invalid", f"Позиция {n}: укажите название")
        if Decimal(it.get("quantity", 1)) <= 0:
            raise FinanceError("item_invalid", f"Позиция {n}: количество должно быть больше нуля")
        if it.get("amount_net") is None:
            raise FinanceError("item_invalid", f"Позиция {n}: укажите цену или сумму")


def _write_items(invoice: Invoice, items: list[dict]):
    InvoiceItem.objects.filter(invoice=invoice).delete()
    InvoiceItem.objects.bulk_create(
        InvoiceItem(
            company_id=invoice.company_id,
            invoice=invoice,
            title=it["title"],
            amount_net=it["amount_net"],
            amount_gross=it.get("amount_gross"),
            line_id=it["line"].pk if it.get("line") is not None else None,
            trip=invoice.trip,
            quantity=it.get("quantity", 1),
            unit=it.get("unit", ""),
            unit_price=it.get("unit_price"),
            vat_rate=it.get("vat_rate"),
        )
        for it in items
    )


# --- черновик ------------------------------------------------------------------------


@transaction.atomic
def create_draft(
    *,
    direction,
    party,
    order=None,
    trip=None,
    currency,
    vat_rate,
    due_date=None,
    external_number="",
    comment="",
    items,
    user,
    split_group="",
    split_part=None,
    **form,
) -> Invoice:
    """Создаёт черновик счёта; party - Client (out) или Carrier (in).

    form - реквизиты формы (FORM_FIELDS): договор, «Составил», исполнитель, язык, дни отсрочки,
    тип расчёта цены, «без печатей», ручной номер, дата выставления."""
    unknown = set(form) - set(FORM_FIELDS)
    if unknown:
        raise ValueError(f"Недопустимые поля счёта: {sorted(unknown)}")
    items = _settle_gross(items, vat_rate, form.get("price_mode", "net"))
    _check_header(direction, party, order, trip, currency)
    _check_form(direction, party, form.get("contract"), form.get("number", ""))
    _check_manual(items)
    _check_items(
        {"direction": direction, "order": order, "trip": trip},
        items,
        None,
        currency,
        split_group,
    )
    _totals(items, vat_rate)
    invoice = Invoice.objects.create(
        direction=direction,
        client=party if direction == "out" else None,
        carrier=party if direction == "in" else None,
        order=order,
        trip=trip,
        currency=currency,
        vat_rate=vat_rate,
        due_date=due_date,
        external_number=external_number,
        comment=comment,
        created_by=user,
        split_group=split_group,
        split_part=split_part,
        **form,
    )
    _write_items(invoice, items)
    return invoice


def _split_amounts(amount: Decimal, shares: tuple[int, int]) -> tuple[Decimal, Decimal]:
    """Делит сумму позиции по долям; остаток копеек уходит во вторую часть: сумма не меняется."""
    first = quantize_money(amount * shares[0] / 100)
    return first, amount - first


@transaction.atomic
def create_split(*, split: str, suffixes=("", ""), items, **kwargs) -> list[Invoice]:
    """Разбивка фрахта на два счёта (30/70, 50/50, 70/30): каждая позиция делится по долям,
    части связаны общим split_group; обе - черновики, выставляются по отдельности."""
    splits = available_splits()
    if split not in splits:
        raise FinanceError("split_invalid", "Неизвестная разбивка счёта")
    shares = splits[split]
    group = uuid.uuid4().hex
    parts: list[Invoice] = []
    for n in (0, 1):
        part_items = []
        for it in items:
            amount = _split_amounts(it["amount_net"], shares)[n]
            suffix = f" ({suffixes[n]})" if suffixes[n] else ""
            part = {**it, "amount_net": amount, "title": f"{it['title']}{suffix}"[:255]}
            if it.get("amount_gross") is not None:
                part["amount_gross"] = _split_amounts(it["amount_gross"], shares)[n]
            quantity = Decimal(it.get("quantity", 1))
            if it.get("line") is None and it.get("unit_price") is not None and quantity > 0:
                part["unit_price"] = (amount / quantity).quantize(Decimal("0.0001"))
            part_items.append(part)
        parts.append(create_draft(items=part_items, split_group=group, split_part=n + 1, **kwargs))
    return parts


def _party(invoice: Invoice):
    return invoice.client if invoice.direction == "out" else invoice.carrier


@transaction.atomic
def update_draft(invoice: Invoice, *, items=None, **fields) -> Invoice:
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if invoice.status != "draft":
        raise _not_editable()
    unknown = set(fields) - set(DRAFT_FIELDS)
    if unknown:
        raise ValueError(f"Недопустимые поля черновика: {sorted(unknown)}")
    party = fields.pop("party", None) or _party(invoice)
    for name, value in fields.items():
        setattr(invoice, name, value)
    if party is not None:
        invoice.client = party if invoice.direction == "out" else None
        invoice.carrier = party if invoice.direction == "in" else None
    _check_header(invoice.direction, party, invoice.order, invoice.trip, invoice.currency)
    _check_form(invoice.direction, party, invoice.contract, invoice.number, exclude=invoice)
    if items is None:
        items = _item_dicts(invoice)
    items = _settle_gross(items, invoice.vat_rate, invoice.price_mode)
    _check_manual(items)
    _check_items(
        {"direction": invoice.direction, "order": invoice.order, "trip": invoice.trip},
        items,
        invoice,
        invoice.currency,
        invoice.split_group,
    )
    _totals(items, invoice.vat_rate)
    invoice.save()
    _write_items(invoice, items)
    return invoice


@transaction.atomic
def update_issued(invoice: Invoice, **fields) -> Invoice:
    """У выставленного счёта правятся только срок оплаты, внешний номер и комментарий."""
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if invoice.status != "issued":
        raise _not_editable()
    if set(fields) - set(LIGHT_FIELDS):
        raise _not_editable()
    for name, value in fields.items():
        setattr(invoice, name, value)
    invoice.save(update_fields=[*fields, "updated_at"])
    return invoice


# поля выставленного счёта, меняющие деньги: правка допустима, пока по счёту нет оплат
STRUCTURAL_FIELDS = ("currency", "vat_rate", "issue_date", "delay_days", "price_mode", "contract")


def _money_key(it: dict) -> tuple:
    """Всё, что влияет на деньги позиции (название и единица сюда не входят)."""
    line = it.get("line")
    vat = it.get("vat_rate")
    return (
        line.pk if line is not None else None,
        Decimal(it["amount_net"]),
        it.get("amount_gross"),
        Decimal(it.get("quantity", 1)),
        it.get("unit_price"),
        vat.pk if vat is not None else None,
    )


def _items_audit(items: list[dict]) -> list[str]:
    return [
        f"{it['title']} | {it.get('quantity', 1)} x {it.get('unit_price') or '-'}"
        f" = {it['amount_net']} (строка {it['line'].pk if it.get('line') is not None else '-'})"
        for it in items
    ]


@transaction.atomic
def edit_issued(
    invoice: Invoice,
    *,
    user,
    items=None,
    can_override: bool = False,
    override_reason: str | None = None,
    perms=(),
    adjust_reason: str | None = None,
    **fields,
) -> Invoice:
    """Полная правка выставленного счёта (как в TransPRO): позиции, ставка НДС, дата, дни
    отсрочки, тип цены, договор и реквизиты печати. Номер, контрагент, заказ и рейс остаются.

    Безопасность: нельзя в закрытом периоде (если нет права корректировки - по старой и новой
    дате); при наличии оплат правятся только названия позиций (суммы - после удаления оплат);
    позиции, связанные с доходом/расходом новой модели, - только названия. Суммы, срок оплаты и
    курс пересчитываются, каждое изменение пишется в аудит (старое и новое значение)."""
    unknown = set(fields) - set(LIGHT_FIELDS) - set(STRUCTURAL_FIELDS)
    if unknown:
        raise _not_editable()
    invoice = (
        Invoice.objects.select_for_update(of=("self",))
        .select_related("currency", "vat_rate", "client", "order", "trip", "contract")
        .get(pk=invoice.pk)
    )
    if invoice.status != "issued":
        raise _not_editable()
    for name in STRUCTURAL_FIELDS:  # неизменённое значение (форма шлёт всё) правкой не считается
        if name in fields and fields[name] == getattr(invoice, name):
            del fields[name]
    old_items = _item_dicts(invoice)
    new_items = _settle_gross(
        old_items if items is None else items,
        fields.get("vat_rate") or invoice.vat_rate,
        fields.get("price_mode", invoice.price_mode),
    )
    structural = (
        set(fields) & set(STRUCTURAL_FIELDS)
        or items is not None
        and [_money_key(i) for i in new_items] != [_money_key(i) for i in old_items]
    )
    titles_only = items is not None and not structural
    if structural or titles_only:
        periods.assert_finance_writable(invoice.company_id)
    old = audit.snapshot(invoice)
    changes: dict = {}
    adjusted = False
    if structural:
        if Payment.objects.filter(invoice=invoice).exists():
            raise FinanceError(
                "invoice_has_payments",
                "По счёту есть оплаты: можно править только названия позиций и реквизиты печати. "
                "Чтобы изменить суммы, сначала удалите оплаты",
            )
        linked = InvoiceItem.objects.filter(invoice=invoice, income__isnull=False).exists()
        if not linked and invoice.direction == "in":
            from .models import ExpenseInvoiceAllocation

            linked = ExpenseInvoiceAllocation.objects.filter(invoice_item__invoice=invoice).exists()
        if linked:
            raise FinanceError(
                "invoice_linked",
                "Позиции счёта связаны с доходом или расходом: можно править только названия",
            )
        _check_manual(new_items)
        for name, value in fields.items():
            setattr(invoice, name, value)
        if invoice.direction == "out":
            invoice.order = Order.all_objects.select_for_update().get(pk=invoice.order_id)
        _check_header(invoice.direction, _party(invoice), invoice.order, invoice.trip, invoice.currency)
        _check_form(invoice.direction, _party(invoice), invoice.contract, "")
        _check_items(
            {"direction": invoice.direction, "order": invoice.order, "trip": invoice.trip},
            new_items,
            invoice,
            invoice.currency,
            invoice.split_group,
        )
        new_date = fields.get("issue_date") or invoice.issue_date
        for day in {old["issue_date"], new_date}:
            if day is not None:
                adjusted |= periods.check_system_date(invoice.company_id, day, perms, adjust_reason)
        net, vat, gross = _totals(new_items, invoice.vat_rate)
        rate = invoice.rate_to_kzt
        if new_date != old["issue_date"] or invoice.currency_id != old["currency_id"]:
            rate = rate_on(invoice.currency, new_date)
            invoice.rate_to_kzt = rate
            for key, value in fx.base_rate_snapshot(invoice.company, invoice.currency, new_date).items():
                setattr(invoice, key, value)
        invoice.issue_date = new_date
        if invoice.direction == "out":
            service_net = sum((i["amount_net"] for i in new_items if i["line"] is not None), ZERO)
            if _active_out_net(invoice.order, invoice) + service_net > _order_income(invoice.order):
                raise FinanceError(
                    "invoice_exceeds_order_income", "Сумма счетов превышает доход заказа"
                )
            client = Client.objects.select_for_update().get(pk=invoice.client_id)
            grown = to_kzt(gross, rate) - to_kzt(old["total_gross"], old["rate_to_kzt"] or rate)
            if (
                client.credit_limit
                and grown > 0
                and client_debt_kzt(client) + grown > client.credit_limit
            ):
                reason = (override_reason or "").strip()
                if not (can_override and reason):
                    raise FinanceError("credit_limit_exceeded", "Превышен кредитный лимит клиента")
                changes["credit_limit_override"] = reason
        if "due_date" not in fields:  # срок оплаты следует за датой и днями отсрочки
            if invoice.delay_days is not None and (
                "delay_days" in fields or new_date != old["issue_date"]
            ):
                invoice.due_date = new_date + timedelta(days=invoice.delay_days)
            elif old["issue_date"] and new_date != old["issue_date"] and old["due_date"]:
                invoice.due_date = old["due_date"] + (new_date - old["issue_date"])
        invoice.total_net, invoice.total_vat, invoice.total_gross = net, vat, gross
    else:
        for name, value in fields.items():
            setattr(invoice, name, value)
    invoice.save()
    if (items is not None or structural) and (structural or _items_audit(new_items) != _items_audit(old_items)):
        _write_items(invoice, new_items)
        changes["items"] = [_items_audit(old_items), _items_audit(new_items)]
    new = audit.snapshot(invoice)
    changes.update({k: v for k, v in audit.diff(old, new).items() if k != "updated_at"})
    if adjusted:
        changes.update(
            periods.adjustment_changes(
                adjust_reason, {"total_gross": str(old["total_gross"])}, {"total_gross": str(new["total_gross"])}
            )
        )
    if changes:
        audit.log("update", invoice, user, changes)
        shadow.mirror_invoice(invoice, "invoice_edit")
    return invoice


@transaction.atomic
def delete_draft(invoice: Invoice) -> None:
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if invoice.status != "draft":
        raise _not_editable()
    invoice.hard_delete()  # черновик без оплат: позиции каскадом, строки заказа освобождаются


# --- выставление и отмена ---------------------------------------------------------------


def _order_income(order: Order) -> Decimal:
    # engine='new': Σ Income заказа; иначе прежний расчёт по строкам (invoice_links)
    return invoice_links.order_income_total(order)


def _active_out_net(order: Order, exclude: Invoice) -> Decimal:
    """Сумма позиций-услуг заказа в выставленных счетах (без ручных позиций)."""
    total = (
        InvoiceItem.objects.filter(
            invoice__order=order,
            invoice__direction="out",
            invoice__status="issued",
            invoice__deleted_at__isnull=True,
        )
        .filter(Q(line__isnull=False) | Q(income__isnull=False))
        .exclude(invoice=exclude)
        .aggregate(t=Sum("amount_net"))["t"]
    )
    return total or ZERO


def over_trip_price(invoice: Invoice) -> dict | None:
    """{price, total} без НДС, если выставленные счета перевозчика по рейсу вместе с этим больше
    цены рейса; None - укладываются, цены нет или счёт не от перевозчика."""
    trip = invoice.trip
    if invoice.direction != "in" or trip is None or invoice.status == "cancelled":
        return None
    price = trip.carrier_price
    if not price:
        return None
    others = (
        Invoice.objects.filter(trip=trip, direction="in", status="issued")
        .exclude(pk=invoice.pk).aggregate(t=Sum("total_net"))["t"]
    )  # fmt: skip
    draft = invoice.status == "draft"  # итоги черновика ещё не записаны: считаем по позициям
    own = sum((i.amount_net for i in invoice.items.all()), ZERO) if draft else invoice.total_net
    total = (others or ZERO) + own
    return {"price": price, "total": total} if total > price else None


def client_debt_kzt(client: Client) -> Decimal:
    """Долг клиента в тенге: остатки выставленных счетов по курсу счёта."""
    paid = Coalesce(
        Subquery(
            Payment.objects.filter(invoice=OuterRef("pk"))
            .order_by()
            .values("invoice")
            .annotate(s=Sum("amount"))
            .values("s"),
            output_field=_MONEY,
        ),
        Value(ZERO),
        output_field=_MONEY,
    )
    debt = Decimal("0")
    for gross, paid_amount, rate in (
        Invoice.objects.filter(client=client, direction="out", status="issued")
        .annotate(paid=paid)
        .values_list("total_gross", "paid", "rate_to_kzt")
    ):
        debt += to_kzt(gross - paid_amount, rate)
    return debt


@transaction.atomic
def issue(
    invoice: Invoice,
    *,
    user,
    issue_date: date | None = None,
    can_override: bool = False,
    override_reason: str | None = None,
    perms=(),
    adjust_reason: str | None = None,
) -> Invoice:
    invoice = (
        Invoice.objects.select_for_update(of=("self",))
        .select_related("currency", "vat_rate", "client", "order", "trip")
        .get(pk=invoice.pk)
    )
    if invoice.status != "draft":
        raise _not_editable()
    periods.assert_finance_writable(invoice.company_id)
    items = _item_dicts(invoice)
    if not items:
        raise FinanceError("invoice_empty", "В счёте нет позиций")
    if invoice.direction == "out":
        # заказ блокируется ДО подсчёта выставленных сумм: параллельные счета заказа выстраиваются
        # в очередь и не превысят его доход вдвоём
        invoice.order = Order.all_objects.select_for_update().get(pk=invoice.order_id)
    # к моменту выставления заказ, клиент и строки могли измениться
    _check_header(invoice.direction, _party(invoice), invoice.order, invoice.trip, invoice.currency)
    _check_items(
        {"direction": invoice.direction, "order": invoice.order, "trip": invoice.trip},
        items,
        invoice,
        invoice.currency,
        invoice.split_group,
    )
    issue_date = issue_date or invoice.issue_date or company_today(invoice.company_id)
    adjusted = periods.check_system_date(invoice.company_id, issue_date, perms, adjust_reason)
    rate = rate_on(invoice.currency, issue_date)
    net, vat, gross = _totals(items, invoice.vat_rate)
    override_used = None
    if invoice.direction == "out":
        order = invoice.order
        # ручные позиции (без услуги заказа) доход заказа не расходуют и в проверке не участвуют
        service_net = sum((i["amount_net"] for i in items if i["line"] is not None), ZERO)
        if _active_out_net(order, invoice) + service_net > _order_income(order):
            raise FinanceError(
                "invoice_exceeds_order_income", "Сумма счетов превышает доход заказа"
            )
        client = Client.objects.select_for_update().get(pk=invoice.client_id)
        if (
            client.credit_limit
            and client_debt_kzt(client) + to_kzt(gross, rate) > client.credit_limit
        ):
            reason = (override_reason or "").strip()
            if not (can_override and reason):
                raise FinanceError("credit_limit_exceeded", "Превышен кредитный лимит клиента")
            override_used = reason
    if not invoice.number:  # номер, заданный вручную в форме, сохраняется
        invoice.number = next_number("invoice_out" if invoice.direction == "out" else "invoice_in")
    # черновик полежал, а дата счёта - сегодняшняя: срок считается от неё, а не от дня черновика
    if invoice.issue_date != issue_date and invoice.delay_days is not None:
        invoice.due_date = None
    if invoice.due_date is None:
        days = invoice.delay_days
        if days is None:
            days = invoice.order.payment_delay_days if invoice.order_id else None
        if days is None:  # в счёте и заказе пусто - отсрочка из карточки клиента или перевозчика
            days = getattr(_party(invoice), "payment_delay_days", None)
        invoice.due_date = issue_date + timedelta(days=days or 0)
    invoice.issue_date, invoice.rate_to_kzt = issue_date, rate
    for key, value in fx.base_rate_snapshot(
        invoice.company, invoice.currency, issue_date
    ).items():  # снимок к базовой валюте (1.4.14): один раз, при выставлении
        setattr(invoice, key, value)
    invoice.total_net, invoice.total_vat, invoice.total_gross = net, vat, gross
    invoice.status = "issued"
    invoice.save()
    changes = {"status": ["draft", "issued"], "number": ["", invoice.number]}
    if override_used:
        changes["credit_limit_override"] = override_used
    if adjusted:
        changes.update(
            periods.adjustment_changes(
                adjust_reason,
                None,
                {"issue_date": issue_date.isoformat(), "number": invoice.number},
            )
        )
    audit.log("update", invoice, user, changes)
    shadow.mirror_invoice(invoice, "invoice_issue")  # связи с перенесёнными строками (shadow)
    return invoice


@transaction.atomic
def cancel(invoice: Invoice, *, user, perms=(), adjust_reason: str | None = None) -> Invoice:
    invoice_links.lock_for_cancel(invoice.pk)  # Income/Expense блокируются до счёта
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if invoice.status != "issued":
        raise _not_editable()
    periods.assert_finance_writable(invoice.company_id)
    adjusted = False
    if invoice.issue_date is not None:  # отмена выставленного счёта - по дате выставления
        adjusted = periods.check_system_date(
            invoice.company_id, invoice.issue_date, perms, adjust_reason
        )
    if Payment.objects.filter(invoice=invoice).exists():
        raise FinanceError("invoice_has_payments", "По счёту есть оплаты: сначала удалите их")
    invoice.status = "cancelled"
    invoice.save(update_fields=["status", "updated_at"])
    # строки освобождаются (можно удалить или выставить заново); название и сумма остаются
    InvoiceItem.objects.filter(invoice=invoice).update(line=None)
    changes = {"status": ["issued", "cancelled"]}
    changes.update(invoice_links.release_on_cancel(invoice, user))
    if adjusted:
        changes.update(
            periods.adjustment_changes(adjust_reason, {"status": "issued"}, {"status": "cancelled"})
        )
    audit.log("update", invoice, user, changes)
    return invoice


# --- производные значения ---------------------------------------------------------------


def paid_amount(invoice: Invoice) -> Decimal:
    return Payment.objects.filter(invoice=invoice).aggregate(t=Sum("amount"))["t"] or ZERO


def balance(invoice: Invoice, paid: Decimal | None = None) -> Decimal:
    return invoice.total_gross - (paid_amount(invoice) if paid is None else paid)


def annotate_paid(queryset):
    """Добавляет счетам paid (сумма неудалённых оплат) подзапросом - без N+1."""
    per_invoice = (
        Payment.objects.filter(invoice=OuterRef("pk"))
        .order_by()
        .values("invoice")
        .annotate(s=Sum("amount"))
        .values("s")
    )
    return queryset.annotate(
        paid=Coalesce(Subquery(per_invoice, output_field=_MONEY), Value(ZERO), output_field=_MONEY)
    )


def display_status(invoice: Invoice, today: date | None, paid: Decimal | None = None) -> str:
    """draft | cancelled | paid | partial | overdue | issued (просрочка - по сегодняшней дате
    в часовом поясе компании, если today не передана)."""
    if invoice.status in ("draft", "cancelled"):
        return invoice.status
    paid = getattr(invoice, "paid", None) if paid is None else paid
    paid = paid_amount(invoice) if paid is None else paid
    remaining = invoice.total_gross - paid
    if remaining <= 0:
        return "paid"
    today = today or company_today(invoice.company_id)
    if invoice.due_date and invoice.due_date < today:
        return "overdue"
    return "partial" if paid > 0 else "issued"
