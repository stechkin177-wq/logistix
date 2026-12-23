"""Самостоятельная регистрация: одиночка (владелец-водитель) или компания.

Компания (перевозчик, экспедитор, смешанная) получает модули своего типа и роль администратора;
её доступ открывает платформа (``review_company``), если подтверждение включено.

Одиночка:
создаёт пользователя, компанию с тарифом из настроек платформы, роль «Владелец-водитель»,
карточку водителя и технику. Защита от массового создания: журнал регистраций с хэшами IP и
телефона, суточные лимиты на один IP и на всю платформу (значения задаёт владелец платформы).
Подтверждение телефона без платных СМС отложено до Telegram-бота; пока регистрация по умолчанию
выключена и включается платформой осознанно.
"""

import hashlib
import re
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from apps.billing import events
from apps.billing.models import BillingEvent, Plan
from apps.billing.plans import PlanError, default_plan
from apps.billing.subscriptions import start_subscription
from apps.core import activity as activities
from apps.core.models import Company, LegalEntity, SignupLog, SignupSettings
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


def company_plan(row: SignupSettings) -> Plan | None:
    """Тариф новых компаний: выбранный платформой или тариф по умолчанию."""
    if row.company_plan_code:
        return Plan.objects.filter(
            code=row.company_plan_code, is_active=True, archived_at__isnull=True
        ).first()
    try:
        return default_plan()
    except PlanError:  # тариф по умолчанию не назначен: регистрация компаний закрыта
        return None


def open_activities() -> list[str]:
    """Кому сейчас открыта регистрация (типы с тарифом, в котором есть нужные модули)."""
    row = get_settings()
    out = []
    if row.enabled and _plan(row) is not None:
        out.append(Company.SOLO)
    if row.company_enabled and (plan := company_plan(row)) is not None:
        out += [
            code
            for code in activities.PROFILE_MODULES
            if not activities.missing_in_plan(code, plan.modules)
        ]
    order = [code for code, _ in Company.ACTIVITIES]
    return sorted(out, key=order.index)


def _clean(data: dict, *, solo: bool = True) -> dict:
    out = {}
    name = str(data.get("full_name") or "").strip()
    company = str(data.get("company_name") or "").strip()
    bin_code = str(data.get("bin") or "").strip()
    if solo:
        company = company or name
    elif len(company) < 2:
        raise ValidationError({"company_name": "Укажите название компании"})
    elif not re.fullmatch(r"[0-9]{12}", bin_code):
        raise ValidationError({"bin": "БИН/ИИН - 12 цифр"})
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
        plate=plate, trailer_plate=trailer, bin=bin_code,
    )  # fmt: skip
    return out


def _guard(row: SignupSettings, ip: str) -> str:
    """Суточные лимиты регистраций; возвращает хэш IP."""
    since = timezone.now() - timedelta(days=1)
    ip_hash = _hash(ip or "unknown")
    recent = SignupLog.objects.filter(created_at__gte=since)
    if (
        recent.count() >= row.per_day_total
        or recent.filter(ip_hash=ip_hash).count() >= row.per_ip_per_day
    ):
        raise SignupLimited()
    return ip_hash


def _create_user(clean: dict):
    User = get_user_model()
    if User.objects.filter(phone=clean["phone"]).exists():
        raise ValidationError({"phone": "Этот номер уже зарегистрирован. Войдите в систему"})
    return User.objects.create_user(
        phone=clean["phone"], password=clean["password"], full_name=clean["full_name"]
    )


def register(data: dict, ip: str):
    """Регистрирует одиночку или компанию по типу ``activity`` (без типа - одиночку)."""
    activity = data.get("activity") or Company.SOLO
    if activity == Company.SOLO:
        return register_solo(data, ip)
    if activity not in activities.PROFILE_MODULES:
        raise ValidationError({"activity": "Выберите, чем занимается компания"})
    return register_company(data, activity, ip)


@transaction.atomic
def register_company(data: dict, activity: str, ip: str):
    """Компания с сайта: модули по типу, владелец - администратор, доступ после подтверждения."""
    row = get_settings()
    if activity not in open_activities():
        raise SignupClosed()
    plan = company_plan(row)
    clean = _clean(data, solo=False)
    ip_hash = _guard(row, ip)
    user = _create_user(clean)
    company = create_company_with_defaults(
        clean["company_name"], user, activities.starting_modules(activity, plan.modules),
        bin=clean["bin"], plan=plan,
    )  # fmt: skip
    with tenant_context(company.id):
        LegalEntity.objects.filter(is_default=True).update(bin=clean["bin"], phone=clean["phone"])
    if row.company_approval:
        company.review = Company.PENDING
        company.save(update_fields=["review"])
    SignupLog.objects.create(ip_hash=ip_hash, phone_hash=_hash(clean["phone"]), company=company)
    events.record(
        BillingEvent.COMPANY, company.pk, "signup",
        {"activity": activity, "review": company.review}, user,
    )  # fmt: skip
    return user, company


@transaction.atomic
def review_company(company: Company, decision: str, user=None) -> Company:
    """Платформа подтверждает или отклоняет заявку. Подтверждённую компанию не отклоняют:
    для этого есть блокировка. Срок подписки считается со дня подтверждения."""
    if decision not in (Company.APPROVED, Company.REJECTED):
        raise ValidationError({"review": "Допустимо: approved, rejected"})
    locked = Company.objects.select_for_update().get(pk=company.pk)
    if locked.review == decision:
        return locked
    if locked.review == Company.APPROVED:
        raise ValidationError({"review": "Компания уже подтверждена"})
    was, locked.review = locked.review, decision
    locked.save(update_fields=["review"])
    if decision == Company.APPROVED:
        plan = locked.subscription.plan
        locked.subscription.delete()  # до подтверждения компания не работала: срок с нуля
        start_subscription(locked, plan)
    events.record(BillingEvent.COMPANY, locked.pk, "review", {"review": [was, decision]}, user)
    return locked


@transaction.atomic
def register_solo(data: dict, ip: str):
    """Регистрирует одиночку; возвращает (пользователь, компания)."""
    row = get_settings()
    plan = _plan(row)
    if not row.enabled or plan is None:
        raise SignupClosed()
    clean = _clean(data)
    ip_hash = _guard(row, ip)
    user = _create_user(clean)
    modules = [m for m in (plan.modules or []) if m not in ("forwarding",)]
    company = create_company_with_defaults(
        clean["company_name"], user, modules, plan=plan,
        owner_role=(SOLO_ROLE_NAME, SOLO_PERMISSIONS),
    )  # fmt: skip
    Company.objects.filter(pk=company.pk).update(activity=Company.SOLO)
    company.activity = Company.SOLO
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
