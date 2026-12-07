from collections.abc import Iterable

from rest_framework.exceptions import PermissionDenied

from .permissions_catalog import MAIL_RESTRICTION_PERMISSIONS


def ensure_can_grant(actor_membership, permissions: Iterable[str]) -> None:
    """Набор прав можно выдать (назначить роль, создать/изменить роль) только если он
    целиком входит в права самого действующего сотрудника. Иначе 403."""
    role = actor_membership.role if actor_membership is not None else None
    own = set(role.permissions) if role is not None else set()
    # ограничения (например, «видеть только свои письма») сужают доступ, их можно выдавать всем
    missing = sorted(set(permissions) - own - set(MAIL_RESTRICTION_PERMISSIONS))
    if missing:
        raise PermissionDenied(
            "Нельзя выдать права, которых нет у вас самих: " + ", ".join(missing)
        )
