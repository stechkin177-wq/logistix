"""Учёт шин: схема осей, установка, снятие, перестановка, замеры, предупреждения.

Пробег шины = пробег на прошлых установках + (текущий пробег техники - пробег при установке).
Официальный пробег техники здесь не меняется: он только читается."""

from datetime import date
from decimal import Decimal

from rest_framework.exceptions import ValidationError

from . import services
from .models import Tire, TireEvent, Vehicle

SPARE = "spare"


def positions_for(vehicle: Vehicle) -> list[dict]:
    """Места установки: тягач и грузовик - 2 оси (передняя одинарная, задняя спаренная),
    прицеп - 3 спаренные оси, запасное колесо - везде."""
    axles = 3 if vehicle.kind == Vehicle.TRAILER else 2
    out = []
    for n in range(1, axles + 1):
        if n == 1 and vehicle.kind != Vehicle.TRAILER:
            out += [
                {"code": "1L", "label": "Ось 1, левое"},
                {"code": "1R", "label": "Ось 1, правое"},
            ]
        else:
            out += [
                {"code": f"{n}LO", "label": f"Ось {n}, левое наружное"},
                {"code": f"{n}LI", "label": f"Ось {n}, левое внутреннее"},
                {"code": f"{n}RI", "label": f"Ось {n}, правое внутреннее"},
                {"code": f"{n}RO", "label": f"Ось {n}, правое наружное"},
            ]
    out.append({"code": SPARE, "label": "Запасное колесо"})
    return out


def current_km(tire: Tire) -> int:
    if tire.status != Tire.MOUNTED or tire.vehicle_id is None or tire.mounted_km is None:
        return tire.km_before
    now = services.latest_odometer(tire.vehicle_id)
    return tire.km_before + max(0, (now if now is not None else tire.mounted_km) - tire.mounted_km)


def _log(tire, kind, user, on_date, **extra):
    return TireEvent.objects.create(tire=tire, kind=kind, user=user, on_date=on_date, **extra)


def _odometer(vehicle: Vehicle, value) -> int:
    if value is None:
        value = services.latest_odometer(vehicle.pk)
    if value is None:
        raise ValidationError({"odometer_km": "Укажите пробег техники"})
    return value


def create(*, user, on_date: date, **fields) -> Tire:
    tire = Tire(**fields)
    tire.save()
    _log(tire, TireEvent.ADD, user, on_date, tread_mm=tire.tread_mm)
    return tire


def occupant(vehicle: Vehicle, position: str) -> Tire | None:
    return Tire.objects.filter(vehicle=vehicle, position=position, status=Tire.MOUNTED).first()


def _check_position(vehicle: Vehicle, position: str):
    if position not in {p["code"] for p in positions_for(vehicle)}:
        raise ValidationError({"position": "Такого места на этой технике нет"})


def mount(tire: Tire, *, vehicle, position, odometer_km, on_date, user, tread_mm=None) -> Tire:
    if tire.status != Tire.STOCK:
        raise ValidationError({"tire": "Установить можно только шину со склада"})
    _check_position(vehicle, position)
    if occupant(vehicle, position):
        raise ValidationError({"position": "Это место уже занято"})
    km = _odometer(vehicle, odometer_km)
    tire.status, tire.vehicle, tire.position = Tire.MOUNTED, vehicle, position
    tire.mounted_km, tire.mounted_at = km, on_date
    if tread_mm is not None:
        tire.tread_mm = tread_mm
    tire.save()
    _log(tire, TireEvent.MOUNT, user, on_date, vehicle=vehicle, position=position,
         odometer_km=km, tread_mm=tire.tread_mm)  # fmt: skip
    return tire


def dismount(
    tire: Tire, *, odometer_km, on_date, user, tread_mm=None, scrap=False, note=""
) -> Tire:
    if tire.status != Tire.MOUNTED or tire.vehicle is None:
        raise ValidationError({"tire": "Шина не установлена"})
    vehicle, position = tire.vehicle, tire.position
    km = _odometer(vehicle, odometer_km)
    if tire.mounted_km is not None and km < tire.mounted_km:
        raise ValidationError({"odometer_km": "Пробег меньше, чем при установке"})
    tire.km_before += km - (tire.mounted_km if tire.mounted_km is not None else km)
    if tread_mm is not None:
        tire.tread_mm = tread_mm
    tire.status = Tire.SCRAPPED if scrap else Tire.STOCK
    tire.vehicle, tire.position, tire.mounted_km, tire.mounted_at = None, "", None, None
    tire.save()
    _log(tire, TireEvent.SCRAP if scrap else TireEvent.DISMOUNT, user, on_date, vehicle=vehicle,
         position=position, odometer_km=km, tread_mm=tire.tread_mm, note=note)  # fmt: skip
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


def measure(tire: Tire, *, tread_mm: Decimal, on_date, user, odometer_km=None) -> Tire:
    if tire.status == Tire.SCRAPPED:
        raise ValidationError({"tire": "Шина списана"})
    tire.tread_mm = tread_mm
    tire.save(update_fields=["tread_mm"])
    _log(tire, TireEvent.MEASURE, user, on_date, vehicle=tire.vehicle, position=tire.position,
         odometer_km=odometer_km, tread_mm=tread_mm)  # fmt: skip
    return tire


def state(tire: Tire, min_tread: Decimal, max_km: int) -> str:
    """ok / worn (протектор не больше порога) / mileage (пробег не меньше лимита)."""
    if tire.status == Tire.SCRAPPED:
        return "scrapped"
    if tire.tread_mm is not None and tire.tread_mm <= min_tread:
        return "worn"
    if max_km and current_km(tire) >= max_km:
        return "mileage"
    return "ok"


def attention() -> list[dict]:
    cfg = services.fleet_settings()
    out = []
    for t in Tire.objects.filter(status=Tire.MOUNTED).select_related("vehicle"):
        st = state(t, cfg.tire_min_tread_mm, cfg.tire_max_km)
        if st != "ok":
            out.append({
                "id": t.pk, "number": t.number, "plate": t.vehicle.plate if t.vehicle else "",
                "position": t.position, "state": st,
                "tread_mm": str(t.tread_mm) if t.tread_mm is not None else None,
                "km": current_km(t),
            })  # fmt: skip
    return out


def notify_if_worn(tire: Tire) -> None:
    cfg = services.fleet_settings()
    if state(tire, cfg.tire_min_tread_mm, cfg.tire_max_km) != "worn" or tire.status != Tire.MOUNTED:
        return
    from apps.notifications import services as ns

    ns.notify(
        "fleet.tire", ns.office_users("fleet.update"),
        {"number": tire.number, "plate": tire.vehicle.plate if tire.vehicle else "",
         "tread": str(tire.tread_mm)},
        link="/maintenance",
    )  # fmt: skip
