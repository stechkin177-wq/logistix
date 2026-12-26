"""«План погрузок» дашборда: GET /api/dashboard/loads-plan/.

Восемь дней с сегодняшнего (в часовом поясе компании). Строки - своя техника (без прицепов
и неактивной): незавершённые рейсы машины полосами от первой погрузки до последней выгрузки
грузов рейса (окна остановок; без окон - день создания рейса; прошедшая выгрузка у
незавершённого рейса - до сегодня), «нельзя в рейс» - ремонт или
просроченные ТО/документы/страховка. Последняя строка «Нужна машина» - грузы незавершённых
заказов без рейса с погрузкой в эти дни. Учитывается «видеть по своим отделам».
"""

from datetime import timedelta
from zoneinfo import ZoneInfo

from django.db.models import Exists, OuterRef
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired, effective_modules
from apps.core.api_permissions import permission_required
from apps.core.models import Company
from apps.core.tenancy import get_current_company_id
from apps.core.visibility import restrict_orders

from .consignments.models import Consignment, ConsignmentPoint
from .trips.models import Trip, TripConsignment

DAYS = 8
VEHICLE_LIMIT = 12
QUEUE_LIMIT = 8
MOVING = ("IN_PROGRESS", "UNLOADING")


def _by_date(p):
    """Сначала остановки с датой, по дате; без даты - по порядку маршрута."""
    return (p.window_from is None, p.window_from.timestamp() if p.window_from else 0, p.seq)


def _span(points, zone, fallback):
    """(город погрузки, город выгрузки, первый день, последний день) по остановкам грузов."""
    loads = sorted(
        (p for p in points if p.kind == ConsignmentPoint.LOAD),
        key=_by_date,
    )
    unloads = sorted(
        (p for p in points if p.kind == ConsignmentPoint.UNLOAD),
        key=_by_date,
    )
    starts = [p.window_from for p in loads if p.window_from]
    ends = [p.window_to or p.window_from for p in unloads if p.window_from]
    start = min(starts).astimezone(zone).date() if starts else fallback
    end = max(ends).astimezone(zone).date() if ends else start
    if start is None:  # известна только выгрузка
        start = end
    elif end is None or end < start:
        end = start
    route = " → ".join(
        c for c in [loads[0].city if loads else "", unloads[-1].city if unloads else ""] if c
    )
    return route, start, end


def loads_plan(request):
    membership = request.membership
    company = Company.objects.get(pk=get_current_company_id())
    zone = ZoneInfo(company.timezone)
    today = timezone.now().astimezone(zone).date()
    last = today + timedelta(days=DAYS - 1)
    days = [today + timedelta(days=i) for i in range(DAYS)]

    vehicles_out = []
    role = getattr(membership, "role", None)
    can_fleet = (
        "fleet" in effective_modules(request)
        and bool(role)
        and "fleet.view" in role.permissions
    )
    if can_fleet:
        from apps.fleet.models import Vehicle
        from apps.fleet.services import reminders

        overdue = {}
        for r in reminders():
            if r["state"] == "overdue":
                overdue.setdefault(r["vehicle"], r["title"])
        vehicles = list(
            Vehicle.objects.exclude(status=Vehicle.INACTIVE)
            .exclude(kind="trailer")
            .order_by("plate")[:VEHICLE_LIMIT]
        )
        trips = (
            Trip.objects.filter(
                vehicle__in=vehicles, deleted_at__isnull=True, status__is_final=False
            )
            .select_related("status", "driver")
            .order_by("created_at", "id")
        )
        by_vehicle = {}
        trip_list = list(trips)
        links = TripConsignment.objects.filter(trip__in=trip_list).values_list(
            "trip_id", "consignment_id"
        )
        cons_of = {}
        for trip_id, cons_id in links:
            cons_of.setdefault(trip_id, set()).add(cons_id)
        all_cons = {c for s in cons_of.values() for c in s}
        points = {}
        for p in ConsignmentPoint.objects.filter(consignment_id__in=all_cons):
            points.setdefault(p.consignment_id, []).append(p)
        for t in trip_list:
            pts = [p for c in cons_of.get(t.pk, ()) for p in points.get(c, [])]
            route, start, end = _span(pts, zone, t.created_at.astimezone(zone).date())
            # рейс не завершён, а плановая выгрузка прошла - он ещё идёт: полоса до сегодня
            end = max(end, today)
            if start > last:
                continue
            by_vehicle.setdefault(t.vehicle_id, []).append(
                {
                    "id": t.pk,
                    "number": t.number,
                    "route": route or t.number,
                    "start": start,
                    "end": end,
                    "moving": (t.status.code or "") in MOVING,
                    "driver": t.driver.full_name if t.driver_id else "",
                }
            )
        for v in vehicles:
            rows = by_vehicle.get(v.pk, [])
            blocked = v.status == Vehicle.REPAIR or v.pk in overdue
            vehicles_out.append(
                {
                    "id": v.pk,
                    "plate": v.plate,
                    "sub": next((r["driver"] for r in rows if r["driver"]), ""),
                    "blocked": blocked,
                    "blocked_reason": "repair"
                    if v.status == Vehicle.REPAIR
                    else (overdue.get(v.pk, "") if blocked else ""),
                    "trips": rows,
                }
            )

    in_trip = TripConsignment.objects.filter(
        consignment=OuterRef("pk"), trip__deleted_at__isnull=True
    ).exclude(trip__status__code="CANCELLED")
    queue_qs = (
        Consignment.objects.filter(order__deleted_at__isnull=True, order__status__is_final=False)
        .filter(~Exists(in_trip))
        .select_related("order")
    )
    queue_qs = restrict_orders(queue_qs, membership, "order__")
    queue = []
    for c in queue_qs.prefetch_related("points").order_by("id")[:200]:
        route, start, end = (
            _span(list(c.points.all()), zone, None) if c.points.all() else ("", None, None)
        )
        if start is None or end < today or start > last:
            continue
        queue.append(
            {
                "id": c.pk,
                "order": c.order_id,
                "name": c.name,
                "route": route or c.name,
                "start": start,
                "end": end,
            }
        )
    queue.sort(key=lambda r: (r["start"], r["id"]))
    return {
        "days": days,
        "vehicles": vehicles_out,
        "queue": queue[:QUEUE_LIMIT],
        "queue_total": len(queue),
    }


class DashboardLoadsPlanView(APIView):
    """Карточка «План погрузок»: техника по дням и грузы, которым нужна машина."""

    def get_permissions(self):
        return [ModuleRequired("logistics")(), permission_required("orders.view")()]

    def get(self, request):
        return Response(loads_plan(request))
