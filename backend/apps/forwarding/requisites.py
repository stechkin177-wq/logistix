"""Банковские счета сторон: единый источник (BankAccount) и зеркало в столбцах bank/iban владельца.

Столбцы bank/iban у клиента, перевозчика и юрлица остаются для прежних читателей (API сторон,
документы). Они - только зеркало счёта по умолчанию: после любого изменения счетов владельца
sync_mirror обновляет их в той же транзакции. Прежний путь записи (PATCH стороны с bank/iban)
превращается в счёт по умолчанию через upsert_default_from_legacy.
"""

from django.db import transaction

from apps.core.models import LegalEntity

from .models import BankAccount, Carrier, Client

OWNER_FIELD = {Client: "client", Carrier: "carrier", LegalEntity: "legal_entity"}


def owner_field(owner) -> str:
    for model, field in OWNER_FIELD.items():
        if isinstance(owner, model):
            return field
    raise TypeError(f"Нет банковских счетов у {type(owner).__name__}")


def accounts_of(owner):
    return BankAccount.objects.filter(**{owner_field(owner): owner})


def sync_mirror(owner) -> None:
    """Записывает bank/iban счёта по умолчанию в столбцы владельца (пусто, если счетов нет)."""
    default = accounts_of(owner).filter(is_default=True).first()
    bank, iban = (default.bank, default.iban) if default else ("", "")
    type(owner)._base_manager.filter(pk=owner.pk).update(bank=bank, iban=iban)
    owner.bank, owner.iban = bank, iban


def _ensure_default(owner) -> None:
    rest = accounts_of(owner)
    if rest.exists() and not rest.filter(is_default=True).exists():
        first = rest.order_by("id").first()
        BankAccount.objects.filter(pk=first.pk).update(is_default=True)


def _ensure_currency_default(owner, currency: str) -> None:
    """В каждой валюте владельца, где есть счета, должен быть ровно один основной счёт."""
    if not currency:
        return
    rest = accounts_of(owner).filter(currency=currency)
    if rest.exists() and not rest.filter(is_currency_default=True).exists():
        first = rest.order_by("-is_default", "id").first()
        BankAccount.objects.filter(pk=first.pk).update(is_currency_default=True)


def account_for_currency(owner, currency: str):
    """Счёт для документа в валюте: основной для этой валюты, иначе счёт по умолчанию."""
    if owner is None:
        return None
    accounts = accounts_of(owner)
    found = None
    if currency:
        found = accounts.filter(currency=currency.upper(), is_currency_default=True).first()
    return found or accounts.filter(is_default=True).first()


def account_in_currency(owner, currency: str):
    """Счёт владельца именно в этой валюте (основной для валюты, иначе любой); нет - None.

    В отличие от account_for_currency не подменяет счётом по умолчанию в другой валюте: для
    документа с выбранной валютой реквизиты чужой валюты подставлять нельзя."""
    if owner is None or not currency:
        return None
    accounts = accounts_of(owner).filter(currency=currency.upper())
    return (
        accounts.filter(is_currency_default=True).first()
        or accounts.order_by("-is_default", "id").first()
    )


@transaction.atomic
def save_account(
    account: BankAccount, *, make_default: bool = False, make_currency_default: bool = False
) -> BankAccount:
    """Сохраняет счёт: первый счёт владельца - по умолчанию; «по умолчанию» у владельца один;
    основной для валюты - один на валюту (первый счёт в валюте становится основным)."""
    owner = account.owner
    others = accounts_of(owner).exclude(pk=account.pk)
    old_currency = ""
    if not account._state.adding:
        old_currency = (
            BankAccount.objects.filter(pk=account.pk).values_list("currency", flat=True).first()
            or ""
        )
    if account._state.adding and not others.exists():
        account.is_default = True
    if make_default or account.is_default:
        others.filter(is_default=True).update(is_default=False)  # до записи: уникальность
        account.is_default = True
    if account.currency:
        if make_currency_default or account.is_currency_default:
            others.filter(currency=account.currency, is_currency_default=True).update(
                is_currency_default=False
            )
            account.is_currency_default = True
        elif not others.filter(currency=account.currency, is_currency_default=True).exists():
            account.is_currency_default = True  # первый счёт в валюте
    else:
        account.is_currency_default = False
    account.save()
    _ensure_default(owner)
    if old_currency and old_currency != account.currency:
        _ensure_currency_default(owner, old_currency)
    _ensure_currency_default(owner, account.currency)
    sync_mirror(owner)
    return account


@transaction.atomic
def remove_account(account: BankAccount) -> None:
    owner, currency = account.owner, account.currency
    account.delete()
    _ensure_default(owner)
    _ensure_currency_default(owner, currency)
    sync_mirror(owner)


@transaction.atomic
def upsert_default_from_legacy(owner) -> None:
    """Прежняя запись bank/iban стороны -> счёт по умолчанию (создаётся или обновляется)."""
    bank, iban = owner.bank, owner.iban
    default = accounts_of(owner).filter(is_default=True).first()
    if default is None:
        if bank or iban:
            BankAccount.objects.create(
                **{owner_field(owner): owner}, bank=bank, iban=iban, is_default=True
            )
        return
    if (default.bank, default.iban) != (bank, iban):
        default.bank, default.iban = bank, iban
        default.save(update_fields=["bank", "iban"])
