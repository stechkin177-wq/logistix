"""Самостоятельная регистрация одиночки (владельца-водителя).

Создаёт пользователя, компанию с тарифом из настроек платформы, роль «Владелец-водитель»,
карточку водителя и технику. Защита от массового создания: журнал регистраций с хэшами IP и
телефона, суточные лимиты на один IP и на всю платформу (значения задаёт владелец платформы).
Подтверждение телефона без платных СМС отложено до Telegram-бота; пока регистрация по умолчанию
выключена и включается платформой осознанно.
"""

import hashlib
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from apps.billing.models import Plan
from apps.core.models import SignupLog, SignupSettings
from apps.core.permissions_catalog import SOLO_PERMISSIONS, SOLO_ROLE_NAME
from apps.core.phone import normalize_phone
from apps.core.services import create_company_with_defaults
from apps.core.tenancy import tenant_context


class SignupClosed(APIException):
    status_code = 403
    default_detail = "Регистрация сейчас закрыта"
    default_code = "signup_closed"


class SignupLimited(APIException):
    status_code = 429
    default_detail = "Слишком много регистраций. Попробуйте позже"
    default_code = "signup_limited"


def get_settings() -> SignupSettings:
    obj = SignupSettings.objects.first()
    return obj or SignupSettings.objects.create()


def _hash(value: str) -> str:
    return hashlib.sha256(f"{settings.SECRET_KEY}:{value}".encode()).hexdigest()


def _plan(row: SignupSettings) -> Plan | None:
    return Plan.objects.filter(code=row.plan_code, is_active=True, archived_at__isnull=True).first()


def is_open() -> bool:
    row = get_settings()
    return row.enabled and _plan(row) is not None


def _clean(data: dict) -> dict:
    out = {}
    name = str(data.get("full_name") or "").strip()
    company = str(data.get("company_name") or "").strip() or name
    if not 2 <= len(name) <= 150:
        raise ValidationError({"full_name": "Укажите имя (от 2 символов)"})
    if len(company) > 200:
        raise ValidationError({"company_name": "Слишком длинное название"})
    try:
        phone = normalize_phone(str(data.get("phone") or ""))
    except ValueError:
        raise ValidationError(
            {"phone": "Введите номер телефона, например +7 700 111 22 33"}
        ) from None
    password = str(data.get("password") or "")
    try:
        validate_password(password)
    except DjangoValidationError as exc:
        raise ValidationError({"password": list(exc.messages)}) from None
    if data.get("consent") is not True:
        raise ValidationError({"consent": "Нужно согласие с условиями"})
    plate = str(data.get("plate") or "").strip().upper().replace(" ", "")
    trailer = str(data.get("trailer_plate") or "").strip().upper().replace(" ", "")
    if len(plate) > 20 or len(trailer) > 20:
        raise ValidationError({"plate": "Слишком длинный номер"})
    out.update(
        full_name=name, company_name=company, phone=phone, password=password,
        plate=plate, trailer_plate=trailer,
    )  # fmt: skip
    return out


@transaction.atomic
def register_solo(data: dict, ip: str):
    """Регистрирует одиночку; возвращает (пользователь, компания)."""
    row = get_settings()
    plan = _plan(row)
    if not row.enabled or plan is None:
        raise SignupClosed()
    clean = _clean(data)
    since = timezone.now() - timedelta(days=1)
    ip_hash = _hash(ip or "unknown")
    recent = SignupLog.objects.filter(created_at__gte=since)
    if (
        recent.count() >= row.per_day_total
        or recent.filter(ip_hash=ip_hash).count() >= row.per_ip_per_day
    ):
        raise SignupLimited()
    User = get_user_model()
    if User.objects.filter(phone=clean["phone"]).exists():
        raise ValidationError({"phone": "Этот номер уже зарегистрирован. Войдите в систему"})
    user = User.objects.create_user(
        phone=clean["phone"], password=clean["password"], full_name=clean["full_name"]
    )
    modules = [m for m in (plan.modules or []) if m not in ("forwarding",)]
    company = create_company_with_defaults(
        clean["company_name"], user, modules, plan=plan,
        owner_role=(SOLO_ROLE_NAME, SOLO_PERMISSIONS),
    )  # fmt: skip
    from apps.drivers.models import Driver
    from apps.fleet.models import Vehicle

    with tenant_context(company.id):
        Driver.objects.create(full_name=clean["full_name"], phone=clean["phone"], user=user)
        if clean["plate"]:
            Vehicle.objects.create(plate=clean["plate"], kind=Vehicle.TRACTOR)
        if clean["trailer_plate"]:
            Vehicle.objects.create(plate=clean["trailer_plate"], kind=Vehicle.TRAILER)
    SignupLog.objects.create(ip_hash=ip_hash, phone_hash=_hash(clean["phone"]), company=company)
    return user, company
