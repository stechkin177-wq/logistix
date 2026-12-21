"""Профиль сотрудника: /api/profile/ (имя), /api/profile/logins/ («Мои входы»),
/api/profile/interface/ («Настроить интерфейс»: порядок меню и ширина колонок).

Доступно любому сотруднику компании (права разделов не нужны): это его личные данные и настройки.
"""

import re

from django.db import transaction
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.audit.models import AuditLog
from apps.core.audit.services import LOGIN_ACTIONS, client_ip
from apps.core.models import UserInterface

KEY_RE = re.compile(r"^[A-Za-z0-9_.-]{1,40}$")
MAX_NAV_ITEMS = 120
MAX_TABLES, MAX_COLUMNS = 30, 60
MIN_WIDTH, MAX_WIDTH = 40, 1200
LOGINS_LIMIT = 50


def profile_payload(membership) -> dict:
    """Сведения профиля для сессии и страницы профиля."""
    user = membership.user
    return {
        "full_name": user.full_name,
        "email": user.email,
        "phone": user.phone,
        "role_name": membership.role.name if membership.role else None,
        "position_name": membership.position.name if membership.position else None,
        "contact_phone": membership.contact_phone,
        "orders_scope": membership.orders_scope,
        "default_legal_entity": membership.default_legal_entity_id,
    }


def interface_payload(user, company_id) -> dict:
    row = UserInterface.objects.filter(user=user, company_id=company_id).first()
    return {
        "nav": row.nav if row else {},
        "table_widths": row.table_widths if row else {},
        "table_hidden": row.table_hidden if row else {},
        "dashboard": row.dashboard if row else {},
    }


class ProfileSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=255, allow_blank=True)

    def validate_full_name(self, value):
        return value.strip()


class ProfileView(APIView):
    def get(self, request):
        return Response(profile_payload(request.membership))

    def patch(self, request):
        ser = ProfileSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        if "full_name" in ser.validated_data:
            request.user.full_name = ser.validated_data["full_name"]
            request.user.save(update_fields=["full_name"])
        return Response(profile_payload(request.membership))


def _device_matches(entry, request, ip) -> bool:
    agent = (request.META.get("HTTP_USER_AGENT") or "").strip()[:200]
    return bool(agent) and entry.changes.get("user_agent") == agent and entry.ip == ip


class MyLoginsView(APIView):
    """Последние входы и неудачные попытки текущего пользователя в этой компании."""

    def get(self, request):
        ip = client_ip(request)
        rows = AuditLog.objects.filter(user=request.user, action__in=LOGIN_ACTIONS).order_by(
            "-created_at", "-id"
        )[:LOGINS_LIMIT]
        return Response(
            [
                {
                    "id": e.pk,
                    "action": e.action,
                    "created_at": e.created_at,
                    "ip": e.ip,
                    "user_agent": e.changes.get("user_agent", ""),
                    "reason": e.changes.get("reason", ""),
                    "current_device": _device_matches(e, request, ip),
                }
                for e in rows
            ]
        )


def _check_nav(value):
    """{"items": [{"key", "children"?}, {"divider": id}], "hidden": [...], "icons": {...}}."""
    if not isinstance(value, dict):
        raise serializers.ValidationError("Ожидается объект")
    extra = set(value) - {"items", "hidden", "icons"}
    if extra:
        raise serializers.ValidationError(f"Неизвестные поля: {', '.join(sorted(extra))}")
    count = 0

    def walk(items, depth):
        nonlocal count
        if not isinstance(items, list) or depth > 3:
            raise serializers.ValidationError("Неверная структура меню")
        for item in items:
            count += 1
            if count > MAX_NAV_ITEMS or not isinstance(item, dict):
                raise serializers.ValidationError("Неверная структура меню")
            if "divider" in item:
                if not isinstance(item["divider"], str) or not KEY_RE.match(item["divider"]):
                    raise serializers.ValidationError("Неверный разделитель")
                continue
            if not isinstance(item.get("key"), str) or not KEY_RE.match(item["key"]):
                raise serializers.ValidationError("Неверный пункт меню")
            if "children" in item:
                walk(item["children"], depth + 1)

    walk(value.get("items", []), 0)
    hidden = value.get("hidden", [])
    if not isinstance(hidden, list) or len(hidden) > MAX_NAV_ITEMS:
        raise serializers.ValidationError("Неверный список скрытых пунктов")
    if not all(isinstance(k, str) and KEY_RE.match(k) for k in hidden):
        raise serializers.ValidationError("Неверный ключ скрытого пункта")
    icons = value.get("icons", {})
    if not isinstance(icons, dict) or len(icons) > MAX_NAV_ITEMS:
        raise serializers.ValidationError("Неверный список иконок")
    for key, icon in icons.items():
        if not (KEY_RE.match(str(key)) and isinstance(icon, str) and KEY_RE.match(icon)):
            raise serializers.ValidationError("Неверная иконка пункта")
    return value


def _check_widths(value):
    """{"orders": {"колонка": px}} - ширины колонок по спискам."""
    if not isinstance(value, dict) or len(value) > MAX_TABLES:
        raise serializers.ValidationError("Ожидается объект списков")
    for table, columns in value.items():
        if not KEY_RE.match(str(table)) or not isinstance(columns, dict):
            raise serializers.ValidationError("Неверный список")
        if len(columns) > MAX_COLUMNS:
            raise serializers.ValidationError("Слишком много колонок")
        for column, width in columns.items():
            ok = isinstance(width, int | float) and not isinstance(width, bool)
            if not (KEY_RE.match(str(column)) and ok and MIN_WIDTH <= width <= MAX_WIDTH):
                raise serializers.ValidationError("Неверная ширина колонки")
    return {t: {c: round(w) for c, w in cols.items()} for t, cols in value.items()}


def _check_hidden(value):
    """{"orders": ["колонка", ...]} - скрытые колонки по спискам."""
    if not isinstance(value, dict) or len(value) > MAX_TABLES:
        raise serializers.ValidationError("Ожидается объект списков")
    out = {}
    for table, columns in value.items():
        if not KEY_RE.match(str(table)) or not isinstance(columns, list):
            raise serializers.ValidationError("Неверный список")
        if len(columns) > MAX_COLUMNS:
            raise serializers.ValidationError("Слишком много колонок")
        if not all(isinstance(c, str) and KEY_RE.match(c) for c in columns):
            raise serializers.ValidationError("Неверный ключ колонки")
        if columns:
            out[table] = list(dict.fromkeys(columns))
    return out


DASHBOARD_CARD_RE = re.compile(r"^[a-z][a-z_]{0,31}$")
DASHBOARD_SIZES = {"S", "M", "W"}
DASHBOARD_MAX = 40


def _check_dashboard(value):
    """Набор карточек дашборда: id - короткие латинские ключи (какие карточки есть, знает
    интерфейс: незнакомые он просто не показывает), без повторов; размеры S/M/W."""
    if not isinstance(value, dict) or set(value) - {"cards", "sizes"}:
        raise serializers.ValidationError("Ожидается {cards, sizes}")
    cards = value.get("cards", [])
    if not isinstance(cards, list) or len(cards) > DASHBOARD_MAX:
        raise serializers.ValidationError(f"cards - список до {DASHBOARD_MAX} карточек")
    if any(not isinstance(c, str) or not DASHBOARD_CARD_RE.match(c) for c in cards):
        raise serializers.ValidationError("Неизвестная карточка")
    if len(set(cards)) != len(cards):
        raise serializers.ValidationError("Карточка повторяется")
    sizes = value.get("sizes", {})
    if not isinstance(sizes, dict) or any(
        k not in cards or v not in DASHBOARD_SIZES for k, v in sizes.items()
    ):
        raise serializers.ValidationError("sizes - размер S, M или W для карточек из cards")
    return {"cards": cards, "sizes": sizes}


class InterfaceSerializer(serializers.Serializer):
    nav = serializers.JSONField(required=False)
    table_widths = serializers.JSONField(required=False)
    table_hidden = serializers.JSONField(required=False)
    dashboard = serializers.JSONField(required=False)

    def validate_dashboard(self, value):
        return _check_dashboard(value) if value else {}

    def validate_table_hidden(self, value):
        return _check_hidden(value or {})

    def validate_nav(self, value):
        return _check_nav(value) if value else {}

    def validate_table_widths(self, value):
        return _check_widths(value or {})


class InterfaceView(APIView):
    """Личные настройки интерфейса: GET, PATCH (nav, table_widths, table_hidden, dashboard;
    пустое - сброс)."""

    def get(self, request):
        return Response(interface_payload(request.user, request.membership.company_id))

    def patch(self, request):
        ser = InterfaceSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        with transaction.atomic():
            row, _ = UserInterface.objects.get_or_create(
                user=request.user, company_id=request.membership.company_id
            )
            for field in ("nav", "table_widths", "table_hidden", "dashboard"):
                if field in ser.validated_data:
                    setattr(row, field, ser.validated_data[field])
            row.save()
        return Response(interface_payload(request.user, request.membership.company_id))
