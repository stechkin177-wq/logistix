from datetime import date
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone

from apps.core.models import TenantModel
from apps.core.tenancy import get_current_company_id

DEFAULT_TIMEZONE = "Asia/Almaty"


def zone_from_name(name) -> ZoneInfo:
    """Часовой пояс по имени IANA (при сбое - Asia/Almaty)."""
    try:
        return ZoneInfo(name or DEFAULT_TIMEZONE)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo(DEFAULT_TIMEZONE)


def company_zone(company_id) -> ZoneInfo:
    """Часовой пояс компании (при сбое поля - Asia/Almaty)."""
    from apps.core.models import Company

    name = (
        Company.objects.filter(pk=company_id).values_list("timezone", flat=True).first()
        if company_id is not None
        else None
    )
    return zone_from_name(name)


def company_today(company_id=None) -> date:
    """Сегодняшняя дата в часовом поясе компании (по умолчанию - текущей компании)."""
    if company_id is None:
        company_id = get_current_company_id()
    return timezone.now().astimezone(company_zone(company_id)).date()


def _handbook_fk(code, **kwargs):
    return models.ForeignKey(
        "core.HandbookValue",
        on_delete=models.PROTECT,
        related_name="+",
        help_text=f"Значение справочника {code}",
        **kwargs,
    )


class ServiceTemplate(TenantModel):
    """Шаблон услуги заказа: подставляет название, категорию, единицу, ставку НДС и валюту.
    Заводится в настройках финансов; в строки уже созданных услуг не влияет."""

    name = models.CharField(max_length=255)
    category = _handbook_fk("service_category", null=True, blank=True)
    subcategory = _handbook_fk("service_subcategory", null=True, blank=True)
    unit = _handbook_fk("service_unit", null=True, blank=True)
    vat_rate = _handbook_fk("vat_rate", null=True, blank=True)
    currency = _handbook_fk("currency", null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name", "id"]
        constraints = [
            models.UniqueConstraint(fields=["company", "name"], name="servicetemplate_name_uniq"),
        ]

    def __str__(self):
        return self.name


class OrderService(TenantModel):
    """Строка заказа с доходом и расходом (услуга, расход перевозчика, начальная ставка).

    Прибыль заказа - сумма доходов минус сумма расходов по его строкам. Удаляется жёстко;
    строки мягко удалённого заказа остаются в БД (и возвращаются вместе с заказом). Категория -
    свободный текст до появления финансовых справочников (этап 3). Строка is_base - системная
    «Начальная ставка» (income = Order.client_rate): не более одной на заказ, ведётся сервисом.
    """

    order = models.ForeignKey("forwarding.Order", on_delete=models.PROTECT, related_name="lines")
    title = models.CharField(max_length=255)
    category = models.CharField(max_length=255, blank=True)
    income = models.DecimalField(
        max_digits=14, decimal_places=2, default=0, validators=[MinValueValidator(0)]
    )
    expense = models.DecimalField(
        max_digits=14, decimal_places=2, default=0, validators=[MinValueValidator(0)]
    )
    date = models.DateField(default=company_today)
    is_base = models.BooleanField(default=False)
    # рейс, чью оплату перевозчику отражает строка (расход рейса или ручная строка с указанным
    # рейсом); на один заказ - не более одной такой строки по рейсу (защита от двойного учёта)
    trip = models.ForeignKey(
        "forwarding.Trip", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # Подробная услуга (шаблон, количество x цена x курс, НДС, валюта) - необязательна: без цены
    # строка остаётся прежней (income/expense вводятся суммой). Если цена задана, income и expense
    # считает сервер (количество x цена x курс, без НДС, в валюте заказа).
    template = models.ForeignKey(
        ServiceTemplate, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    category_ref = _handbook_fk("service_category", null=True, blank=True)
    subcategory = _handbook_fk("service_subcategory", null=True, blank=True)
    comment = models.TextField(blank=True)
    income_qty = models.DecimalField(
        max_digits=14, decimal_places=3, default=1, validators=[MinValueValidator(0)]
    )
    income_unit = _handbook_fk("service_unit", null=True, blank=True)
    income_price = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(0)]
    )
    income_vat = _handbook_fk("vat_rate", null=True, blank=True)
    income_currency = _handbook_fk("currency", null=True, blank=True)
    income_rate = models.DecimalField(
        max_digits=14, decimal_places=6, default=1, validators=[MinValueValidator(0)]
    )
    expense_qty = models.DecimalField(
        max_digits=14, decimal_places=3, default=1, validators=[MinValueValidator(0)]
    )
    expense_price = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(0)]
    )
    expense_vat = _handbook_fk("vat_rate", null=True, blank=True)
    expense_currency = _handbook_fk("currency", null=True, blank=True)
    expense_rate = models.DecimalField(
        max_digits=14, decimal_places=6, default=1, validators=[MinValueValidator(0)]
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["date", "id"]
        indexes = [
            models.Index(fields=["order", "date"], name="orderservice_order_date_idx"),
            models.Index(fields=["company", "date"], name="orderservice_company_date_idx"),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(income__gte=0), name="orderservice_income_gte_0"),
            models.CheckConstraint(condition=Q(expense__gte=0), name="orderservice_expense_gte_0"),
            models.UniqueConstraint(
                fields=["order"], condition=Q(is_base=True), name="orderservice_one_base_uniq"
            ),
            models.UniqueConstraint(
                fields=["order", "trip"],
                condition=Q(trip__isnull=False),
                name="orderservice_order_trip_uniq",
            ),
        ]

    def __str__(self):
        return self.title
