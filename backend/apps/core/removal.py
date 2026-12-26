"""Удаление компании и номера владельцем платформы.

Рабочие данные компании (рейсы, отчёты, деньги) из базы не стираются: компания получает состояние
``deleted``, вход закрывается, а номер телефона, почта и БИН освобождаются для новой регистрации.
Прежние логины остаются в журнале платформы.
"""

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.billing import events
from apps.billing.models import BillingEvent, Subscription
from apps.core.models import Company, CompanyBranding, Membership, SignupContact
from apps.core.permissions_catalog import ADMIN_ROLE_NAME, SOLO_ROLE_NAME
from apps.core.tenancy import tenant_context


def _protect(user) -> None:
    if user.is_platform_admin:
        raise ValidationError(
            {"detail": "Здесь работает учётка Центра управления. Её и её компанию удалить нельзя"}
        )


def _close_login(user, left=None) -> str:
    """Закрывает вход и освобождает номер, если человек больше нигде не работает."""
    from apps.notifications.models import TelegramChat

    # временно отключён в другой живой компании - учётку не трогаем: там его могут включить снова
    other = Membership.objects.filter(user=user).exclude(company__review=Company.DELETED)
    if other.exclude(pk=getattr(left, "pk", None)).exists():
        return ""
    login = user.phone or user.email or ""
    user.is_active = False
    user.phone = None
    user.email = f"deleted-{user.pk}@removed.invalid"
    user.tokens_valid_after = timezone.now()
    user.save(update_fields=["is_active", "phone", "email", "tokens_valid_after"])
    TelegramChat.objects.filter(user=user).delete()
    return login


def _wipe_connections(company: Company) -> None:
    """Подключения удалённой компании больше не нужны: ключи, пароли и домен стираются."""
    from django.apps import apps

    CompanyBranding.objects.filter(company=company).update(custom_domain=None)
    with tenant_context(company.pk):
        apps.get_model("gps", "WialonAccount").objects.update(
            token_enc="", webhook_secret="", is_active=False
        )
        apps.get_model("mail", "MailAccount").objects.update(password_enc="", is_active=False)
        apps.get_model("ocr", "OcrSettings").objects.update(
            google_vision_key_enc="", ocr_space_key_enc="", gemini_key_enc=""
        )


@transaction.atomic
def remove_company(company: Company, by=None) -> None:
    from apps.board.models import FleetListing

    company = Company.objects.select_for_update().get(pk=company.pk)
    if company.review == Company.DELETED:
        return
    # отключённых раньше сотрудников тоже закрываем: иначе их номера остались бы заняты
    members = list(Membership.objects.filter(company=company).select_related("user").order_by("id"))
    for m in members:
        _protect(m.user)
    was, company.review = company.review, Company.DELETED
    company.save(update_fields=["review"])
    Membership.objects.filter(company=company).update(is_active=False)
    logins = [login for m in members if (login := _close_login(m.user))]
    SignupContact.objects.filter(company=company).delete()
    Subscription.objects.filter(company=company).update(status=Subscription.BLOCKED)
    _wipe_connections(company)
    FleetListing.objects.filter(company=company, withdrawn_at__isnull=True).update(
        withdrawn_at=timezone.now()
    )
    events.record(
        BillingEvent.COMPANY, company.pk, "delete",
        {"name": company.name, "bin": company.bin, "review": [was, company.review],
         "logins": logins}, by,
    )  # fmt: skip


@transaction.atomic
def remove_contact(contact: SignupContact, by=None) -> None:
    user, company = contact.user, contact.company
    _protect(user)
    if company is not None and company.review != Company.DELETED:
        with tenant_context(company.pk):  # роли под RLS
            others = list(
                Membership.objects.filter(company=company, is_active=True)
                .exclude(user=user)
                .select_related("role")
            )
            managed = any(
                m.role
                and (
                    (m.role.is_system and m.role.name in (ADMIN_ROLE_NAME, SOLO_ROLE_NAME))
                    # своя роль, с которой можно управлять сотрудниками и ролями
                    or {"users.update", "roles.update"} <= set(m.role.permissions or [])
                )
                for m in others
            )
        if not others:
            remove_company(company, by)
            return
        if not managed:
            raise ValidationError(
                {"detail": "Это единственный администратор компании. "
                 "Назначьте другого или удалите компанию в «Подписках»"}
            )  # fmt: skip
        Membership.objects.filter(company=company, user=user).update(is_active=False)
    contact.delete()
    left = Membership.objects.filter(company=company, user=user).first() if company else None
    login = _close_login(user, left)
    events.record(
        BillingEvent.COMPANY, company.pk if company else "", "contact_delete",
        {"name": user.full_name, "logins": [login] if login else []}, by,
    )  # fmt: skip
