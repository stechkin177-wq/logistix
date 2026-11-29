"""Модуль notifications: правила компании, личные настройки и сами уведомления."""

from django.conf import settings
from django.db import models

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
