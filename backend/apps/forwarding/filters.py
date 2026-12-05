"""Фильтры и сортировка списков клиентов и перевозчиков (по образцу handbooks.api)."""

from django.db.models import F
from rest_framework.exceptions import ValidationError

from apps.core.labels import apply_label_filter
from apps.core.search import search
from apps.core.tenancy import get_current_company_id
from apps.forwarding.finance_lines.models import company_zone

STATUS_VALUES = ("active", "inactive")
DEFAULT_ORDERING = "name"


def _ordering_expression(field: str):
    desc = field.startswith("-")
    name = field.lstrip("-")
    if name == "rating":  # без рейтинга всегда в конце
        return F(name).desc(nulls_last=True) if desc else F(name).asc(nulls_last=True)
    return F(name).desc() if desc else F(name).asc()


def filter_parties(qs, params, ordering_fields):
    """q (название или БИН/ИИН, без учёта регистра), type (id), status, created_from/to, ordering."""
    if q := (params.get("q") or "").strip():
        qs = search(qs, q, fields=("name", "bin_iin"))
    if (type_id := params.get("type")) not in (None, ""):
        if not type_id.isascii() or not type_id.isdigit():
            raise ValidationError({"type": "Ожидается числовой id"})
        qs = qs.filter(type_id=int(type_id))
    if value := params.get("status"):
        if value not in STATUS_VALUES:
            raise ValidationError({"status": "Допустимо: active, inactive"})
        qs = qs.filter(status=value)
    qs = apply_label_filter(qs, params)
    # created_from/created_to: даты создания (локальные даты компании, включительно)
    from apps.forwarding.orders.filters import filter_local_dates

    zone = company_zone(get_current_company_id())
    qs = filter_local_dates(qs, "created_at", params, "created", zone)
    ordering = params.get("ordering") or DEFAULT_ORDERING
    allowed = {*ordering_fields, *(f"-{f}" for f in ordering_fields)}
    if ordering not in allowed:
        raise ValidationError({"ordering": f"Допустимо: {', '.join(sorted(allowed))}"})
    return qs.order_by(_ordering_expression(ordering), "id")
