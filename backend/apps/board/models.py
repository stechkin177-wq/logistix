"""Доска свободного транспорта: единственная осознанная поверхность вне изоляции компаний.

Таблицы ПЛАТФОРМЕННЫЕ (не TenantModel, без RLS): объявление читают экспедиторы чужих компаний.
Поэтому сюда копируются только публичные поля, которые перевозчик сам опубликовал; рейсы, расходы,
техника и водители остаются закрытыми. Доступ к строкам обеспечивается кодом (apps.board.api).
Принятый пробел (как у core.Company, Plan, SignupLog), см. apps/core/rls.py.
"""

from django.conf import settings
from django.db import models


class BoardSettings(models.Model):
    """Настройки доски (единственная строка; задаёт владелец платформы)."""

    enabled = models.BooleanField(default=True)
    ttl_hours = models.PositiveSmallIntegerField(default=48, help_text="Срок жизни публикации")
    contact_views_per_day = models.PositiveSmallIntegerField(
        default=30, help_text="Сколько разных контактов может открыть один пользователь за сутки"
    )
    max_active_per_company = models.PositiveSmallIntegerField(
        default=5, help_text="Сколько публикаций может быть активно у одной компании"
    )
    updated_at = models.DateTimeField(auto_now=True)


class City(models.Model):
    """Справочник городов с координатами (платформенный; правит владелец платформы).
    Нужен для поиска «в радиусе N км» и подсказки города при публикации."""

    name = models.CharField(max_length=120, unique=True)
    region = models.CharField(max_length=120, blank=True)
    lat = models.FloatField()
    lon = models.FloatField()

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "cities"

    def __str__(self):
        return self.name


class FleetListing(models.Model):
    """Публикация «готов к погрузке». Живёт ограниченное время, затем гаснет сама."""

    company = models.ForeignKey(
        "core.Company", on_delete=models.CASCADE, related_name="board_listings"
    )
    published_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    # публичные поля (копии, не ссылки на закрытые данные)
    city = models.CharField(max_length=120)
    region = models.CharField(max_length=120, blank=True)
    # координаты города на момент публикации (из справочника City; пусто, если города нет в нём)
    lat = models.FloatField(null=True, blank=True)
    lon = models.FloatField(null=True, blank=True)
    body_type = models.CharField(max_length=64, blank=True)
    capacity_kg = models.PositiveIntegerField(null=True, blank=True)
    volume_m3 = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    available_from = models.DateField()
    available_to = models.DateField(null=True, blank=True)
    directions = models.CharField(max_length=255, blank=True)
    comment = models.CharField(max_length=500, blank=True)
    # контакт на момент публикации (отдаётся только по кнопке «Показать контакт»)
    contact_phone = models.CharField(max_length=32)
    contact_email = models.EmailField(blank=True)
    consent_at = models.DateTimeField(help_text="Согласие на показ контактов другим участникам")
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(db_index=True)
    withdrawn_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["withdrawn_at", "expires_at"], name="board_active_idx")]
        ordering = ["-created_at"]


class ContactView(models.Model):
    """Журнал открытий контакта: кто, чей, когда (лимит в сутки и разбор жалоб)."""

    listing = models.ForeignKey(FleetListing, on_delete=models.CASCADE, related_name="views")
    viewer = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    viewer_company = models.ForeignKey(
        "core.Company", null=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
