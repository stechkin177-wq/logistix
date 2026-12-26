"""Одноразовая ссылка первоначальной установки пароля (и сброса администратором сервера).

Постоянный пароль никому не передаётся: администратор сервера создаёт аккаунт без пароля и выдаёт
ссылку, человек сам выбирает пароль. Используется токен Django (PasswordResetTokenGenerator):
привязан к хэшу пароля, поэтому после установки пароля ссылка перестаёт работать; срок -
PASSWORD_RESET_TIMEOUT (PASSWORD_SETUP_TIMEOUT_SECONDS, по умолчанию 3 дня).
"""

from django.contrib.auth.tokens import PasswordResetTokenGenerator
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode

from .models import Membership, User


class PasswordLinkTokens(PasswordResetTokenGenerator):
    """Ссылка действует, пока состав компаний аккаунта тот же, что при выдаче: человека подключили
    ещё к одной компании - прежняя ссылка больше не подходит, нужна новая."""

    def _make_hash_value(self, user, timestamp):
        companies = sorted(Membership.objects.filter(user=user).values_list("company_id", flat=True))
        scope = f"{int(user.is_platform_admin)}:{companies}"
        return f"{super()._make_hash_value(user, timestamp)}{scope}"


link_tokens = PasswordLinkTokens()


def make_link_parts(user: User) -> tuple[str, str]:
    return urlsafe_base64_encode(force_bytes(user.pk)), link_tokens.make_token(user)


def setup_url(user: User, base_url: str) -> str:
    uid, token = make_link_parts(user)
    return f"{base_url.rstrip('/')}/setup-password?uid={uid}&token={token}"


def user_for(uid: str, token: str) -> User | None:
    """Пользователь по ссылке, если токен действителен (не истёк и пароль не менялся)."""
    try:
        pk = int(urlsafe_base64_decode(uid).decode())
    except (ValueError, TypeError, UnicodeDecodeError):
        return None
    user = User.objects.filter(pk=pk, is_active=True).first()
    if user is None or not link_tokens.check_token(user, token):
        return None
    return user
