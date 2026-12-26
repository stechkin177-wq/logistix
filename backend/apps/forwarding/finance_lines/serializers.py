from decimal import ROUND_HALF_UP, Decimal

from django.db import IntegrityError, transaction
from rest_framework import serializers

from apps.core.visibility import restrict

from ..fields import ActiveHandbookField
from ..models import Order, OrderService, ServiceTemplate, Trip, TripConsignment

CARRIER_CATEGORY = "Перевозка"

BASE_LINE_MESSAGE = "Начальная ставка ведётся автоматически: измените ставку клиента в заказе"


def _visible(field, qs):
    return restrict(qs, getattr(field.context.get("request"), "membership", None))


class LineOrderField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return _visible(self, Order.objects.all())  # заказы компании без удалённых


class LineTripField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return _visible(self, Trip.objects.all())  # рейсы компании без удалённых


class LineTemplateField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return ServiceTemplate.objects.all()  # шаблоны компании


CENT = Decimal("0.01")


def _vat_gross(net: Decimal, vat_value) -> Decimal:
    """Сумма с НДС по ставке из справочника vat_rate (нет ставки - без НДС)."""
    if vat_value is None:
        return net
    from apps.finance.money import vat_percent  # finance зависит от forwarding: импорт лениво

    return (net * (Decimal(100) + vat_percent(vat_value)) / Decimal(100)).quantize(
        CENT, rounding=ROUND_HALF_UP
    )


def line_amount(qty, price, rate) -> Decimal:
    """Сумма строки в валюте заказа: количество x цена x курс (до копейки)."""
    return (Decimal(qty) * Decimal(price) * Decimal(rate)).quantize(CENT, rounding=ROUND_HALF_UP)


class OrderServiceSerializer(serializers.ModelSerializer):
    order = LineOrderField()
    template = LineTemplateField(required=False, allow_null=True)
    category_ref = ActiveHandbookField("service_category", required=False, allow_null=True)
    subcategory = ActiveHandbookField("service_subcategory", required=False, allow_null=True)
    income_unit = ActiveHandbookField("service_unit", required=False, allow_null=True)
    income_vat = ActiveHandbookField("vat_rate", required=False, allow_null=True)
    income_currency = ActiveHandbookField("currency", required=False, allow_null=True)
    expense_vat = ActiveHandbookField("vat_rate", required=False, allow_null=True)
    expense_currency = ActiveHandbookField("currency", required=False, allow_null=True)
    income_gross = serializers.SerializerMethodField()
    expense_gross = serializers.SerializerMethodField()
    order_number = serializers.CharField(source="order.number", read_only=True)
    # рейс, оплату перевозчику которого отражает строка (необязательно); защищает от двойного учёта
    trip = LineTripField(required=False, allow_null=True)
    trip_number = serializers.CharField(source="trip.number", read_only=True, default=None)

    class Meta:
        model = OrderService
        fields = [
            "id",
            "order",
            "order_number",
            "title",
            "category",
            "template",
            "category_ref",
            "subcategory",
            "comment",
            "income",
            "income_qty",
            "income_unit",
            "income_price",
            "income_vat",
            "income_currency",
            "income_rate",
            "income_gross",
            "expense",
            "expense_qty",
            "expense_price",
            "expense_vat",
            "expense_currency",
            "expense_rate",
            "expense_gross",
            "date",
            "trip",
            "trip_number",
            "is_base",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "is_base", "created_at", "updated_at"]
        validators: list = []  # уникальность (заказ, рейс) проверяет БД; ответ - в create/update
        extra_kwargs = {
            "income": {"min_value": 0},
            "expense": {"min_value": 0},
            "category": {"required": False},
            "income_qty": {"min_value": 0},
            "income_price": {"min_value": 0},
            "income_rate": {"min_value": 0},
            "expense_qty": {"min_value": 0},
            "expense_price": {"min_value": 0},
            "expense_rate": {"min_value": 0},
        }

    def get_income_gross(self, obj):
        return _vat_gross(obj.income, obj.income_vat)

    def get_expense_gross(self, obj):
        return _vat_gross(obj.expense, obj.expense_vat)

    def _derive_amounts(self, attrs):
        """Подробная услуга: при заданной цене income/expense считает сервер (количество x цена x
        курс); без цены суммы остаются введёнными вручную (прежнее поведение)."""
        current = self.instance
        for side in ("income", "expense"):
            price = (
                attrs[f"{side}_price"]
                if f"{side}_price" in attrs
                else getattr(current, f"{side}_price", None)
            )
            if price is None:
                continue
            qty = attrs.get(f"{side}_qty", getattr(current, f"{side}_qty", Decimal(1)))
            rate = attrs.get(f"{side}_rate", getattr(current, f"{side}_rate", Decimal(1)))
            attrs[side] = line_amount(qty, price, rate)
        ref = attrs.get("category_ref")
        if ref is not None and not attrs.get("category"):
            attrs["category"] = ref.name

    def validate_title(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Название не может быть пустым")
        return value

    def validate(self, attrs):
        if self.instance is not None:
            if self.instance.is_base:
                raise serializers.ValidationError(BASE_LINE_MESSAGE)
            if "order" in attrs and attrs["order"].pk != self.instance.order_id:
                raise serializers.ValidationError(
                    {"order": "Строку нельзя перенести в другой заказ"}
                )
        self._derive_amounts(attrs)
        trip = attrs.get("trip", getattr(self.instance, "trip", None))
        if trip is not None:
            order = attrs.get("order") or self.instance.order
            expense = attrs.get("expense", getattr(self.instance, "expense", 0))
            income = attrs.get("income", getattr(self.instance, "income", 0))
            if not TripConsignment.objects.filter(trip=trip, consignment__order=order).exists():
                raise serializers.ValidationError({"trip": "Рейс не перевозит грузы этого заказа"})
            if income or not expense:
                raise serializers.ValidationError(
                    {"trip": "Строка рейса - это расход перевозчику: укажите расход, без дохода"}
                )
            attrs["category"] = CARRIER_CATEGORY
        return attrs

    def _guarded(self, action, *args):
        try:
            with transaction.atomic():  # точка сохранения: уникальность (заказ, рейс) в БД
                return action(*args)
        except IntegrityError:
            raise serializers.ValidationError(
                {"trip": "Расход по этому рейсу в заказе уже внесён"}, code="expense_exists"
            ) from None

    def create(self, validated_data):
        return self._guarded(super().create, validated_data)

    def update(self, instance, validated_data):
        return self._guarded(super().update, instance, validated_data)


class ServiceTemplateSerializer(serializers.ModelSerializer):
    category = ActiveHandbookField("service_category", required=False, allow_null=True)
    subcategory = ActiveHandbookField("service_subcategory", required=False, allow_null=True)
    unit = ActiveHandbookField("service_unit", required=False, allow_null=True)
    vat_rate = ActiveHandbookField("vat_rate", required=False, allow_null=True)
    currency = ActiveHandbookField("currency", required=False, allow_null=True)

    class Meta:
        model = ServiceTemplate
        fields = [
            "id",
            "name",
            "category",
            "subcategory",
            "unit",
            "vat_rate",
            "currency",
            "is_active",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]
        validators: list = []  # уникальность названия проверяет validate_name

    def validate_name(self, value):
        value = " ".join(value.split())
        if not value:
            raise serializers.ValidationError("Название не может быть пустым")
        dup = ServiceTemplate.objects.filter(name__iexact=value)
        if self.instance is not None:
            dup = dup.exclude(pk=self.instance.pk)
        if dup.exists():
            raise serializers.ValidationError("Шаблон с таким названием уже есть")
        return value
