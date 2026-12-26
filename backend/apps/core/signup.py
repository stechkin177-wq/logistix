"""Самостоятельная регистрация: одиночка (владелец-водитель) или компания.

Компания (перевозчик, экспедитор, смешанная) получает модули своего типа и роль администратора;
её доступ открывает платформа (``review_company``), если подтверждение включено.

Одиночка:
создаёт пользователя, компанию с тарифом из настроек платформы, роль «Владелец-водитель»,
карточку водителя и технику. Защита от массового создания: журнал регистраций с хэшами IP и
телефона, суточные лимиты на один IP и на всю платформу (значения задаёт владелец платформы).
Телефон подтверждается через мессенджер (``messenger_auth``), без платных СМС. Без подтверждения
любая регистрация - заявка: доступ открывает платформа.
"""

import hashlib
import re
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import connection, transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from apps.billing import events
from apps.billing.models import BillingEvent, Plan
from apps.billing.plans import PlanError, default_plan
from apps.billing.services import LimitExceeded
from apps.billing.subscriptions import start_subscription
from apps.core import activity as activities
from apps.core import egov, messenger_auth
from apps.core.models import (
    Company,
    EgovSign,
    LegalEntity,
    MessengerLogin,
    SignupContact,
    SignupLog,
    SignupSettings,
)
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


def valid_bin(value: str) -> bool:
    """Контрольная цифра БИН/ИИН Казахстана (12 цифр)."""
    if not re.fullmatch(r"[0-9]{12}", value) or len(set(value)) == 1:
        return False
    digits = [int(ch) for ch in value]
    check = sum(w * d for w, d in zip(range(1, 12), digits, strict=False)) % 11
    if check == 10:
        check = sum(w * d for w, d in zip([*range(3, 12), 1, 2], digits, strict=False)) % 11
    return check == digits[11]


def _is_person(data: dict, solo: bool) -> bool:
    """Физлицо без ИП и ТОО (например, самозанятый экспедитор): вместо названия - имя, вместо БИН - ИИН."""
    return data.get("person") is True and not solo


def _signed_data(data: dict, sign: EgovSign) -> dict:
    """Подписанное ЭЦП важнее введённого: имя, БИН/ИИН и название берём из сертификата."""
    person = not sign.bin and data.get("person") is True
    return {
        **data, "full_name": sign.full_name, "bin": sign.bin or sign.iin, "person": person,
        "company_name": "" if person else sign.company_name or data.get("company_name"),
    }  # fmt: skip


def _clean(
    data: dict, attempt: MessengerLogin | None, *, solo: bool = True, signed: bool = False
) -> dict:
    out = {}
    name = str(data.get("full_name") or "").strip()
    company = str(data.get("company_name") or "").strip()
    bin_code = str(data.get("bin") or "").strip()
    person = _is_person(data, solo)
    if solo or person:
        company = company or name
    if solo:
        pass
    elif len(company) < 2:
        raise ValidationError(
            {"full_name": "Укажите имя"}
            if person
            else {"company_name": "Укажите наименование компании"}
        )
    elif person and not re.fullmatch(
        r"[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])[0-9]{6}", bin_code
    ):
        raise ValidationError({"bin": "Укажите ИИН - 12 цифр"})
    elif not re.fullmatch(r"[0-9]{12}", bin_code):
        raise ValidationError({"bin": "БИН/ИИН - 12 цифр"})
    elif not valid_bin(bin_code):
        raise ValidationError({"bin": "Такого БИН/ИИН не бывает. Проверьте цифры"})
    elif _lock_bin(bin_code) or (
        Company.objects.filter(bin=bin_code)
        # чужая непроверенная заявка с этим БИН не мешает тому, кто подтвердил его подписью
        .exclude(review__in=[Company.REJECTED, Company.DELETED, *([Company.PENDING] if signed else [])])
        .exists()
    ):
        raise ValidationError(
            {"bin": "Компания с этим БИН/ИИН уже есть. Попросите доступ у её администратора"}
        )
    if not 2 <= len(name) <= 150:
        raise ValidationError({"full_name": "Укажите имя (от 2 символов)"})
    if len(company) > 200:
        raise ValidationError({"company_name": "Слишком длинное название"})
    if attempt is not None:  # номер подтверждён мессенджером
        phone = attempt.phone
    else:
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


def _lock_bin(bin_code: str) -> bool:
    """Две одновременные регистрации с одним БИН идут по очереди: вторая увидит первую."""
    with connection.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", [f"signup-bin:{bin_code}"])
    return False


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


def _remember(user, company, attempt: MessengerLogin | None, data: dict, sign=None) -> None:
    """База номеров: чем подтверждён, согласия; чат Telegram сразу привязан к аккаунту."""
    now = timezone.now()
    SignupContact.objects.create(
        user=user, company=company, terms_at=now,
        verified_via=attempt.channel if attempt else "",
        verified_at=now if attempt else None,
        marketing_at=now if data.get("marketing") is True else None,
        person=_is_person(data, company.activity == Company.SOLO),
        ecp_role=sign.role if sign else "", ecp_at=now if sign else None,
    )  # fmt: skip
    if sign is not None:
        sign.used_at = now
        sign.save(update_fields=["used_at"])
    if attempt is not None:
        messenger_auth.finish(attempt)
        messenger_auth.link_chat(attempt, user, company)


@transaction.atomic
def register(data: dict, ip: str):
    """Регистрирует одиночку или компанию по типу ``activity`` (без типа - одиночку)."""
    attempt = messenger_auth.confirmed(data["secret"]) if data.get("secret") else None
    activity = data.get("activity") or Company.SOLO
    if activity == Company.SOLO:
        return register_solo(data, ip, attempt)
    if activity not in activities.PROFILE_MODULES:
        raise ValidationError({"activity": "Выберите, чем занимается компания"})
    sign = None
    if data.get("egov") and get_settings().egov_enabled:
        sign = egov.signed(data["egov"])
        data = _signed_data(data, sign)
    return register_company(data, activity, ip, attempt, sign)


@transaction.atomic
def register_company(data: dict, activity: str, ip: str, attempt=None, sign=None):
    """Компания с сайта: модули по типу, владелец - администратор. Доступ сразу, если личность
    подтверждена ЭЦП, иначе после подтверждения платформой."""
    row = get_settings()
    if activity not in open_activities():
        raise SignupClosed()
    plan = company_plan(row)
    clean = _clean(data, attempt, solo=False, signed=sign is not None)
    ip_hash = _guard(row, ip)
    user = _create_user(clean)
    company = create_company_with_defaults(
        clean["company_name"], user, activities.starting_modules(activity, plan.modules),
        bin=clean["bin"], plan=plan,
    )  # fmt: skip
    with tenant_context(company.id):
        LegalEntity.objects.filter(is_default=True).update(bin=clean["bin"], phone=clean["phone"])
    if sign is None and (row.company_approval or attempt is None):
        company.review = Company.PENDING
        company.save(update_fields=["review"])
    SignupLog.objects.create(ip_hash=ip_hash, phone_hash=_hash(clean["phone"]), company=company)
    _remember(user, company, attempt, data, sign)
    events.record(
        BillingEvent.COMPANY, company.pk, "signup",
        {"activity": activity, "review": company.review, "ecp": sign.role if sign else ""}, user,
    )  # fmt: skip
    return user, company


def settings_state(row) -> dict:
    """Настройки регистрации для журнала; текст условий - только объёмом."""
    keys = ("enabled", "plan_code", "company_enabled", "company_approval", "company_plan_code",
            "egov_enabled", "per_ip_per_day", "per_day_total")  # fmt: skip
    return {**{k: getattr(row, k) for k in keys}, "terms_text": _terms_mark(row.terms_text)}


def _terms_mark(text: str) -> str:
    """Короткая отметка версии условий: число знаков и первые знаки контрольной суммы."""
    return f"{len(text)} зн. / {hashlib.sha256(text.encode()).hexdigest()[:8]}" if text else ""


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
    twin = Company.objects.filter(bin=locked.bin, review=Company.APPROVED).exclude(pk=locked.pk)
    if decision == Company.APPROVED and locked.bin and twin.exists():
        raise ValidationError({"review": "Компания с этим БИН/ИИН уже работает"})
    was, locked.review = locked.review, decision
    locked.save(update_fields=["review"])
    if decision == Company.APPROVED:
        plan = locked.subscription.plan
        locked.subscription.delete()  # до подтверждения компания не работала: срок с нуля
        start_subscription(locked, plan)
        # владелец платформы проверил заявку сам: номер считается проверенным вручную
        contacts = SignupContact.objects.filter(company=locked)
        contacts.filter(verified_via="").update(
            verified_via=SignupContact.MANUAL, verified_at=timezone.now()
        )
        users = [c.user for c in contacts.select_related("user")]
        transaction.on_commit(lambda: messenger_auth.notify_approved(users))
    events.record(BillingEvent.COMPANY, locked.pk, "review", {"review": [was, decision]}, user)
    return locked


@transaction.atomic
def register_solo(data: dict, ip: str, attempt=None):
    """Регистрирует одиночку; возвращает (пользователь, компания)."""
    row = get_settings()
    plan = _plan(row)
    if not row.enabled or plan is None:
        raise SignupClosed()
    clean = _clean(data, attempt)
    ip_hash = _guard(row, ip)
    user = _create_user(clean)
    modules = [m for m in (plan.modules or []) if m not in ("forwarding",)]
    company = create_company_with_defaults(
        clean["company_name"], user, modules, plan=plan,
        owner_role=(SOLO_ROLE_NAME, SOLO_PERMISSIONS),
    )  # fmt: skip
    Company.objects.filter(pk=company.pk).update(activity=Company.SOLO)
    company.activity = Company.SOLO
    if attempt is None:  # номер никто не проверил: одиночку тоже открывает платформа
        company.review = Company.PENDING
        company.save(update_fields=["review"])
    from apps.drivers.models import Driver
    from apps.fleet.models import Vehicle

    with tenant_context(company.id):
        Driver.objects.create(full_name=clean["full_name"], phone=clean["phone"], user=user)
        if clean["plate"]:
            Vehicle.objects.create(plate=clean["plate"], kind=Vehicle.TRACTOR)
        if clean["trailer_plate"]:
            try:
                with transaction.atomic():
                    Vehicle.objects.create(plate=clean["trailer_plate"], kind=Vehicle.TRAILER)
            except LimitExceeded:  # тариф на одну единицу: регистрация важнее прицепа
                pass
    SignupLog.objects.create(ip_hash=ip_hash, phone_hash=_hash(clean["phone"]), company=company)
    _remember(user, company, attempt, data)
    return user, company
