"""Вход и регистрация через мессенджер: номер подтверждает сам человек, платных СМС нет.

Telegram: общий бот платформы просит «Поделиться номером». WhatsApp: номер берётся из входящего
сообщения с кодом. Мы ничего не рассылаем, поэтому накрутить расходы нельзя.
"""

import hashlib
import hmac
import logging
import re
import secrets
from datetime import timedelta
from urllib.parse import quote

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from apps.core.models import MessengerLogin, WhatsAppChannel
from apps.core.phone import normalize_phone

logger = logging.getLogger(__name__)

TTL = timedelta(minutes=10)  # подтвердить номер
SIGNUP_TTL = timedelta(minutes=30)  # заполнить анкету после подтверждения
KEEP = timedelta(days=1)
MAX_PER_IP_HOUR = 60  # за одним IP может сидеть целый офис или мобильный оператор
START_PREFIX = "login_"
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # без похожих O/0, I/1
CODE_LENGTH = 8
CODE_RE = re.compile(rf"\b[{ALPHABET}]{{{CODE_LENGTH}}}\b")


class TooManyAttempts(APIException):
    status_code = 429
    default_detail = "Слишком много попыток. Попробуйте позже"
    default_code = "too_many_attempts"


def _hash(value: str) -> str:
    key = settings.SECRET_KEY.encode()
    return hmac.new(key, f"messenger-login:{value}".encode(), hashlib.sha256).hexdigest()


def full_phone(raw: str) -> str:
    """Номер из мессенджера всегда международный, но бывает без «+»: без него 10-значный
    иностранный номер выглядел бы как +7. Не +7 - ValueError."""
    return normalize_phone("+" + re.sub(r"[^0-9]", "", str(raw)))


# --- каналы ----------------------------------------------------------------------------------


def whatsapp() -> WhatsAppChannel:
    return WhatsAppChannel.objects.first() or WhatsAppChannel.objects.create()


def channels() -> list[str]:
    from apps.notifications import bot

    out = []
    if bot.configured() and bot.get_bot().bot_username:
        out.append(MessengerLogin.TELEGRAM)
    row = whatsapp()
    if row.phone and row.app_secret_enc and row.webhook_ok:
        out.append(MessengerLogin.WHATSAPP)
    return out


def device_name(agent: str) -> str:
    """«Chrome, Windows» - чтобы человек узнал свой вход в сообщении бота."""

    def pick(pairs):
        return next((name for mark, name in pairs if mark in agent), "")

    browser = pick([
        ("YaBrowser", "Яндекс Браузер"), ("Edg", "Edge"), ("OPR", "Opera"),
        ("SamsungBrowser", "Samsung"), ("Firefox", "Firefox"), ("FxiOS", "Firefox"),
        ("CriOS", "Chrome"), ("Chrome", "Chrome"), ("Safari", "Safari"),
    ])  # fmt: skip
    system = pick([
        ("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"),
        ("Windows", "Windows"), ("Mac OS", "Mac"), ("Linux", "Linux"),
    ])  # fmt: skip
    return ", ".join(x for x in (browser, system) if x)


# --- попытка входа ---------------------------------------------------------------------------


def start(channel: str, ip: str, agent: str, app_name: str) -> tuple[str, str, MessengerLogin]:
    """Новая попытка: (секрет браузера, ссылка в мессенджер, запись)."""
    if channel not in channels():
        raise ValidationError({"channel": "Этот способ входа не подключён"})
    now = timezone.now()
    MessengerLogin.objects.filter(created_at__lt=now - KEEP).delete()
    ip_hash = _hash(ip or "unknown")
    hour = MessengerLogin.objects.filter(ip_hash=ip_hash, created_at__gte=now - timedelta(hours=1))
    if hour.count() >= MAX_PER_IP_HOUR:
        raise TooManyAttempts()
    secret = secrets.token_urlsafe(32)
    code = "".join(secrets.choice(ALPHABET) for _ in range(CODE_LENGTH))
    row = MessengerLogin.objects.create(
        channel=channel, code=code, secret_hash=_hash(secret), ip_hash=ip_hash,
        device=device_name(agent or "")[:80], expires_at=now + TTL,
    )  # fmt: skip
    if channel == MessengerLogin.TELEGRAM:
        from apps.notifications import bot

        link = f"https://t.me/{bot.get_bot().bot_username}?start={START_PREFIX}{code}"
    else:
        text = quote(f"Подтверждаю вход в {app_name}: {code}")
        link = f"https://wa.me/{whatsapp().phone}?text={text}"
    return secret, link, row


def find(secret) -> MessengerLogin | None:
    """Действующая попытка этого браузера (под блокировкой) или None."""
    if not isinstance(secret, str) or not secret:
        return None
    return (
        MessengerLogin.objects.select_for_update()
        .filter(secret_hash=_hash(secret), used_at=None, expires_at__gt=timezone.now())
        .first()
    )


def confirmed(secret) -> MessengerLogin:
    row = find(secret)
    if row is None or not row.phone:
        raise ValidationError({"secret": "Подтверждение номера устарело. Начните вход заново"})
    return row


def finish(row: MessengerLogin) -> None:
    row.used_at = timezone.now()
    row.save(update_fields=["used_at"])


def _confirm(row: MessengerLogin, raw_phone: str) -> bool:
    try:
        row.phone, row.failure = full_phone(raw_phone), ""
    except ValueError:
        row.failure = "foreign" if raw_phone else "hidden"
    row.expires_at = timezone.now() + SIGNUP_TTL
    row.save(update_fields=["phone", "failure", "expires_at"])
    return not row.failure


def _waiting(channel: str):
    return MessengerLogin.objects.filter(
        channel=channel, phone="", failure="", used_at=None, expires_at__gt=timezone.now()
    )


# --- Telegram --------------------------------------------------------------------------------

SHARE = {
    "keyboard": [[{"text": "Поделиться номером", "request_contact": True}]],
    "resize_keyboard": True,
    "one_time_keyboard": True,
}
HIDE = {"remove_keyboard": True}
EXPIRED = "Ссылка для входа устарела. Вернитесь на сайт и начните заново."


def telegram_start(chat_id: int, code: str) -> tuple[str, dict]:
    row = _waiting(MessengerLogin.TELEGRAM).filter(code=code).first()
    if row is None or (row.chat_id and row.chat_id != chat_id):
        return EXPIRED, HIDE
    row.chat_id = chat_id
    row.save(update_fields=["chat_id"])
    where = f" ({row.device})" if row.device else ""
    return (
        f"Вход на сайт{where}.\n\nНажмите «Поделиться номером» под строкой ввода. "
        "Если вы не входили на сайт, ничего не нажимайте.",
        SHARE,
    )


def telegram_contact(chat_id: int, message: dict) -> tuple[str, dict]:
    """Контакт принимается только свой: чужой можно переслать из записной книжки."""
    contact = message.get("contact") or {}
    sender = (message.get("from") or {}).get("id")
    if not sender or contact.get("user_id") != sender:
        return "Нужен ваш собственный номер: нажмите кнопку «Поделиться номером».", SHARE
    row = _waiting(MessengerLogin.TELEGRAM).filter(chat_id=chat_id).order_by("-id").first()
    if row is None:
        return EXPIRED, HIDE
    if not _confirm(row, contact.get("phone_number") or ""):
        return "Пока принимаем только номера, которые начинаются с +7.", HIDE
    return "Номер подтверждён. Вернитесь на сайт, он откроется сам.", HIDE


def link_chat(row: MessengerLogin, user, company) -> None:
    """Чат, из которого подтвердили номер, сразу получает уведомления (занятый не трогаем)."""
    from apps.notifications.models import TelegramChat

    if row.channel != MessengerLogin.TELEGRAM or row.chat_id is None:
        return
    if not TelegramChat.objects.filter(chat_id=row.chat_id).exists():
        TelegramChat.objects.create(user=user, chat_id=row.chat_id, company=company)


def notify_approved(users) -> None:
    """«Доступ открыт» в Telegram тем, у кого есть чат; сбой доставки одобрению не мешает."""
    from apps.notifications import bot
    from apps.notifications.models import TelegramChat

    try:
        if not bot.configured():
            return
        for chat in TelegramChat.objects.filter(user__in=users):
            bot.send(chat.chat_id, "Заявка подтверждена, доступ открыт.", bot.web_url("/login"))
    except Exception:  # noqa: BLE001
        logger.warning("Сообщение об открытии доступа не отправлено")


# --- WhatsApp --------------------------------------------------------------------------------


def whatsapp_signed(body: bytes, header: str) -> bool:
    from apps.ocr import crypto

    secret = crypto.decrypt(whatsapp().app_secret_enc)
    if not secret or not header.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(header.removeprefix("sha256=").encode(), expected.encode())


def whatsapp_update(data: dict) -> None:
    """Входящие сообщения Meta: ищем код попытки, номер - отправитель."""
    for entry in data.get("entry") or []:
        for change in entry.get("changes") or []:
            for message in (change.get("value") or {}).get("messages") or []:
                text = str((message.get("text") or {}).get("body") or "")
                match = CODE_RE.search(text)
                if match is None:
                    continue
                with transaction.atomic():
                    row = (
                        _waiting(MessengerLogin.WHATSAPP)
                        .select_for_update()
                        .filter(code=match.group())
                        .first()
                    )
                    if row is not None:
                        _confirm(row, str(message.get("from") or ""))
