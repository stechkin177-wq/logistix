"""Общий Telegram-бот платформы: подключение, привязка чатов по коду, отправка сообщений."""

import hashlib
import hmac
import logging
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.core.models import Membership
from apps.ocr import crypto

from . import telegram
from .models import (
    DeliveryLog,
    TelegramAttempt,
    TelegramBot,
    TelegramChat,
    TelegramLinkCode,
)

logger = logging.getLogger(__name__)

CODE_TTL = timedelta(minutes=10)
MAX_FAILS = 5  # неверных кодов с одного чата за окно
FAIL_WINDOW = timedelta(hours=1)
SEND_TIMEOUT = 4


def get_bot() -> TelegramBot:
    bot = TelegramBot.objects.first()
    return bot or TelegramBot.objects.create()


def token() -> str:
    return crypto.decrypt(get_bot().token_enc)


def configured() -> bool:
    bot = get_bot()
    return bool(bot.token_enc and bot.webhook_ok)


# --- подключение бота (настройки платформы) ------------------------------------------------------


def connect(new_token: str, public_api_url: str) -> TelegramBot:
    """Проверяет токен (getMe), сохраняет его зашифрованным и регистрирует вебхук."""
    new_token = new_token.strip()
    me = telegram.api_call(new_token, "getMe")
    bot = get_bot()
    bot.token_enc = crypto.encrypt(new_token)
    bot.bot_username = (me.get("username") or "")[:64]
    bot.webhook_path = secrets.token_urlsafe(24)
    bot.webhook_secret = secrets.token_urlsafe(32)
    bot.webhook_ok = False
    bot.last_error = ""
    bot.save()
    base = (settings.PUBLIC_API_URL or public_api_url).rstrip("/")
    try:
        telegram.api_call(
            new_token,
            "setWebhook",
            {
                "url": f"{base}/api/telegram/webhook/{bot.webhook_path}/",
                "secret_token": bot.webhook_secret,
                "allowed_updates": ["message", "callback_query"],
                "drop_pending_updates": True,
            },
        )
    except telegram.TelegramError as exc:
        bot.last_error = str(exc)[:300]
        bot.save(update_fields=["last_error", "updated_at"])
        raise
    bot.webhook_ok = True
    bot.save(update_fields=["webhook_ok", "updated_at"])
    return bot


def disconnect() -> None:
    bot = get_bot()
    current = crypto.decrypt(bot.token_enc)
    if current:
        try:
            telegram.api_call(current, "deleteWebhook")
        except telegram.TelegramError:
            logger.warning("Вебхук Telegram не удалён при отключении")
    bot.token_enc = bot.bot_username = bot.webhook_path = bot.webhook_secret = ""
    bot.webhook_ok = False
    bot.last_error = ""
    bot.save()


# --- привязка чата ---------------------------------------------------------------------------


def _hash(code: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), code.encode(), hashlib.sha256).hexdigest()


def create_link_code(user, company) -> tuple[str, TelegramLinkCode]:
    """Новый шестизначный код; прежние неиспользованные коды пользователя гасятся."""
    TelegramLinkCode.objects.filter(user=user, used_at__isnull=True).delete()
    for _ in range(10):
        code = f"{secrets.randbelow(1_000_000):06d}"
        digest = _hash(code)
        if not TelegramLinkCode.objects.filter(code_hash=digest).exists():
            row = TelegramLinkCode.objects.create(
                user=user, company=company, code_hash=digest,
                expires_at=timezone.now() + CODE_TTL,
            )  # fmt: skip
            return code, row
    raise RuntimeError("Не удалось выпустить код привязки")


def _blocked(chat_id: int) -> bool:
    row = TelegramAttempt.objects.filter(chat_id=chat_id).first()
    return bool(row and row.blocked_until and row.blocked_until > timezone.now())


def _register_fail(chat_id: int) -> None:
    now = timezone.now()
    row, _ = TelegramAttempt.objects.get_or_create(chat_id=chat_id)
    if now - row.window_start > FAIL_WINDOW:
        row.fails, row.window_start, row.blocked_until = 0, now, None
    row.fails += 1
    if row.fails >= MAX_FAILS:
        row.blocked_until = now + FAIL_WINDOW
    row.save()


def link_chat(chat_id: int, code: str, display_name: str = "") -> str:
    """Привязывает чат по коду; возвращает ответ боту (на русском)."""
    code = code.strip()
    if _blocked(chat_id):
        return "Слишком много неверных попыток. Попробуйте позже."
    if len(code) != 6 or not code.isdigit():
        return "Отправьте шестизначный код привязки из приложения."
    with transaction.atomic():
        row = (
            TelegramLinkCode.objects.select_for_update()
            .select_related("user", "company")
            .filter(code_hash=_hash(code), used_at__isnull=True, expires_at__gt=timezone.now())
            .first()
        )
        if row is None:
            _register_fail(chat_id)
            return "Код неверный или устарел. Получите новый в приложении."
        user = row.user
        active = Membership.objects.filter(user=user, company=row.company, is_active=True).exists()
        if not user.is_active or not active:
            _register_fail(chat_id)
            return "Код недействителен."
        TelegramChat.objects.filter(chat_id=chat_id).exclude(user=user).delete()
        TelegramChat.objects.update_or_create(
            user=user, defaults={"chat_id": chat_id, "display_name": display_name[:120]}
        )
        row.used_at = timezone.now()
        row.save(update_fields=["used_at"])
        TelegramAttempt.objects.filter(chat_id=chat_id).delete()
    name = user.full_name or user.email or user.phone or ""
    return f"Готово! Чат привязан: {name}. Теперь уведомления будут приходить сюда."


def unlink(user) -> None:
    TelegramChat.objects.filter(user=user).delete()
    TelegramLinkCode.objects.filter(user=user, used_at__isnull=True).delete()


# --- приём обновлений (вебхук) и отправка ----------------------------------------------------


def send(chat_id: int, text: str, link_url: str = "") -> None:
    payload: dict = {"chat_id": chat_id, "text": text[:4000], "disable_web_page_preview": True}
    if link_url:
        payload["reply_markup"] = {"inline_keyboard": [[{"text": "Открыть", "url": link_url}]]}
    telegram.api_call(token(), "sendMessage", payload, timeout=SEND_TIMEOUT)


def handle_update(update: dict) -> None:
    """Обработка одного обновления. Реагирует только на личные сообщения; сбои не поднимаются."""
    message = update.get("message") or {}
    chat = message.get("chat") or {}
    if chat.get("type") != "private" or "id" not in chat:
        return
    chat_id = int(chat["id"])
    text = (message.get("text") or "").strip()
    name = " ".join(x for x in (chat.get("first_name"), chat.get("last_name")) if x)
    linked = TelegramChat.objects.filter(chat_id=chat_id).exists()
    if text.startswith("/start"):
        code = text[len("/start") :].strip()
        reply = (
            link_chat(chat_id, code, name)
            if code
            else "Здравствуйте! Чтобы получать уведомления, отправьте сюда код привязки из "
            "приложения (Настройки уведомлений или Профиль)."
        )
    elif text:
        reply = link_chat(chat_id, text, name) if not linked else "Принято."
    else:
        reply = "Отправьте код привязки текстом."
    try:
        send(chat_id, reply)
    except telegram.TelegramError:
        logger.warning("Ответ боту не отправлен (chat %s)", chat_id)


def web_url(path: str) -> str:
    base = settings.WEB_BASE_URL or (settings.CORS_ALLOWED_ORIGINS or [""])[0]
    return f"{base.rstrip('/')}{path}" if base and path else ""


def deliver(user, event_code: str, title: str, body: str, link: str) -> None:
    """Сообщение пользователю в привязанный чат; результат пишется в журнал компании."""
    chat = TelegramChat.objects.filter(user=user).first()
    if chat is None or not configured():
        return
    text = f"{title}\n{body}".strip()
    try:
        send(chat.chat_id, text, web_url(link))
        DeliveryLog.objects.create(user=user, event=event_code, ok=True)
    except telegram.TelegramError as exc:
        if exc.blocked:
            chat.delete()  # пользователь заблокировал бота: привязка снята
        DeliveryLog.objects.create(user=user, event=event_code, ok=False, error=str(exc)[:300])
    except Exception:  # noqa: BLE001 - доставка не должна ронять основное действие
        logger.exception("Доставка в Telegram не удалась")
