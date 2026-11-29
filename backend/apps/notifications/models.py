"""Модуль notifications: правила компании, личные настройки и сами уведомления."""

from django.conf import settings
from django.db import models
from django.utils import timezone

from apps.core.models import TenantModel


class NotificationRule(TenantModel):
    """Правило компании для события из каталога (создаётся лениво со значениями по умолчанию)."""

    event = models.CharField(max_length=40)
    enabled = models.BooleanField(default=True)
    channel_app = models.BooleanField(default=True)  # колокольчик в приложении
    channel_telegram = models.BooleanField(default=True)  # доставка в Telegram (при привязке)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["company", "event"], name="notifrule_company_event_uniq"
            )
        ]


class NotificationPreference(TenantModel):
    """Личные настройки пользователя в компании: каналы можно выключить у себя."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    channel_app = models.BooleanField(default=True)
    channel_telegram = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["company", "user"], name="notifpref_company_user_uniq")
        ]


class Notification(TenantModel):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    event = models.CharField(max_length=40)
    title = models.CharField(max_length=255)
    body = models.CharField(max_length=500, blank=True)
    params = models.JSONField(default=dict, blank=True)  # поля события (для перевода в приложении)
    link = models.CharField(max_length=200, blank=True)  # путь в приложении
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["company", "user", "-created_at"], name="notif_user_time_idx")
        ]


# --- Telegram: общий бот платформы. Таблицы без company_id: бот и привязки чатов принадлежат
# платформе (вебхук приходит без контекста компании), поэтому RLS на них не включается. -----------


class TelegramBot(models.Model):
    """Единственная запись: токен общего бота (зашифрован) и состояние вебхука."""

    token_enc = models.TextField(blank=True)
    bot_username = models.CharField(max_length=64, blank=True)
    webhook_path = models.CharField(max_length=64, blank=True)  # секретный фрагмент адреса
    webhook_secret = models.CharField(max_length=64, blank=True)  # заголовок от Telegram
    webhook_ok = models.BooleanField(default=False)
    last_error = models.CharField(max_length=300, blank=True)
    updated_at = models.DateTimeField(auto_now=True)


class TelegramLinkCode(models.Model):
    """Одноразовый код привязки чата к пользователю; хранится только хэш."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    company = models.ForeignKey("core.Company", on_delete=models.CASCADE, related_name="+")
    code_hash = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class TelegramChat(models.Model):
    """Привязанный чат пользователя (один чат на пользователя, один пользователь на чат)."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="telegram_chat"
    )
    chat_id = models.BigIntegerField(unique=True)
    display_name = models.CharField(max_length=120, blank=True)
    # компания, в которой выпущен код привязки: в ней принимаются фото документов
    company = models.ForeignKey(
        "core.Company", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    linked_at = models.DateTimeField(auto_now_add=True)


class TelegramAttempt(models.Model):
    """Неудачные попытки ввести код с одного чата: защита от перебора."""

    chat_id = models.BigIntegerField(unique=True)
    fails = models.PositiveSmallIntegerField(default=0)
    window_start = models.DateTimeField(default=timezone.now)
    blocked_until = models.DateTimeField(null=True, blank=True)


class DeliveryLog(TenantModel):
    """Журнал внешней доставки уведомлений (Telegram): успех или причина сбоя."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    event = models.CharField(max_length=40)
    channel = models.CharField(max_length=16, default="telegram")
    ok = models.BooleanField(default=False)
    error = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-id"]


class TelegramPending(models.Model):
    """Фото из Telegram, ожидающее выбора типа документа (кнопки под сообщением бота)."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    company = models.ForeignKey("core.Company", on_delete=models.CASCADE, related_name="+")
    chat_id = models.BigIntegerField()
    file_id = models.CharField(max_length=255)
    done = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["chat_id", "-created_at"], name="tgpending_chat_time_idx")]


class SentMarker(TenantModel):
    """Метка «уже отправлено» для разовых уведомлений (напоминание по рейсу не повторяется)."""

    key = models.CharField(max_length=80)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["company", "key"], name="sentmarker_company_key_uniq")
        ]
