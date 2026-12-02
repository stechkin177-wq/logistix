"""Напоминания по доске: «Всё ещё свободен?» перед гашением публикации и сигнал об открытии контакта.

Уведомления уходят в компанию автора объявления (его правила, модуль notifications и личные
настройки); сбой уведомления никогда не ломает основное действие."""

import logging
from datetime import timedelta

from django.utils import timezone

from apps.core.tenancy import tenant_context

logger = logging.getLogger(__name__)

REMIND_BEFORE = timedelta(hours=24)  # планировщик идёт раз в сутки: окно не меньше суток


def send_still_free_reminders(now=None) -> int:
    """Автору активной публикации, которая погаснет в ближайшие сутки: одно напоминание на срок
    жизни (после продления срок новый - напомним снова). Возвращает число отправленных."""
    from apps.notifications import services as ns
    from apps.notifications.models import SentMarker

    from .models import FleetListing

    now = now or timezone.now()
    rows = FleetListing.objects.filter(
        withdrawn_at__isnull=True, expires_at__gt=now, expires_at__lte=now + REMIND_BEFORE,
        published_by__isnull=False,
    ).select_related("published_by")  # fmt: skip
    sent = 0
    for listing in rows:
        with tenant_context(listing.company_id):
            key = f"board.still_free:{listing.pk}:{int(listing.expires_at.timestamp() * 1000)}"
            if SentMarker.objects.filter(key=key).exists():
                continue
            SentMarker.objects.create(key=key)
            ns.notify(
                "board.still_free", [listing.published_by],
                {"city": listing.city, "listing_id": listing.pk}, link="/board",
            )  # fmt: skip
            sent += 1
    return sent


def contact_opened(listing, viewer_company) -> None:
    """Автору: его контакт открыла компания (один сигнал на пару объявление + компания)."""
    from apps.notifications import services as ns
    from apps.notifications.models import SentMarker

    if listing.published_by_id is None:
        return
    try:
        with tenant_context(listing.company_id):
            key = f"board.contact:{listing.pk}:{viewer_company.pk}"
            if SentMarker.objects.filter(key=key).exists():
                return
            SentMarker.objects.create(key=key)
            ns.notify(
                "board.contact_opened", [listing.published_by],
                {"company": viewer_company.name, "city": listing.city, "listing_id": listing.pk},
                link="/board",
            )  # fmt: skip
    except Exception:  # noqa: BLE001 - сигнал не должен ронять открытие контакта
        logger.exception("Уведомление об открытии контакта не отправлено")
