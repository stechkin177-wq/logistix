"""Учёт шин: схема осей, установка, снятие, перестановка, заметки о состоянии, предупреждения.

Состояние оценивается по пробегу (ресурс в км, у каждой шины свой) и по заметкам
(порез, износ - с отметкой «нужна замена»). Протектор не измеряется.
Пробег шины = пробег на прошлых установках + (текущий пробег техники - пробег при установке).
Официальный пробег техники здесь не меняется: он только читается."""

from datetime import date, datetime, time, timedelta

from rest_framework.exceptions import ValidationError

from . import services
from .models import Tire, TireEvent, Vehicle


def positions_for(vehicle: Vehicle) -> list[dict]:
    """Места установки: тягач и грузовик - 2 оси (передняя 2 колеса, задняя 4 спаренных),
    прицеп - 3 оси по 2 колеса (слева и справа). Запасных мест нет: запасная шина на складе."""
    out = []
    if vehicle.kind == Vehicle.TRAILER:
        for n in range(1, 4):
            out += [
                {"code": f"{n}L", "label": f"Ось {n}, левое"},
                {"code": f"{n}R", "label": f"Ось {n}, правое"},
            ]
    else:
        out += [
            {"code": "1L", "label": "Ось 1, левое"},
            {"code": "1R", "label": "Ось 1, правое"},
            {"code": "2LO", "label": "Ось 2, левое наружное"},
            {"code": "2LI", "label": "Ось 2, левое внутреннее"},
            {"code": "2RI", "label": "Ось 2, правое внутреннее"},
            {"code": "2RO", "label": "Ось 2, правое наружное"},
        ]
    return out


def _day_bounds(day: date) -> tuple[datetime, datetime]:
    zone = services.company_zone()
    start = datetime.combine(day, time.min, tzinfo=zone)
    return start, start + timedelta(days=1)


def mounted_since(tire: Tire) -> datetime | None:
    """Момент установки: поставили сегодняшним днём - время записи, задним числом - начало дня."""
    if tire.mounted_at is None:
        return None
    start, end = _day_bounds(tire.mounted_at)
    event = tire.events.filter(kind=TireEvent.MOUNT).order_by("-id").first()
    return event.created_at if event and start <= event.created_at < end else start


def trailer_trip_km(
    vehicle_id: int, since: datetime | None, until: datetime | None = None
) -> int:
    """Километры рейсов, в которых ходил прицеп: по показаниям тягача (выезд и завершение рейса).

    У прицепа может не быть собственного пробега (его вносят необязательно), поэтому пробег
    шины на прицепе считается и по рейсам с этим прицепом, которые завершились, пока шина стояла."""
    from .models import MileageReading

    qs = MileageReading.objects.filter(trip__trailer_id=vehicle_id).exclude(vehicle_id=vehicle_id)
    trips: dict[int, dict[str, list[int]]] = {}
    ended: dict[int, datetime] = {}
    rows = qs.values_list("trip_id", "source", "odometer_km", "recorded_at")
    for trip_id, source, km, at in rows:
        trips.setdefault(trip_id, {}).setdefault(source, []).append(km)
        if source == MileageReading.TRIP_END:
            ended[trip_id] = max(at, ended.get(trip_id, at))
    total = 0
    for trip_id, by in trips.items():
        at = ended.get(trip_id)
        if at is None or (since and at < since) or (until and at >= until):
            continue
        start, end = by.get(MileageReading.TRIP_START), by.get(MileageReading.TRIP_END)
        if start and end:
            total += max(0, max(end) - min(start))
    return total


def used_km(tire: Tire, odometer: int | None = None, until: datetime | None = None) -> int:
    """Сколько шина проехала на текущей установке (odometer - пробег техники на момент снятия)."""
    if tire.status != Tire.MOUNTED or tire.vehicle_id is None:
        return 0
    own = 0
    if tire.mounted_km is not None:
        now = odometer if odometer is not None else services.latest_odometer(tire.vehicle_id)
        own = max(0, (now if now is not None else tire.mounted_km) - tire.mounted_km)
    if tire.vehicle and tire.vehicle.kind == Vehicle.TRAILER:
        return max(own, trailer_trip_km(tire.vehicle_id, mounted_since(tire), until))
    return own


def current_km(tire: Tire) -> int:
    return tire.km_before + used_km(tire)


def _log(tire, kind, user, on_date, **extra):
    extra.setdefault("km", current_km(tire))
    return TireEvent.objects.create(tire=tire, kind=kind, user=user, on_date=on_date, **extra)


def _odometer(vehicle: Vehicle, value) -> int | None:
    """Пробег техники для записи. У прицепа без показаний пробег не обязателен (None)."""
    if value is None:
        value = services.latest_odometer(vehicle.pk)
    if value is None and vehicle.kind != Vehicle.TRAILER:
        raise ValidationError({"odometer_km": "Укажите пробег техники"})
    return value


def create(*, user, on_date: date, **fields) -> Tire:
    tire = Tire(**fields)
    tire.save()
    _log(tire, TireEvent.ADD, user, on_date)
    return tire


def occupant(vehicle: Vehicle, position: str) -> Tire | None:
    return Tire.objects.filter(vehicle=vehicle, position=position, status=Tire.MOUNTED).first()


def _check_position(vehicle: Vehicle, position: str):
    if position not in {p["code"] for p in positions_for(vehicle)}:
        raise ValidationError({"position": "Такого места на этой технике нет"})


def mount(tire: Tire, *, vehicle, position, odometer_km, on_date, user) -> Tire:
    if tire.status != Tire.STOCK:
        raise ValidationError({"tire": "Установить можно только шину со склада"})
    _check_position(vehicle, position)
    if occupant(vehicle, position):
        raise ValidationError({"position": "Это место уже занято"})
    km = _odometer(vehicle, odometer_km)
    tire.status, tire.vehicle, tire.position = Tire.MOUNTED, vehicle, position
    tire.mounted_km, tire.mounted_at = km, on_date
    tire.save()
    _log(tire, TireEvent.MOUNT, user, on_date, vehicle=vehicle, position=position,
         odometer_km=km)  # fmt: skip
    return tire


def dismount(tire: Tire, *, odometer_km, on_date, user, scrap=False, note="") -> Tire:
    if tire.status != Tire.MOUNTED or tire.vehicle is None:
        raise ValidationError({"tire": "Шина не установлена"})
    vehicle, position = tire.vehicle, tire.position
    km = _odometer(vehicle, odometer_km)
    if tire.mounted_km is not None and km is not None and km < tire.mounted_km:
        raise ValidationError({"odometer_km": "Пробег меньше, чем при установке"})
    # сняли раньше, а записали сегодня: рейсы после дня снятия - не этой шины
    until = None if on_date >= services.company_today() else _day_bounds(on_date)[1]
    tire.km_before += used_km(tire, km, until)
    tire.status = Tire.SCRAPPED if scrap else Tire.STOCK
    tire.vehicle, tire.position, tire.mounted_km, tire.mounted_at = None, "", None, None
    tire.save()
    _log(tire, TireEvent.SCRAP if scrap else TireEvent.DISMOUNT, user, on_date, vehicle=vehicle,
         position=position, odometer_km=km, note=note)  # fmt: skip
    return tire


def move(tire: Tire, *, position, on_date, user) -> Tire:
    """Перестановка на другое место той же техники; если там стоит шина - меняются местами."""
    if tire.status != Tire.MOUNTED or tire.vehicle is None:
        raise ValidationError({"tire": "Шина не установлена"})
    vehicle = tire.vehicle
    _check_position(vehicle, position)
    if position == tire.position:
        raise ValidationError({"position": "Шина уже на этом месте"})
    other = occupant(vehicle, position)
    old = tire.position
    km = services.latest_odometer(vehicle.pk)
    if other:  # освобождаем место, чтобы не нарушить уникальность
        other.position = "tmp"
        other.save(update_fields=["position"])
    tire.position = position
    tire.save(update_fields=["position"])
    _log(tire, TireEvent.MOVE, user, on_date, vehicle=vehicle, position=position, odometer_km=km)
    if other:
        other.position = old
        other.save(update_fields=["position"])
        _log(other, TireEvent.MOVE, user, on_date, vehicle=vehicle, position=old, odometer_km=km)
    return tire


def add_note(
    tire: Tire, *, text: str, needs_replacement: bool, on_date, user, odometer_km=None
) -> Tire:
    """Заметка о состоянии шины (например, «стёрлась на 70 000 км», «боковой порез»).

    Отметка «нужна замена» сохраняется на шине и попадает в предупреждения."""
    text = text.strip()
    if not text:
        raise ValidationError({"note": "Напишите, что с шиной"})
    if tire.status == Tire.SCRAPPED:
        raise ValidationError({"tire": "Шина списана"})
    tire.needs_replacement = needs_replacement
    tire.save(update_fields=["needs_replacement"])
    _log(tire, TireEvent.NOTE, user, on_date, vehicle=tire.vehicle, position=tire.position,
         odometer_km=odometer_km, note=text[:500])  # fmt: skip
    return tire


def state(tire: Tire, warn_percent: int = 90) -> str:
    """ok / soon (выработано не меньше warn_percent ресурса) / mileage (ресурс выработан) /
    damaged (в заметке отмечена замена) / scrapped."""
    if tire.status == Tire.SCRAPPED:
        return "scrapped"
    if tire.needs_replacement:
        return "damaged"
    if tire.resource_km:
        km = current_km(tire)
        if km >= tire.resource_km:
            return "mileage"
        if warn_percent and km * 100 >= tire.resource_km * warn_percent:
            return "soon"
    return "ok"


def attention() -> list[dict]:
    cfg = services.fleet_settings()
    out = []
    for t in Tire.objects.filter(status=Tire.MOUNTED).select_related("vehicle"):
        st = state(t, cfg.tire_warn_percent)
        if st != "ok":
            out.append({
                "id": t.pk, "number": t.number, "plate": t.vehicle.plate if t.vehicle else "",
                "position": t.position, "state": st, "km": current_km(t),
                "resource_km": t.resource_km,
            })  # fmt: skip
    return out


def notify_damaged(tire: Tire, text: str) -> None:
    if not tire.needs_replacement:
        return
    from apps.notifications import services as ns

    ns.notify(
        "fleet.tire", ns.office_users("fleet.update"),
        {"number": tire.number, "plate": tire.vehicle.plate if tire.vehicle else "",
         "note": text.strip()[:200]},
        link="/maintenance",
    )  # fmt: skip
