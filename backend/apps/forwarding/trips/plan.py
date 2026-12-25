"""Маршрут и плановые сроки рейса одной строкой: «Алматы → Москва», прибытие, опоздание.

Источник - остановки участков рейса; у участка «весь груз» (без остановок) - все остановки груза.
Конец окна: window_to, а если его нет - window_from. Дни считаются в часовом поясе компании.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

from django.utils import timezone

from ..consignments.models import ConsignmentPoint

LOADING = ("PLANNED", "ASSIGNED")


def _stops(trip) -> tuple[list, list]:
    """(остановки, где рейс берёт груз; остановки, где отдаёт)."""
    points = {c.pk: sorted(c.points.all(), key=lambda p: p.seq) for c in trip.consignments.all()}
    starts, ends = [], []
    for link in trip.links.all():
        if link.from_stop_id and link.to_stop_id:
            starts.append(link.from_stop)
            ends.append(link.to_stop)
            continue
        own = points.get(link.consignment_id, [])
        starts += [p for p in own if p.kind == ConsignmentPoint.LOAD]
        ends += [p for p in own if p.kind == ConsignmentPoint.UNLOAD]
    return starts, ends


def _until(stop) -> datetime | None:
    return stop.window_to or stop.window_from


def trip_plan(trip, tz: ZoneInfo, today=None) -> dict:
    """{from, to, load, unload, late}: города, дни погрузки и выгрузки, на сколько дней опаздывает.

    late - только у незавершённого рейса: до выезда считается от погрузки, после - от выгрузки.
    """
    starts, ends = _stops(trip)
    starts.sort(key=lambda p: (p.window_from is None, p.window_from, p.seq))
    ends.sort(key=lambda p: (_until(p) is not None, _until(p), p.seq))
    first = starts[0] if starts else None
    last = ends[-1] if ends else None

    def day(moment):
        return moment.astimezone(tz).date() if moment else None

    load = day(first.window_from) if first else None
    unload = day(_until(last)) if last else None
    late = 0
    if not trip.status.is_final:
        waiting = trip.status.code in LOADING
        deadline = day(_until(first)) if waiting and first else (None if waiting else unload)
        if deadline:
            today = today or timezone.now().astimezone(tz).date()
            late = max(0, (today - deadline).days)
    return {
        "from": first.city if first else "",
        "to": last.city if last else "",
        "load": load,
        "unload": unload,
        "late": late,
    }


def trip_routes(ids) -> dict[int, str]:
    """Маршруты рейсов строкой «Город → Город» (пусто, если города не заполнены)."""
    from .models import Trip

    trips = (
        Trip.objects.filter(pk__in=ids)
        .select_related("status")
        .prefetch_related("consignments__points", "links__from_stop", "links__to_stop")
    )
    out = {}
    for trip in trips:
        plan = trip_plan(trip, ZoneInfo("UTC"))
        out[trip.pk] = " → ".join(c for c in (plan["from"], plan["to"]) if c)
    return out
