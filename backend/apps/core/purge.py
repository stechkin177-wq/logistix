"""Безвозвратное удаление записей корзины.

Стираем только то, на что никто не опирается: счета, расходы, доходы, отчёты водителей и другие
действующие записи защищены (FK PROTECT и проверки ниже) - вместо удаления возвращается причина.
Собственные части записи (грузы и строки удалённого заказа, журнал груза) модель готовит сама
методом ``purge_related()``: он либо стирает их, либо поднимает PurgeBlocked.
"""

from django.db import IntegrityError, router, transaction
from django.db.models import ProtectedError, RestrictedError
from django.db.models.deletion import Collector


class PurgeBlocked(Exception):
    """Запись нельзя стереть; текст исключения - причина для пользователя."""


NAMES = {
    "forwarding.Order": "заказы",
    "forwarding.Consignment": "грузы",
    "forwarding.Trip": "рейсы",
    "forwarding.TripConsignment": "рейсы",
    "forwarding.CargoTransfer": "передачи груза",
    "forwarding.OrderService": "строки услуг",
    "forwarding.Contract": "договоры",
    "finance.Invoice": "счета",
    "finance.InvoiceItem": "счета",
    "finance.Income": "доходы",
    "finance.IncomeTrip": "доходы",
    "finance.Expense": "расходы",
    "finance.ExpenseAllocation": "расходы",
    "documents.IssuedDocument": "печатные формы",
    "reports.TripReport": "отчёты водителей",
    "reports.DriverAdvance": "авансы",
    "reports.DriverPayout": "выплаты зарплаты",
}


def blocked(names) -> PurgeBlocked:
    return PurgeBlocked(
        "Нельзя убрать навсегда, есть связанные записи: " + ", ".join(sorted(set(names)))
    )


def _name(model) -> str:
    return NAMES.get(model._meta.label, "другие записи")


def _check(model, rows, own) -> None:
    """Каскад не должен захватить действующую запись или запись с расходом в учёте."""
    fields = {f.name for f in model._meta.concrete_fields}
    for row in rows:
        if row.pk == own.pk and model is type(own):
            continue
        if "deleted_at" in fields and row.deleted_at is None:
            raise blocked([_name(model)])
        if "expense" in fields and row.expense_id is not None:
            raise blocked(["расходы"])


def purge(obj) -> None:
    """Стирает запись и её собственные части; PurgeBlocked - ничего не изменилось."""
    with transaction.atomic():
        related = getattr(obj, "purge_related", None)
        try:
            if related is not None:
                related()
            collector = Collector(using=router.db_for_write(type(obj), instance=obj), origin=obj)
            collector.collect([obj])
            for model, rows in collector.data.items():
                _check(model, rows, obj)
            for queryset in collector.fast_deletes:
                fields = {f.name for f in queryset.model._meta.concrete_fields}
                if fields & {"deleted_at", "expense"}:
                    _check(queryset.model, queryset, obj)
            obj.hard_delete()
        except (ProtectedError, RestrictedError) as exc:
            rows = getattr(exc, "protected_objects", None) or exc.restricted_objects
            raise blocked(_name(type(r)) for r in rows) from None
        except IntegrityError:
            raise blocked(["другие записи"]) from None
