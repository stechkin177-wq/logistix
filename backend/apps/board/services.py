import math
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from .models import BoardSettings, City, ContactView, FleetListing


class BoardClosed(APIException):
    status_code = 403
    default_detail = "Доска свободного транспорта отключена"
    default_code = "board_closed"


class ContactLimited(APIException):
    status_code = 429
    default_detail = "Достигнут дневной лимит открытия контактов. Попробуйте завтра"
    default_code = "contact_limited"


def get_settings() -> BoardSettings:
    return BoardSettings.objects.first() or BoardSettings.objects.create()


def ensure_open() -> BoardSettings:
    row = get_settings()
    if not row.enabled:
        raise BoardClosed()
    return row


def active_listings():
    now = timezone.now()
    return FleetListing.objects.filter(withdrawn_at__isnull=True, expires_at__gt=now)


def find_city(name: str) -> City | None:
    """Город из справочника по названию без учёта регистра (None, если его там нет)."""
    name = (name or "").strip()
    return City.objects.filter(name__iexact=name).first() if name else None


def distance_km(lat1, lon1, lat2, lon2) -> float:
    """Расстояние по дуге большого круга (формула гаверсинусов)."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


def publish(*, user, company, data: dict) -> FleetListing:
    row = ensure_open()
    if not data.get("consent"):
        raise ValidationError({"consent": "Нужно согласие на показ контактов"})
    phone = user.phone or ""
    if not phone:
        raise ValidationError({"contact": "В профиле нет телефона для контакта"})
    with transaction.atomic():
        # блокируем строку компании, чтобы две публикации не обошли лимит
        company.__class__.objects.select_for_update().get(pk=company.pk)
        if active_listings().filter(company=company).count() >= row.max_active_per_company:
            raise ValidationError(
                {"detail": f"Не больше {row.max_active_per_company} активных публикаций"}
            )
        now = timezone.now()
        known = find_city(data["city"])
        return FleetListing.objects.create(
            company=company,
            published_by=user,
            # известный город: каноническое название и область из справочника, плюс координаты
            city=known.name if known else data["city"],
            region=(known.region if known else data.get("region", "")),
            lat=known.lat if known else None,
            lon=known.lon if known else None,
            body_type=data.get("body_type", ""),
            capacity_kg=data.get("capacity_kg"),
            volume_m3=data.get("volume_m3"),
            available_from=data["available_from"],
            available_to=data.get("available_to"),
            directions=data.get("directions", ""),
            comment=data.get("comment", ""),
            contact_phone=phone,
            contact_email=user.email or "",
            consent_at=now,
            expires_at=now + timedelta(hours=row.ttl_hours),
        )


def extend(listing: FleetListing) -> FleetListing:
    """«Всё ещё свободен?»: продлить на полный срок с этого момента."""
    row = ensure_open()
    if listing.withdrawn_at is not None:
        raise ValidationError({"detail": "Публикация снята"})
    listing.expires_at = timezone.now() + timedelta(hours=row.ttl_hours)
    listing.save(update_fields=["expires_at"])
    return listing


def withdraw(listing: FleetListing) -> None:
    if listing.withdrawn_at is None:
        listing.withdrawn_at = timezone.now()
        listing.save(update_fields=["withdrawn_at"])


def open_contact(*, listing: FleetListing, user, company) -> dict:
    """Контакт по кнопке: журнал и суточный лимит на РАЗНЫЕ объявления (повторный показ того же
    объявления в сутки лимит не расходует)."""
    row = ensure_open()
    since = timezone.now() - timedelta(days=1)
    seen = ContactView.objects.filter(viewer=user, created_at__gte=since)
    already = seen.filter(listing=listing).exists()
    if not already and seen.values("listing_id").distinct().count() >= row.contact_views_per_day:
        raise ContactLimited()
    ContactView.objects.create(listing=listing, viewer=user, viewer_company=company)
    return {"phone": listing.contact_phone, "email": listing.contact_email}
