"""Эксплуатационный учёт: пробег, расход топлива, напоминания. Деньги здесь не считаются."""

from bisect import bisect_right
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.models import Company
from apps.core.tenancy import get_current_company_id

from .models import (
    EngineHourReading,
    FleetSettings,
    FuelFill,
    Insurance,
    MileageReading,
    ServiceRecord,
    Vehicle,
    VehicleDocument,
)

CENT = Decimal("0.01")


def company_zone() -> ZoneInfo:
    return ZoneInfo(Company.objects.get(pk=get_current_company_id()).timezone)


def company_today() -> date:
    return timezone.now().astimezone(company_zone()).date()


# --- официальный пробег ---------------------------------------------------------------------
# Фиксируется только при выезде в рейс и по завершении рейса (отчёт водителя). Пробег в заправках,
# обслуживании и т.п. - справочный и сюда не попадает. GPS показания не создаёт и не меняет.


def day_start(day: date) -> datetime:
    return datetime.combine(day, datetime.min.time(), tzinfo=UTC)


def check_odometer(vehicle: Vehicle, km: int, at: datetime, *, exclude_id=None) -> None:
    """Показание не должно нарушать порядок: не меньше предыдущего и не больше следующего."""
    qs = MileageReading.objects.filter(vehicle=vehicle)
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    before = qs.filter(recorded_at__lte=at).order_by("-recorded_at", "-id").first()
    after = qs.filter(recorded_at__gt=at).order_by("recorded_at", "id").first()
    if before is not None and km < before.odometer_km:
        raise ValidationError(
            {"odometer_km": f"Пробег меньше предыдущего показания ({before.odometer_km} км)"}
        )
    initial = vehicle.initial_odometer_km
    if before is None and initial is not None and km < initial:
        raise ValidationError({"odometer_km": f"Пробег меньше начального ({initial} км)"})
    if after is not None and km > after.odometer_km:
        raise ValidationError(
            {"odometer_km": f"Пробег больше следующего показания ({after.odometer_km} км)"}
        )


#: больше этого за один раз машина проехать не может: в числе лишняя цифра
MAX_JUMP_KM = 100_000


def record_trip_mileage(trip, vehicle: Vehicle, km: int, phase: str) -> MileageReading:
    """Официальное показание единицы техники для рейса: одно на (рейс, техника, фаза).

    Повторная передача исправляет значение (исправление ошибки водителя/диспетчера) без второй
    записи. Показание при завершении не меньше показания выезда этого же рейса.
    """
    source = MileageReading.TRIP_START if phase == "start" else MileageReading.TRIP_END
    existing = MileageReading.objects.filter(trip=trip, vehicle=vehicle, source=source).first()
    at = existing.recorded_at if existing else timezone.now()
    check_odometer(vehicle, km, at, exclude_id=existing.pk if existing else None)
    if phase == "end":
        start = MileageReading.objects.filter(
            trip=trip, vehicle=vehicle, source=MileageReading.TRIP_START
        ).first()
        if start is not None and km < start.odometer_km:
            raise ValidationError(
                {"odometer_km": f"Пробег по завершении меньше пробега выезда ({start.odometer_km})"}
            )
    previous = (
        MileageReading.objects.filter(vehicle=vehicle, recorded_at__lt=at)
        .order_by("-recorded_at", "-id")
        .values_list("odometer_km", flat=True)
        .first()
    )
    if previous is not None and km - previous > MAX_JUMP_KM:
        raise ValidationError(
            {"odometer_km": f"Проверьте пробег: прошлый был {previous} км, введено {km} км"}
        )
    if existing:
        existing.odometer_km = km
        existing.save(update_fields=["odometer_km"])
        return existing
    return MileageReading.objects.create(
        vehicle=vehicle, trip=trip, recorded_at=at, odometer_km=km, source=source
    )


def check_engine_hours(vehicle: Vehicle, hours, at, *, exclude_id=None) -> None:
    """Моточасы не убывают во времени (как пробег)."""
    qs = EngineHourReading.objects.filter(vehicle=vehicle)
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    before = qs.filter(recorded_at__lte=at).order_by("-recorded_at", "-id").first()
    after = qs.filter(recorded_at__gt=at).order_by("recorded_at", "id").first()
    if before is not None and hours < before.hours:
        raise ValidationError(
            {"engine_hours": f"Моточасы меньше предыдущего показания ({before.hours})"}
        )
    if after is not None and hours > after.hours:
        raise ValidationError(
            {"engine_hours": f"Моточасы больше следующего показания ({after.hours})"}
        )


def record_trip_engine_hours(trip, vehicle: Vehicle, hours, phase: str) -> EngineHourReading:
    """Показание моточасов техники для рейса: одно на (рейс, техника, фаза); повтор исправляет."""
    source = EngineHourReading.TRIP_START if phase == "start" else EngineHourReading.TRIP_END
    existing = EngineHourReading.objects.filter(trip=trip, vehicle=vehicle, source=source).first()
    at = existing.recorded_at if existing else timezone.now()
    check_engine_hours(vehicle, hours, at, exclude_id=existing.pk if existing else None)
    if phase == "end":
        start = EngineHourReading.objects.filter(
            trip=trip, vehicle=vehicle, source=EngineHourReading.TRIP_START
        ).first()
        if start is not None and hours < start.hours:
            raise ValidationError(
                {"engine_hours": f"Моточасы по завершении меньше моточасов выезда ({start.hours})"}
            )
    if existing:
        existing.hours = hours
        existing.save(update_fields=["hours"])
        return existing
    return EngineHourReading.objects.create(
        vehicle=vehicle, trip=trip, recorded_at=at, hours=hours, source=source
    )


def latest_engine_hours(vehicle_id: int):
    """Текущие моточасы: последнее показание по рейсам или None."""
    reading = (
        EngineHourReading.objects.filter(vehicle_id=vehicle_id)
        .order_by("-recorded_at", "-id")
        .first()
    )
    return reading.hours if reading else None


def latest_official(vehicle_id: int) -> MileageReading | None:
    return (
        MileageReading.objects.filter(vehicle_id=vehicle_id).order_by("-recorded_at", "-id").first()
    )


def latest_odometer(vehicle_id: int) -> int | None:
    """Текущий официальный пробег: последнее показание по рейсам, иначе начальный пробег."""
    reading = latest_official(vehicle_id)
    if reading is not None:
        return reading.odometer_km
    return (
        Vehicle.objects.filter(pk=vehicle_id).values_list("initial_odometer_km", flat=True).first()
    )


def fleet_settings() -> FleetSettings:
    """Настройки автопарка текущей компании (создаются при первом обращении)."""
    obj = FleetSettings.objects.first()
    return obj or FleetSettings.objects.create()


def mileage_check(vehicle: Vehicle) -> dict:
    """Сверка официального пробега с GPS (только показ; ничего не меняет и не записывает).

    Официальный пробег - последнее показание по рейсам, а до первого рейса - начальный пробег.
    GPS-модуль регистрирует источник через ``register_gps_source``; пока источника нет или он не
    отдаёт данные, ``gps_available`` = False (данные недоступны). ``gps_received_at`` - время
    последнего полученного GPS-значения (чтобы понимать, насколько показатель актуален).
    """
    if not vehicle.gps_check:
        return {"enabled": False}
    threshold = fleet_settings().gps_mismatch_km
    official = latest_official(vehicle.pk)
    official_km = official.odometer_km if official else vehicle.initial_odometer_km
    result = {
        "enabled": True,
        "official_km": official_km,
        "official_at": official.recorded_at if official else None,
        "official_source": "trip" if official else ("initial" if official_km is not None else None),
        "gps_km": None,
        "gps_received_at": None,
        "gps_available": False,
        "difference_km": None,
        "threshold_km": threshold,
        "warning": False,
    }
    gps = gps_mileage(vehicle, timezone.now())
    if gps is not None:
        result["gps_km"], result["gps_received_at"] = gps
        result["gps_available"] = True
        if official_km is not None:
            diff = gps[0] - official_km
            result["difference_km"] = diff
            result["warning"] = abs(diff) > threshold
    return result


_GPS_SOURCES = []


def register_gps_source(source) -> None:
    """Источник GPS-пробега: ``source(vehicle, now) -> (км, время получения) | None``.

    Регистрирует модуль gps. Время получения - момент, когда пришло последнее значение счётчика.
    """
    if source not in _GPS_SOURCES:
        _GPS_SOURCES.append(source)


def unregister_gps_source(source) -> None:
    if source in _GPS_SOURCES:
        _GPS_SOURCES.remove(source)


def gps_mileage(vehicle: Vehicle, now: datetime) -> tuple[int, datetime] | None:
    for source in _GPS_SOURCES:
        value = source(vehicle, now)
        if value is not None:
            return value
    return None


# --- расход топлива -------------------------------------------------------------------------


def fuel_anchors(fills) -> set[int]:
    """Полные заправки, чей пробег не спорит с соседними (id).

    Пробег не убывает, поэтому берётся самая длинная неубывающая цепочка: лишняя или пропущенная
    цифра в одной заправке выпадает из расчёта, а не портит средний расход."""
    full = [f for f in fills if f.full_tank and f.odometer_km is not None]
    tails: list[int] = []  # индекс последнего элемента лучшей цепочки каждой длины
    prev: list[int | None] = []
    for i, f in enumerate(full):
        pos = bisect_right([full[t].odometer_km for t in tails], f.odometer_km)
        prev.append(tails[pos - 1] if pos else None)
        tails[pos : pos + 1] = [i]
    out, i = set(), tails[-1] if tails else None
    while i is not None:
        out.add(full[i].pk)
        i = prev[i]
    return out


def fuel_stats(vehicle: Vehicle) -> dict:
    """Расход на 100 км между полными заправками.

    Точки отсчёта (якоря) - только ПОЛНЫЕ заправки С пробегом: по ним определяется пройденное
    расстояние. Литры ВСЕХ заправок между двумя соседними якорями (после первого, включая второй)
    суммируются, даже если у части из них нет пробега или бак не полный: топливо потрачено, а
    расстояние известно по якорям. Заправки до первого якоря не учитываются (неизвестен уровень
    топлива в начале). Заправки без пробега не могут быть якорем и перечислены в ``no_odometer``.
    Заправка с пробегом, который спорит с соседними (опечатка), тоже не якорь (fuel_anchors).
    Сегмент с нулевым или отрицательным расстоянием отбрасывается. Среднее - по сумме сегментов.
    """
    fills = list(FuelFill.objects.filter(vehicle=vehicle).order_by("filled_at", "id"))
    no_odometer = [f.pk for f in fills if f.odometer_km is None]
    anchors = fuel_anchors(fills)
    segments = []
    anchor = None
    liters = Decimal(0)
    for fill in fills:
        is_anchor = fill.pk in anchors
        if anchor is None:
            if is_anchor:
                anchor, liters = fill, Decimal(0)
            continue
        liters += fill.liters
        if is_anchor:
            distance = fill.odometer_km - anchor.odometer_km
            if distance > 0:
                segments.append(
                    {
                        "fill": fill.pk,
                        "from_km": anchor.odometer_km,
                        "to_km": fill.odometer_km,
                        "distance_km": distance,
                        "liters": liters,
                        "l_per_100km": (liters / distance * 100).quantize(CENT, ROUND_HALF_UP),
                    }
                )
            anchor, liters = fill, Decimal(0)
    total_distance = sum(s["distance_km"] for s in segments)
    total_liters = sum((s["liters"] for s in segments), Decimal(0))
    average = (
        (total_liters / total_distance * 100).quantize(CENT, ROUND_HALF_UP)
        if total_distance
        else None
    )
    return {
        "vehicle": vehicle.pk,
        "average_l_per_100km": average,
        "distance_km": total_distance,
        "liters": total_liters,
        "segments": segments,
        "no_odometer": no_odometer,
    }


# --- напоминания ----------------------------------------------------------------------------


def _state(due_date, due_km, current_km, today, days, km_margin):
    """overdue / due_soon / None по дате и пробегу (что наступит раньше)."""
    states = []
    if due_date is not None:
        states.append(
            "overdue"
            if due_date < today
            else "due_soon"
            if due_date <= today + timedelta(days=days)
            else None
        )
    if due_km is not None and current_km is not None:
        states.append(
            "overdue"
            if current_km >= due_km
            else "due_soon"
            if current_km + km_margin >= due_km
            else None
        )
    if "overdue" in states:
        return "overdue"
    return "due_soon" if "due_soon" in states else None


def odometers(vehicle_ids) -> dict[int, int | None]:
    """Текущий пробег сразу по списку техники (то же правило, что latest_odometer)."""
    ids = list(vehicle_ids)
    out = dict(Vehicle.objects.filter(pk__in=ids).values_list("pk", "initial_odometer_km"))
    last = (
        MileageReading.objects.filter(vehicle_id__in=ids)
        .order_by("vehicle_id", "-recorded_at", "-id")
        .distinct("vehicle_id")
        .values_list("vehicle_id", "odometer_km")
    )
    return {**out, **dict(last)}


def manual_services(vehicle_ids) -> list[ServiceRecord]:
    """Последнее выполненное обслуживание каждого вида и названия со сроком следующего.

    Записи по регламентам сюда не входят: их срок считает maintenance.rules_status."""
    done = (
        ServiceRecord.objects.filter(vehicle_id__in=vehicle_ids, status="done", rule__isnull=True)
        .filter(Q(next_due_date__isnull=False) | Q(next_due_km__isnull=False))
        .order_by("-done_date", "-id")
    )
    seen, out = set(), []
    for rec in done:
        key = (rec.vehicle_id, rec.kind, rec.title.strip().casefold())
        if key not in seen:
            seen.add(key)
            out.append(rec)
    return out


def remind_step(due: date, today: date, steps) -> int | None:
    """Наступивший срок предупреждения: наименьшее из чисел дней (30, 7, 1), в которое уже попали."""
    return min((d for d in steps if due <= today + timedelta(days=d)), default=None)


def reminders(days: int = 30, km_margin: int = 1000, vehicle_id: int | None = None) -> list[dict]:
    """Просроченные и приближающиеся ТО, документы и страховки (источник для уведомлений).

    ТО: планируемые записи (planned_date), регламенты и последнее выполненное обслуживание с
    заданным next_due_date/next_due_km. Пробег берётся из показаний каждой единицы техники.
    ``step`` - какой по счёту срок предупреждения наступил (None - первый или единственный).
    """
    from . import maintenance

    today = company_today()
    vehicles = Vehicle.objects.exclude(status=Vehicle.INACTIVE)
    if vehicle_id:
        vehicles = vehicles.filter(pk=vehicle_id)
    by_id = {v.pk: v for v in vehicles}
    current = odometers(by_id)
    out: list[dict] = []

    def add(kind, vid, title, due_date, due_km, steps=None):
        steps = steps or [days]
        state = _state(due_date, due_km, current.get(vid), today, max(steps), km_margin)
        if not state:
            return
        step = None
        if state == "due_soon" and due_date is not None:
            step = remind_step(due_date, today, steps)
        out.append(
            {
                "type": kind,
                "state": state,
                "vehicle": vid,
                "plate": by_id[vid].plate,
                "title": title,
                "due_date": due_date,
                "due_km": due_km,
                "current_km": current.get(vid),
                "step": None if step == max(steps) else step,
            }
        )

    planned = ServiceRecord.objects.filter(
        vehicle_id__in=by_id, status__in=["planned", "in_progress"], planned_date__isnull=False
    )
    for rec in planned.order_by("id"):
        add("service", rec.vehicle_id, rec.title, rec.planned_date, None)
    for row in maintenance.rules_status(days, km_margin, vehicle_id):
        if row["state"] in ("overdue", "due_soon"):
            add("service", row["vehicle"], row["title"], row["due_date"], row["due_km"])
    for rec in manual_services(by_id):
        add("service", rec.vehicle_id, rec.title, rec.next_due_date, rec.next_due_km)
    docs = VehicleDocument.objects.filter(vehicle_id__in=by_id, expires_at__isnull=False)
    for doc in docs.select_related("doc_type").order_by("id"):
        if doc.doc_type is None:  # старая запись без типа: общий порог
            add("document", doc.vehicle_id, doc.get_kind_display(), doc.expires_at, None)
        elif doc.doc_type.remind and doc.doc_type.remind_days:
            # напоминания и сроки предупреждений задаёт компания для каждого типа
            add(
                "document", doc.vehicle_id, doc.doc_type.name, doc.expires_at, None,
                doc.doc_type.remind_days,
            )  # fmt: skip
    for ins in latest_insurances(by_id):
        add("insurance", ins.vehicle_id, ins.get_kind_display(), ins.expires_at, None)
    out.sort(key=lambda r: (r["state"] != "overdue", r["due_date"] or date.max, r["plate"]))
    return out


def latest_insurances(vehicle_ids) -> list[Insurance]:
    """Действующий срок каждой страховки: продлённый полис закрывает прежний того же вида.
    «Другое» - разные страховки под одним видом, поэтому каждая сама по себе."""
    rows = Insurance.objects.filter(vehicle_id__in=vehicle_ids, expires_at__isnull=False)
    last: dict[tuple, Insurance] = {}
    for ins in rows.order_by("expires_at", "id"):
        other = ins.pk if ins.kind == Insurance.OTHER else None
        last[(ins.vehicle_id, ins.kind, other)] = ins
    return list(last.values())
