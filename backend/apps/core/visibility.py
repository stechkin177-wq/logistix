"""Видимость заказов по отделам («Видеть по своим отделам»).

У сотрудника с orders_scope="departments" в списках и карточках только заказы, у которых
менеджер, экспедитор или доп. менеджер - он сам либо коллега по общему отделу. Ограничение
накладывает сервер (запрос чужого заказа даёт 404), а не интерфейс.
"""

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
