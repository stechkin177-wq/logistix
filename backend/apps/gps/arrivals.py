"""«Прибыл на точку» по геозоне: СПРАВОЧНОЕ уведомление офису.

Решение (2026-11-08): GPS не меняет статусы рейса, остановки и официальный пробег. Въезд машины в
зону, совпавшую с невыполненной остановкой её активного рейса, только сообщает диспетчеру, а
«прибыл» отмечает человек (или водитель) обычным способом. Сбой здесь никогда не ломает запись
события геозоны."""

import logging

from . import geometry

logger = logging.getLogger(__name__)

ACTIVE_CODES = ("PLANNED", "ASSIGNED", "IN_PROGRESS", "UNLOADING")
KIND_NAMES = {"load": "погрузка", "unload": "выгрузка", "transit": "промежуточная точка",
              "transfer": "передача", "customs": "граница"}  # fmt: skip


def _matches(geofence, stop: dict) -> bool:
    """Остановка относится к зоне: её координаты внутри зоны, а без координат совпало название
    зоны с городом остановки."""
    from .services import is_inside

    if stop["lat"] is not None and stop["lng"] is not None:
        return is_inside(geofence, float(stop["lat"]), float(stop["lng"])) or (
            geometry.distance_m(
                float(stop["lat"]), float(stop["lng"]), float(geofence.lat), float(geofence.lon)
            )
            <= geofence.radius_m
        )
    city = (stop["city"] or "").strip().casefold()
    name = geofence.name.strip().casefold()
    return bool(city) and (city == name or city in name or name in city)


def arrival_candidates(vehicle, geofence) -> list[tuple]:
    """[(рейс, остановка)]: невыполненные остановки активных рейсов машины, попавшие в зону."""
    from apps.drivers.mobile import _stops_of
    from apps.forwarding.models import Trip

    found = []
    trips = Trip.objects.filter(vehicle=vehicle, status__code__in=ACTIVE_CODES).select_related(
        "status"
    )
    for trip in trips:
        for stop in _stops_of(trip):
            if stop["status"] in ("done", "skipped"):
                continue
            if _matches(geofence, stop):
                found.append((trip, stop))
    return found


def notify_arrivals(vehicle, geofence, at) -> int:
    """Справочное уведомление офису о въезде в зону остановки. Возвращает число отправленных."""
    from apps.notifications import services as ns
    from apps.notifications.models import SentMarker

    sent = 0
    try:
        for trip, stop in arrival_candidates(vehicle, geofence):
            key = f"gps.arrival:{trip.pk}:{stop['id']}"
            if SentMarker.objects.filter(key=key).exists():
                continue  # по одной остановке одно сообщение (повторные въезды не спамят)
            SentMarker.objects.create(key=key)
            where = ", ".join(x for x in (stop["city"], stop["street"]) if x)
            kind = KIND_NAMES.get(stop["kind"], "точка").capitalize()
            ns.notify(
                "trip.arrived_zone", ns.office_users("trips.update"),
                {
                    "number": trip.number, "zone": geofence.name, "plate": vehicle.plate,
                    "stop_line": f"{kind}: {where}".strip(": "),
                    "trip_id": trip.pk,
                },
                link=f"/trips/{trip.pk}",
            )  # fmt: skip
            sent += 1
    except Exception:  # noqa: BLE001 - справочное уведомление не должно ронять запись события
        logger.exception("GPS: уведомление о прибытии не отправлено")
    return sent
