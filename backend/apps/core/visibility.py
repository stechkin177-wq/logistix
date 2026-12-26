"""Видимость заказов по отделам («Видеть по своим отделам»).

У сотрудника с orders_scope="departments" в списках и карточках только заказы, у которых
менеджер, экспедитор или доп. менеджер - он сам либо коллега по общему отделу. Ограничение
накладывает сервер (запрос чужого заказа даёт 404), а не интерфейс.
"""

from django.apps import apps
from django.db.models import Q

from apps.core.models import ORDERS_SCOPE_DEPARTMENTS, Membership


def colleague_ids(membership) -> set[int] | None:
    """Id пользователей, чьи заказы видны сотруднику; None - ограничения нет («Видеть все»)."""
    if membership.orders_scope != ORDERS_SCOPE_DEPARTMENTS:
        return None
    department_ids = list(membership.departments.values_list("pk", flat=True))
    ids = {membership.user_id}
    if department_ids:
        ids |= set(
            Membership.objects.filter(
                company_id=membership.company_id, is_active=True, departments__in=department_ids
            ).values_list("user_id", flat=True)
        )
    return ids


def restrict_orders(qs, membership, prefix: str = ""):
    """Оставляет в qs (заказы либо модель с FK на заказ через prefix, например "order__") только
    видимые сотруднику. Без ограничения возвращает qs как есть."""
    ids = colleague_ids(membership)
    if ids is None:
        return qs
    from apps.forwarding.orders.models import Order

    extra = Order.extra_managers.through.objects.filter(user_id__in=ids).values("order_id")
    cond = (
        Q(**{f"{prefix}manager_id__in": ids})
        | Q(**{f"{prefix}forwarder_id__in": ids})
        | Q(**{f"{prefix}pk__in": extra})
    )
    return qs.filter(cond)


def _order_condition(membership):
    """Подзапрос id заказов (в том числе удалённых), видимых сотруднику."""
    from apps.forwarding.orders.models import Order

    return restrict_orders(
        Order.all_objects.filter(company_id=membership.company_id), membership
    ).values("pk")


def _trip_condition(membership, orders):
    """Подзапрос id рейсов: везёт груз видимого заказа, рейс ведёт сам сотрудник либо в рейсе ещё
    нет ни одного груза."""
    from apps.forwarding.trips.models import Trip, TripConsignment

    own = TripConsignment.objects.filter(consignment__order__in=orders).values("trip_id")
    return (
        Trip.all_objects.filter(company_id=membership.company_id)
        .filter(
            Q(pk__in=own)
            | Q(forwarder_id=membership.user_id)
            | ~Q(pk__in=TripConsignment.objects.values("trip_id"))
        )
        .values("pk")
    )


def restrict(qs, membership):
    """То же ограничение для любых записей, связанных с заказом: рейсы, счета, оплаты, доходы и
    расходы, документы, отчёты, передачи. Записи без заказа и рейса (общие расходы, договор
    клиента) ограничение не задевает. Модели без связи с заказом возвращаются как есть."""
    if membership is None or colleague_ids(membership) is None:
        return qs
    label = qs.model._meta.label_lower
    orders = _order_condition(membership)
    if label == "forwarding.order":
        return restrict_orders(qs, membership)
    if label in ("forwarding.consignment", "forwarding.orderservice", "finance.income"):
        return qs.filter(order__in=orders)
    if label == "forwarding.cargotransfer":
        return qs.filter(consignment__order__in=orders)
    trips = _trip_condition(membership, orders)
    if label == "forwarding.trip":
        return qs.filter(pk__in=trips)
    if label == "reports.tripreport":
        return qs.filter(trip__in=trips)
    linked = {"finance.invoice": "", "finance.payment": "invoice__"}
    if label in linked:
        return qs.filter(_by_order_or_trip(linked[label], orders, trips))
    if label == "documents.issueddocument":
        from apps.forwarding.models import Contract

        Invoice = apps.get_model("finance", "Invoice")
        invoices = Invoice.objects.filter(_by_order_or_trip("", orders, trips)).values("pk")
        hidden = Contract.objects.filter(order__isnull=False, document__isnull=False)
        return (
            qs.filter(_by_order_or_trip("", orders, trips))
            .filter(Q(invoice__isnull=True) | Q(invoice__in=invoices))
            .exclude(pk__in=hidden.exclude(order__in=orders).values("document_id"))
        )
    if label == "finance.expense":
        ExpenseAllocation = apps.get_model("finance", "ExpenseAllocation")
        shares = ExpenseAllocation.objects.filter(order__isnull=False)
        mine = shares.filter(order__in=orders).values("expense_id")
        return qs.filter(
            Q(pk__in=mine)
            | Q(trip__in=trips)
            | (Q(trip__isnull=True) & ~Q(pk__in=shares.values("expense_id")))
        )
    return qs


def missing_ids(model, ids, membership) -> list[int]:
    """Id из запроса, которых для сотрудника нет: удалены, чужие либо скрыты его отделами."""
    wanted = {i for i in ids if isinstance(i, int) and not isinstance(i, bool)}
    seen = restrict(model.objects.filter(pk__in=wanted), membership).values_list("pk", flat=True)
    return sorted(wanted - set(seen))


def _by_order_or_trip(prefix, orders, trips):
    order, trip = f"{prefix}order", f"{prefix}trip"
    return Q(**{f"{order}__in": orders}) | (
        Q(**{f"{order}__isnull": True})
        & (Q(**{f"{trip}__isnull": True}) | Q(**{f"{trip}__in": trips}))
    )
