"""Стоимость страховки и обслуживания. Деньги живут только в Finance: запись ссылается на расход
(``expense``), поэтому сумма одна и в расходах, и в прибыли машины. Правка суммы аннулирует прежний
расход и создаёт новый - история видна в аудите. Тело запроса: cost, cost_currency, paid_on."""

from datetime import date
from decimal import Decimal, InvalidOperation

from django.db import transaction
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import get_current_company_id

from .models import Insurance, ServiceRecord

CREATE, VIEW = "finance.create", "finance.view"
FIELDS = ("cost", "cost_currency", "paid_on")
SERVICE_CATEGORY = {ServiceRecord.REPAIR: "REPAIR", ServiceRecord.TIRES: "TIRES"}


def _perms(request) -> frozenset:
    from apps.finance.periods import request_perms

    return request_perms(request)


def cost_data(obj, request) -> dict:
    """{cost, cost_currency, paid_on}; без права на финансы и без расхода - пусто."""
    e = obj.expense if obj.expense_id else None
    if e is None or e.status != "active" or request is None or VIEW not in _perms(request):
        return dict.fromkeys(FIELDS)
    return {"cost": str(e.amount), "cost_currency": e.currency.code, "paid_on": e.expense_date}


def _parse(data, default_day):
    raw = data.get("cost")
    if raw in (None, "", 0, "0"):
        return None
    try:
        amount = Decimal(str(raw).replace(" ", "").replace(",", ".")).quantize(Decimal("0.01"))
    except InvalidOperation:
        raise ValidationError({"cost": "Неверное число"}) from None
    if amount < 0 or not amount.is_finite():
        raise ValidationError({"cost": "Сумма должна быть больше нуля"})
    if not amount:
        return None
    from apps.finance.reports_new import base_currency_code

    code = str(data.get("cost_currency") or base_currency_code())
    currency = HandbookValue.objects.filter(handbook__code="currency", code=code).first()
    if currency is None:
        raise ValidationError({"cost_currency": "Выберите валюту"})
    try:
        day = date.fromisoformat(str(data.get("paid_on") or default_day))
    except ValueError:
        raise ValidationError({"paid_on": "Формат даты ГГГГ-ММ-ДД"}) from None
    return amount, currency, day


def _title(obj) -> tuple[str, str]:
    if isinstance(obj, Insurance):
        name = f"Страховка {obj.get_kind_display()} {obj.vehicle.plate}"
        return name, "INSURANCE"
    return f"{obj.title} {obj.vehicle.plate}"[:255], SERVICE_CATEGORY.get(obj.kind, "MAINTENANCE")


def _void(obj, request, reason: str) -> None:
    from apps.finance import expenses, periods

    if obj.expense_id and obj.expense.status == "active":
        expenses.void_expense(
            obj.expense, user=request.user, reason=reason,
            can_adjust=periods.ADJUST_PERMISSION in _perms(request),
        )  # fmt: skip


@transaction.atomic
def save_cost(obj, data, request) -> None:
    """Приводит расход записи к присланной стоимости; нет ключа cost - ничего не меняется."""
    if "cost" not in data:
        return
    from apps.finance import expenses
    from apps.forwarding.trips.resources import effective_modules

    from . import services

    default = getattr(obj, "done_date", None) or services.company_today()
    wanted = _parse(data, default)
    old = obj.expense if obj.expense_id and obj.expense.status == "active" else None
    if old is None and wanted is None:
        return
    if old and wanted and (old.amount, old.currency_id, old.expense_date) == (
        wanted[0], wanted[1].pk, wanted[2]
    ):  # fmt: skip
        return
    if CREATE not in _perms(request):
        raise PermissionDenied("Нет права вносить расходы")
    if "finance" not in effective_modules(get_current_company_id()):
        raise ValidationError({"cost": "Модуль финансов не подключён"})
    _void(obj, request, "Стоимость изменена")
    obj.expense = None
    if wanted:
        amount, currency, day = wanted
        title, category = _title(obj)
        obj.expense = expenses.create_expense(
            request.membership.company, title=title, amount=amount, currency=currency,
            category=HandbookValue.objects.get(handbook__code="expense_category", code=category),
            expense_date=day, user=request.user, perms=_perms(request),
        )  # fmt: skip
    obj.save(update_fields=["expense"])


def drop_cost(obj, request) -> None:
    """Запись убирают - убирается и её расход, иначе он остался бы в прибыли без основания."""
    if obj.expense_id and obj.expense.status == "active":
        if CREATE not in _perms(request):
            raise PermissionDenied("Нет права вносить расходы")
        _void(obj, request, "Запись по машине убрана")
