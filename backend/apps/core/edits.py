"""Одновременная правка одной записи двумя сотрудниками.

lock_row - правка ждёт чужую операцию над записью и читает уже свежие значения.
check_unchanged - форма присылает `was`: какими она видела поля, которые меняет. Если поле с тех
пор изменил другой, правка отклоняется (409), а не затирает чужую молча."""

from django.db import transaction
from rest_framework import status
from rest_framework.exceptions import APIException


class EditConflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = (
        "Пока форма была открыта, эти данные изменил другой сотрудник. "
        "Обновите страницу и внесите правку ещё раз"
    )
    default_code = "edit_conflict"


def lock_row(model, pk) -> None:
    if str(pk or "").isdigit() and transaction.get_connection().in_atomic_block:
        model.objects.select_for_update().filter(pk=int(pk)).first()


def check_unchanged(view, instance) -> None:
    was = view.request.data.get("was") if hasattr(view.request.data, "get") else None
    if not isinstance(was, dict) or not was:
        return
    now = view.get_serializer(instance).data
    if any(name in now and _plain(now[name]) != _plain(value) for name, value in was.items()):
        raise EditConflict()


def _plain(value):
    """Числа, даты и id сравниваются по тому, как они выглядят в ответе сервера."""
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    return "" if value is None else str(value)
