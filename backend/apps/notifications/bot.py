"""Общий Telegram-бот платформы: подключение, привязка чатов по коду, отправка сообщений."""

import hashlib
import hmac
import logging
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.core import messenger_auth
from apps.core.models import Membership
from apps.ocr import crypto

from . import telegram
from .models import (
    DeliveryLog,
    TelegramAttempt,
    TelegramBot,
    TelegramChat,
    TelegramLinkCode,
    TelegramPending,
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
            user=user,
            defaults={
                "chat_id": chat_id,
                "display_name": display_name[:120],
                "company": row.company,
            },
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
    if update.get("callback_query"):
        try:
            handle_callback(update["callback_query"])
        except Exception:  # noqa: BLE001 - сбой одной кнопки не должен вызывать повтор доставки
            logger.exception("Ошибка обработки кнопки Telegram")
        return
    message = update.get("message") or {}
    chat = message.get("chat") or {}
    if chat.get("type") != "private" or "id" not in chat:
        return
    chat_id = int(chat["id"])
    text = (message.get("text") or "").strip()
    name = " ".join(x for x in (chat.get("first_name"), chat.get("last_name")) if x)
    linked = TelegramChat.objects.filter(chat_id=chat_id).exists()
    start = f"/start {messenger_auth.START_PREFIX}"
    if message.get("contact") or text.startswith(start):  # вход на сайт с подтверждением номера
        reply, markup = (
            messenger_auth.telegram_contact(chat_id, message)
            if message.get("contact")
            else messenger_auth.telegram_start(chat_id, text[len(start) :].strip())
        )
        try:
            _reply(chat_id, reply, markup)
        except telegram.TelegramError:
            logger.warning("Ответ боту не отправлен (chat %s)", chat_id)
        return
    if message.get("photo") or _image_document(message):
        try:
            handle_photo(chat_id, message)
        except telegram.TelegramError:
            logger.warning("Приём фото из Telegram не удался (chat %s)", chat_id)
        except Exception:  # noqa: BLE001
            logger.exception("Ошибка приёма фото из Telegram")
        return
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


# --- приём фото документов от водителя --------------------------------------------------------

MAX_PENDING_PER_HOUR = 10
PENDING_TTL = timedelta(hours=24)
REQUIRED_MODULES = {"ocr", "driver_app", "notifications"}


def _image_document(message: dict) -> dict | None:
    doc = message.get("document") or {}
    return doc if str(doc.get("mime_type", "")).startswith("image/") else None


def _reply(chat_id: int, text: str, markup: dict | None = None) -> dict:
    payload: dict = {"chat_id": chat_id, "text": text[:4000]}
    if markup:
        payload["reply_markup"] = markup
    return telegram.api_call(token(), "sendMessage", payload, timeout=SEND_TIMEOUT)


def _driver_of(user):
    from apps.core.models import Membership
    from apps.core.tenancy import get_current_company_id
    from apps.drivers.models import Driver

    if not Membership.objects.filter(
        user=user, company_id=get_current_company_id(), is_active=True
    ).exists():
        return None  # сотрудника отключили: бот документы больше не принимает
    return Driver.objects.filter(user=user).exclude(status=Driver.INACTIVE).first()


def _pick_photo(message: dict, limit: int) -> tuple[str, int]:
    """Файл-картинка либо самое крупное фото, которое помещается в лимит (иначе самое мелкое)."""
    document = _image_document(message)
    if document:
        return document["file_id"], int(document.get("file_size") or 0)
    photos = message["photo"]
    fitting = [p for p in photos if int(p.get("file_size") or 0) <= limit]
    best = fitting[-1] if fitting else photos[0]
    return best["file_id"], int(best.get("file_size") or 0)


def handle_photo(chat_id: int, message: dict) -> None:
    """Фото (или файл-картинка) от привязанного водителя: выбор типа кнопками и отправка отчёта."""
    from apps.core.tenancy import tenant_context
    from apps.forwarding.trips.resources import effective_modules
    from apps.ocr import services as ocr_services

    chat = TelegramChat.objects.select_related("user", "company").filter(chat_id=chat_id).first()
    if chat is None or chat.company_id is None:
        _reply(chat_id, "Сначала привяжите Telegram: отправьте сюда код привязки из приложения.")
        return
    file_id, size = _pick_photo(message, ocr_services.MAX_BYTES)
    if size > ocr_services.MAX_BYTES:
        _reply(chat_id, "Файл больше 4 МБ. Отправьте фото как обычное изображение (не файлом).")
        return
    with tenant_context(chat.company_id):
        if not REQUIRED_MODULES <= effective_modules(chat.company_id):
            _reply(chat_id, "Приём документов через Telegram не подключён в вашей компании.")
            return
        if _driver_of(chat.user) is None:
            _reply(chat_id, "Приём фото документов доступен водителям.")
            return
        hour_ago = timezone.now() - timedelta(hours=1)
        if TelegramPending.objects.filter(chat_id=chat_id, created_at__gt=hour_ago).count() >= (
            MAX_PENDING_PER_HOUR
        ):
            _reply(chat_id, "Слишком много фото за час. Попробуйте позже.")
            return
        types = [t for t in ocr_services.ensure_doc_types() if t.is_active and t.driver_visible]
    if not types:
        _reply(chat_id, "Типы документов для водителей не настроены. Обратитесь в офис.")
        return
    pending = TelegramPending.objects.create(
        user=chat.user, company=chat.company, chat_id=chat_id, file_id=file_id
    )
    if len(types) == 1:
        _reply(chat_id, process_pending(pending.pk, types[0].code, chat_id))
        return
    rows = [[{"text": t.name[:30], "callback_data": f"d:{pending.pk}:{t.code}"}] for t in types]
    _reply(chat_id, "Что это за документ?", {"inline_keyboard": rows})


def handle_callback(cb: dict) -> None:
    """Нажатие кнопки типа документа: скачивание фото, распознавание, ответ водителю."""
    data = str(cb.get("data") or "")
    message = cb.get("message") or {}
    chat_id = int((message.get("chat") or {}).get("id") or 0)
    parts = data.split(":", 2)
    answer = {"callback_query_id": cb.get("id")}
    if len(parts) != 3 or parts[0] != "d" or not parts[1].isdigit() or not chat_id:
        telegram.api_call(token(), "answerCallbackQuery", answer)
        return
    telegram.api_call(token(), "answerCallbackQuery", {**answer, "text": "Принято, читаю..."})
    result = process_pending(int(parts[1]), parts[2], chat_id)
    if message.get("message_id"):
        try:  # убираем кнопки под сообщением, чтобы не нажимали повторно
            telegram.api_call(
                token(),
                "editMessageReplyMarkup",
                {
                    "chat_id": chat_id,
                    "message_id": message["message_id"],
                    "reply_markup": {"inline_keyboard": []},
                },
            )
        except telegram.TelegramError:
            pass
    _reply(chat_id, result)


def _summary(doc, doc_type, trip) -> str:
    from apps.ocr.models import ScannedDocument

    head = f"Отправлено в офис: {doc_type.name}" + (f", рейс {trip.number}" if trip else "")
    if doc.status == ScannedDocument.FAILED:
        return f"{head}.\nРаспознать не удалось, офис увидит фото и разберёт вручную."
    if doc_type.handler == "sheet":
        flagged = len((doc.sheet or {}).get("flags") or {})
        return head + (f".\nЗначений для проверки: {flagged}." if flagged else ".")
    labels = (("amount", "Сумма"), ("liters", "Литры"))
    parts = [f"{label}: {doc.fields[key]}" for key, label in labels if doc.fields.get(key)]
    return head + (".\n" + ", ".join(parts) if parts else ".")


def process_pending(pending_id: int, type_code: str, chat_id: int) -> str:
    """Отправляет ожидающее фото как отчёт водителя; возвращает текст ответа боту."""
    from apps.core.tenancy import tenant_context
    from apps.drivers import mobile
    from apps.ocr import services as ocr_services
    from apps.ocr.models import ScannedDocument

    with transaction.atomic():
        pending = (
            TelegramPending.objects.select_for_update()
            .select_related("user", "company")
            .filter(pk=pending_id, chat_id=chat_id)
            .first()
        )
        if pending is None or pending.created_at < timezone.now() - PENDING_TTL:
            return "Фото устарело. Отправьте его ещё раз."
        if pending.done:
            return "Это фото уже отправлено."
        pending.done = True
        pending.save(update_fields=["done"])
    user = pending.user
    with tenant_context(pending.company_id):
        driver = _driver_of(user)
        doc_type = ocr_services.doc_type_or_none(type_code, for_driver=True)
        if driver is None or doc_type is None:
            return "Этот тип документа недоступен."
        try:
            data = telegram.download(token(), pending.file_id, ocr_services.MAX_BYTES)
        except telegram.TelegramError as exc:
            return f"Не удалось получить фото: {exc}"
        content_type = ocr_services.sniff(data)
        if content_type is None:
            return "Нужна картинка JPEG или PNG."
        trip = (
            mobile.my_trips(driver)
            .filter(status__code__in=mobile.ACTIVE_CODES)
            .order_by("-id")
            .first()
        )
        try:
            with transaction.atomic():
                doc = ocr_services.scan(
                    data, content_type, "telegram.jpg", doc_type.code, user,
                    driver=driver, trip=trip, source=ScannedDocument.DRIVER_APP,
                    vehicle=trip.vehicle if trip else None, route=mobile._route_of(trip),
                )  # fmt: skip
        except Exception as exc:  # noqa: BLE001 - лимит тарифа и прочие отказы - текстом водителю
            detail = getattr(exc, "detail", None) or str(exc)
            return f"Не удалось отправить: {str(detail)[:200]}"
    return _summary(doc, doc_type, trip)
