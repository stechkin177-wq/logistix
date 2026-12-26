from decimal import Decimal

from rest_framework import serializers

from apps.core.handbooks.models import HandbookValue
from apps.core.models import LegalEntity
from apps.core.visibility import restrict
from apps.forwarding.fields import CompanyUserField
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.models import Carrier, Client, Contract, Trip
from apps.forwarding.orders.models import Order

from .. import invoices as svc
from ..models import Invoice, Payment
from ..money import quantize_money
from ..payments import payment_fx_difference


def _empty(model):
    """Пустой queryset без контекста компании: настоящий строится лениво в get_queryset."""
    return model._base_manager.none()


class HandbookField(serializers.PrimaryKeyRelatedField):
    """Значение справочника компании заданного кода (активное)."""

    def __init__(self, code, **kwargs):
        self.code = code
        super().__init__(queryset=_empty(HandbookValue), **kwargs)

    def get_queryset(self):
        return HandbookValue.objects.filter(handbook__code=self.code, is_active=True)


class TenantRefField(serializers.PrimaryKeyRelatedField):
    """Ссылка на запись компании: queryset строится лениво, внутри контекста компании."""

    def __init__(self, model, **kwargs):
        self.model = model
        super().__init__(queryset=_empty(model), **kwargs)

    def get_queryset(self):
        request = self.context.get("request")
        return restrict(self.model.objects.all(), getattr(request, "membership", None))


class ItemSerializer(serializers.Serializer):
    """Позиция счёта: услуга заказа (line) либо ручная строка без услуги (line не задан).

    У ручной строки: название, количество, единица, цена за единицу без НДС (unit_price) и
    необязательная своя ставка НДС; сумма без НДС берётся из amount_net или считается как
    количество * цена."""

    title = serializers.CharField(max_length=255)
    amount_net = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=0, required=False
    )
    # сумма, введённая «с НДС» (price_mode = gross): главная, сумма без НДС выводится из неё
    amount_gross = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=0, required=False, allow_null=True
    )
    line = TenantRefField(OrderService, required=False, allow_null=True)
    quantity = serializers.DecimalField(
        max_digits=14, decimal_places=3, min_value=Decimal("0.001"), required=False
    )
    unit = serializers.CharField(max_length=32, required=False, allow_blank=True)
    unit_price = serializers.DecimalField(
        max_digits=14, decimal_places=4, min_value=0, required=False, allow_null=True
    )
    vat_rate = HandbookField("vat_rate", required=False, allow_null=True)

    def validate_title(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Название не может быть пустым")
        return value

    def validate(self, attrs):
        if attrs.get("amount_gross") is not None:
            attrs.setdefault("amount_net", attrs["amount_gross"])  # точную считает сервис
        if attrs.get("line") is not None:  # услуга заказа: сумма обязательна, остального нет
            if "amount_net" not in attrs:
                raise serializers.ValidationError({"amount_net": "Обязательное поле"})
            for key in ("quantity", "unit", "unit_price"):
                attrs.pop(key, None)
            return attrs
        attrs["line"] = None
        quantity = attrs.setdefault("quantity", Decimal("1"))
        price = attrs.get("unit_price")
        if "amount_net" not in attrs:
            if price is None:
                raise serializers.ValidationError({"amount_net": "Укажите цену или сумму"})
            attrs["amount_net"] = quantize_money(quantity * price)
        return attrs


class PrintTemplateField(serializers.PrimaryKeyRelatedField):
    """Шаблон печатной формы счёта: видимый шаблон вида «счёт на оплату» этой компании."""

    def __init__(self, **kwargs):
        from apps.documents.models import DocumentTemplate

        super().__init__(queryset=DocumentTemplate._base_manager.none(), **kwargs)

    def get_queryset(self):
        from apps.documents.models import DocumentTemplate

        return DocumentTemplate.objects.filter(
            kind="invoice_print", hidden_at__isnull=True, current_version__isnull=False
        )


class InvoiceWriteSerializer(serializers.Serializer):
    direction = serializers.ChoiceField(choices=["out", "in"], required=False)
    party = serializers.IntegerField(required=False)
    order = TenantRefField(Order, required=False, allow_null=True)
    trip = TenantRefField(Trip, required=False, allow_null=True)
    currency = HandbookField("currency", required=False)
    vat_rate = HandbookField("vat_rate", required=False)
    due_date = serializers.DateField(required=False, allow_null=True)
    external_number = serializers.CharField(max_length=128, required=False, allow_blank=True)
    comment = serializers.CharField(required=False, allow_blank=True)
    items = ItemSerializer(many=True, required=False)
    # реквизиты формы «Новый счёт»
    contract = TenantRefField(Contract, required=False, allow_null=True)
    composed_by = CompanyUserField(required=False, allow_null=True)
    legal_entity = TenantRefField(LegalEntity, required=False, allow_null=True)
    language = serializers.ChoiceField(
        choices=[c for c, _ in Invoice.LANGUAGES], required=False, allow_blank=True
    )
    print_template = PrintTemplateField(required=False, allow_null=True)
    delay_days = serializers.IntegerField(
        min_value=0, max_value=3650, required=False, allow_null=True
    )
    price_mode = serializers.ChoiceField(
        choices=[m for m, _ in Invoice.PRICE_MODES], required=False
    )
    no_stamps = serializers.BooleanField(required=False)
    number = serializers.CharField(max_length=64, required=False, allow_blank=True)
    issue_date = serializers.DateField(required=False, allow_null=True)
    # разбивка фрахта на два счёта (только при создании) и подписи частей
    split = serializers.CharField(max_length=16, required=False)  # допустимость - в create_split
    split_suffixes = serializers.ListField(
        child=serializers.CharField(max_length=60, allow_blank=True),
        required=False,
        min_length=2,
        max_length=2,
    )

    def validate(self, attrs):
        creating = self.instance is None
        if creating:
            missing = [f for f in ("direction", "party", "currency", "vat_rate") if f not in attrs]
            if missing:
                raise serializers.ValidationError({f: "Обязательное поле" for f in missing})
        direction = attrs.get("direction") or (self.instance.direction if self.instance else None)
        if (
            self.instance is not None
            and attrs.get("direction", direction) != self.instance.direction
        ):
            raise serializers.ValidationError({"direction": "Направление счёта изменить нельзя"})
        if "party" in attrs:
            model = Client if direction == "out" else Carrier
            party = model.objects.filter(pk=attrs["party"]).first()
            if party is None:
                raise serializers.ValidationError({"party": "Контрагент не найден"})
            attrs["party"] = party
        return attrs


class PaymentWriteSerializer(serializers.Serializer):
    date = serializers.DateField()
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    method = serializers.ChoiceField(choices=[m for m, _ in Payment.METHODS], default="bank")
    rate = serializers.DecimalField(
        max_digits=18, decimal_places=6, min_value=Decimal("0.000001"), required=False
    )
    rate_date = serializers.DateField(required=False, allow_null=True)
    payment_ref = serializers.CharField(max_length=128, required=False, allow_blank=True)
    comment = serializers.CharField(required=False, allow_blank=True)


def _ref(obj, *attrs):
    return None if obj is None else {"id": obj.pk, **{a: getattr(obj, a) for a in attrs}}


def money(value):
    return format(value, "f")


def _qty(value):
    """Количество и цена за единицу без хвостовых нулей: 2.000 -> «2», 12.5000 -> «12.5»."""
    text = format(value, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def jsonable(value):
    """Decimal -> строка, date -> ISO, вложенные словари и списки (ответы 1.4.14)."""
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, dict):
        return {k: jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(v) for v in value]
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value


def excluded_data(excluded: dict | None) -> dict | None:
    """Исключённое из итогов базовой валюты (число и суммы в исходной валюте); None, если пусто."""
    if not excluded or not excluded.get("count"):
        return None
    out = {"is_partial": True, "count": excluded["count"], "orders": excluded["orders"]}
    for kind in ("prior_base", "no_rate"):
        part = excluded[kind]
        out[kind] = {
            "count": part["count"],
            "by_currency": {
                code: {k: money(v) for k, v in row.items()}
                for code, row in sorted(part["by_currency"].items())
            },
        }
    return out


def over_trip_data(invoice: Invoice) -> dict | None:
    """Счета перевозчика вместе с этим больше цены рейса (без НДС): предупреждение, не запрет."""
    over = svc.over_trip_price(invoice)
    return over and {k: money(v) for k, v in over.items()}


def invoice_data(invoice: Invoice, today) -> dict:
    """Представление счёта; invoice должен быть выбран через view.get_queryset (paid, связи)."""
    paid = invoice.paid
    return {
        "id": invoice.pk,
        "direction": invoice.direction,
        "number": invoice.number,
        "external_number": invoice.external_number,
        "status": invoice.status,
        "display_status": svc.display_status(invoice, today, paid=paid),
        "client": _ref(invoice.client, "name"),
        "carrier": _ref(invoice.carrier, "name"),
        "order": _ref(invoice.order, "number"),
        "trip": _ref(invoice.trip, "number"),
        "currency": _ref(invoice.currency, "code", "name"),
        "vat_rate": _ref(invoice.vat_rate, "code", "name"),
        "issue_date": invoice.issue_date,
        "due_date": invoice.due_date,
        "rate_to_kzt": None if invoice.rate_to_kzt is None else money(invoice.rate_to_kzt),
        "totals": {
            "net": money(invoice.total_net),
            "vat": money(invoice.total_vat),
            "gross": money(invoice.total_gross),
        },
        "paid": money(paid),
        "balance": money(invoice.total_gross - paid),
        "comment": invoice.comment,
        "contract": _ref(invoice.contract, "number", "date"),
        "composed_by": (
            None
            if invoice.composed_by is None
            else {"id": invoice.composed_by_id, "name": invoice.composed_by.full_name}
        ),
        "legal_entity": _ref(invoice.legal_entity, "name"),
        # английской печатной формы нет: старые счета с этим выбором печатались по-русски
        "language": "ru" if invoice.language == "en" else invoice.language,
        "print_template": _ref(invoice.print_template, "name"),
        "delay_days": invoice.delay_days,
        "price_mode": invoice.price_mode,
        "no_stamps": invoice.no_stamps,
        "split": (
            None
            if not invoice.split_group
            else {"group": invoice.split_group, "part": invoice.split_part}
        ),
        "items": [
            {
                "id": i.pk,
                "title": i.title,
                "amount_net": money(i.amount_net),
                "amount_gross": None if i.amount_gross is None else money(i.amount_gross),
                "line": i.line_id,
                "manual": i.is_manual,
                "quantity": _qty(i.quantity),
                "unit": i.unit,
                "unit_price": None if i.unit_price is None else _qty(i.unit_price),
                "vat_rate": _ref(i.vat_rate, "code", "name"),
            }
            for i in invoice.items.all()
        ],
        "created_at": invoice.created_at,
        "updated_at": invoice.updated_at,
    }


def payment_data(
    payment: Payment, base: dict | None = None, invoice_paid: Decimal | None = None
) -> dict:
    """base={'id','code'} базовой валюты (engine=new): добавляет снимок и реализованную разницу.
    invoice_paid - оплачено по счёту (для остатка в журнале; без него поле balance не выводится)."""
    invoice = payment.invoice
    out = {
        "id": payment.pk,
        "invoice": {
            "id": invoice.pk,
            "number": invoice.number,
            "direction": invoice.direction,
            "currency": invoice.currency.code if invoice.currency_id else "",
            "balance": None if invoice_paid is None else money(invoice.total_gross - invoice_paid),
            "party": _ref(invoice.client if invoice.direction == "out" else invoice.carrier, "name"),
            "order": _ref(invoice.order, "number"),
        },
        "date": payment.date,
        "amount": money(payment.amount),
        "rate_to_kzt": money(payment.rate_to_kzt),
        "rate_date": payment.rate_date,
        "method": payment.method,
        "payment_ref": payment.payment_ref,
        "comment": payment.comment,
        "fx_difference_kzt": money(payment_fx_difference(payment)),
        "created_at": payment.created_at,
    }
    if base is not None:
        from ..debts_base import payment_realized

        diff, status = payment_realized(
            {
                "amount": payment.amount,
                "rate_to_base": payment.rate_to_base,
                "base_currency_id": payment.base_currency_id,
                "invoice__currency_id": invoice.currency_id,
                "invoice__rate_to_base": invoice.rate_to_base,
                "invoice__base_currency_id": invoice.base_currency_id,
                "invoice__direction": invoice.direction,
            },
            base["id"],
        )
        out.update(
            {
                "base_currency": base["code"],
                "rate_to_base": None
                if payment.rate_to_base is None
                else money(payment.rate_to_base),
                "invoice_rate_to_base": (
                    None if invoice.rate_to_base is None else money(invoice.rate_to_base)
                ),
                "fx_realized_base": None if diff is None else money(diff),
                "fx_status": status,
            }
        )
    return out
