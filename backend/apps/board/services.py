import math
from datetime import timedelta

from django.db import transaction
from django.db.models import Q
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
    return FleetListing.objects.filter(
        Q(available_to__isnull=True) | Q(available_to__gte=timezone.localdate(now)),
        withdrawn_at__isnull=True, expires_at__gt=now, company__review="approved",
    ).exclude(company__subscription__status="blocked")  # fmt: skip


def _check_limit(company, row) -> None:
    """Строка компании под блокировкой, чтобы две публикации не обошли лимит."""
    company.__class__.objects.select_for_update().get(pk=company.pk)
    if active_listings().filter(company=company).count() >= row.max_active_per_company:
        raise ValidationError(
            {"detail": f"Не больше {row.max_active_per_company} активных публикаций"}
        )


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
        _check_limit(company, row)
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


@transaction.atomic
def extend(listing: FleetListing) -> FleetListing:
    """«Всё ещё свободен?»: продлить на полный срок с этого момента."""
    row = ensure_open()
    if listing.withdrawn_at is not None:
        raise ValidationError({"detail": "Публикация снята"})
    if listing.available_to and listing.available_to < timezone.localdate():
        raise ValidationError({"detail": "Дата, до которой машина свободна, уже прошла"})
    if listing.expires_at <= timezone.now():  # погасшая снова займёт место в лимите
        _check_limit(listing.company, row)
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
    from .reminders import contact_opened

    contact_opened(listing, company)
    return {"phone": listing.contact_phone, "email": listing.contact_email}


def suggest_listing(*, user, company) -> dict:
    """Подсказка для формы публикации: где и когда освободится машина (по последней остановке
    рейса) и параметры кузова из карточки техники. Ничего не создаёт и закрытых данных наружу
    не отдаёт: только то, что перевозчик сам увидит в форме и сможет поправить."""
    from apps.drivers.mobile import _stops_of
    from apps.fleet.models import Vehicle
    from apps.forwarding.models import Trip

    out = {
        "source": "none", "city": "", "available_from": None, "trip_number": "",
        "vehicle": None,
    }  # fmt: skip
    trips = Trip.objects.filter(
        status__code__in=("PLANNED", "ASSIGNED", "IN_PROGRESS", "UNLOADING")
    ).select_related("vehicle", "status")
    mine = trips.filter(driver__user=user)
    best = None  # (момент освобождения, рейс, город выгрузки)
    for trip in (mine if mine.exists() else trips).order_by("-id")[:20]:
        stops = [s for s in _stops_of(trip) if s["city"]]
        if not stops:
            continue
        last = stops[-1]
        free_at = last["window_to"] or last["window_from"]
        if free_at is None:
            continue
        if best is None or free_at > best[0]:
            best = (free_at, trip, last["city"])
    vehicle = None
    if best:
        free_at, trip, city = best
        out.update(source="trip", city=city, trip_number=trip.number)
        out["available_from"] = max(timezone.localtime(free_at).date(), timezone.localdate())
        vehicle = trip.vehicle
    if vehicle is None:
        own = list(Vehicle.objects.all()[:2])  # единственная машина компании - очевидный выбор
        vehicle = own[0] if len(own) == 1 else None
        if vehicle and out["source"] == "none":
            out["source"] = "vehicle"
    if vehicle is not None:
        out["vehicle"] = {
            "plate": vehicle.plate, "body_type": vehicle.body_type,
            "capacity_kg": vehicle.capacity_kg, "volume_m3": vehicle.volume_m3,
        }  # fmt: skip
    return out


def add_to_carriers(*, listing: FleetListing, user) -> tuple:
    """«Добавить в мои перевозчики»: карточка перевозчика и контакт в компании экспедитора.
    Только после того, как пользователь сам открыл контакт кнопкой (иначе лимит обходится).
    Повтор не плодит дубли: тот же перевозчик возвращается (created=False)."""
    from apps.core.audit import services as audit
    from apps.forwarding.models import Carrier, Contact

    if not ContactView.objects.filter(listing=listing, viewer=user).exists():
        raise ValidationError({"detail": "Сначала откройте контакт кнопкой «Показать контакт»"})
    name = listing.company.name
    with transaction.atomic():
        carrier = Carrier.objects.filter(name__iexact=name).first()
        created = carrier is None
        if created:
            carrier = Carrier.objects.create(
                name=name, notes="Добавлен с доски свободного транспорта"
            )
            audit.log("create", carrier, user, audit.diff({}, audit.snapshot(carrier)))
        if not Contact.objects.filter(carrier=carrier, phone=listing.contact_phone).exists():
            Contact.objects.create(
                carrier=carrier, name=name, phone=listing.contact_phone,
                email=listing.contact_email,
            )  # fmt: skip
    return carrier, created
