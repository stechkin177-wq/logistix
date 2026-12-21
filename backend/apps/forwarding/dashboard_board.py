"""Данные карточек дашборда-конструктора про перевозки: GET /api/dashboard/logistics/.

- loads - погрузки, которые ещё предстоят: остановки «погрузка» с окном до 7 дней вперёд у грузов,
  что ещё не уехали (статус груза «запланирован»). Погрузка просрочена, только если груз так и
  не уехал, а окно прошло: у груза «в пути», «на остановке», «на хранении» или «доставлен»
  отметка «погружено» давно не нужна и просрочкой не считается. Раньше - выше;
- cargo - где грузы: сколько грузов запланировано, в пути, на остановке, на хранении
  (доставленные не считаются) и до 6 грузов в пути или на остановке с городом остановки.

Учитывается «видеть по своим отделам» (как в списках заказов и грузов).
"""

from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db.models import Count, F
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.visibility import restrict_orders

from .consignments.models import Consignment, ConsignmentPoint
from .models import Trip

LOADS_DAYS = 7
LOADS_LIMIT = 8
CARGO_LIMIT = 6
OPEN_POINT = [ConsignmentPoint.PLANNED, ConsignmentPoint.ARRIVED]


def _window_end(point, tz) -> datetime:
    """Конец окна погрузки; если окна нет - конец дня начала."""
    if point.window_to:
        return point.window_to
    day = point.window_from.astimezone(tz).date()
    return datetime.combine(day, time.max, tzinfo=tz)


def upcoming_loads(membership, now=None):
    now = now or timezone.now()
    tz = ZoneInfo(membership.company.timezone or "UTC")
    qs = ConsignmentPoint.objects.filter(
        kind=ConsignmentPoint.LOAD,
        status__in=OPEN_POINT,
        consignment__location_status=Consignment.PLANNED,
        window_from__isnull=False,
        window_from__lte=now + timedelta(days=LOADS_DAYS),
        consignment__deleted_at__isnull=True,
        consignment__order__deleted_at__isnull=True,
        consignment__order__status__is_final=False,
    ).select_related("consignment__order")
    qs = restrict_orders(qs, membership, "consignment__order__")
    rows = []
    for p in qs.order_by("window_from", "id")[:LOADS_LIMIT]:
        trip = (
            Trip.objects.filter(consignments=p.consignment_id, deleted_at__isnull=True)
            .exclude(status__code__in=("COMPLETED", "CANCELLED"))
            .order_by("-id")
            .first()
        )
        rows.append(
            {
                "id": p.pk,
                "consignment": p.consignment_id,
                "name": p.consignment.name,
                "order": p.consignment.order.number,
                "order_id": p.consignment.order_id,
                "trip": trip.pk if trip else None,
                "trip_number": trip.number if trip else "",
                "city": p.city,
                "window_from": p.window_from,
                "window_to": p.window_to,
                "arrived": p.status == ConsignmentPoint.ARRIVED,
                "late": _window_end(p, tz) < now,
                "url": f"/trips/{trip.pk}" if trip else f"/orders/{p.consignment.order_id}",
            }
        )
    return rows


def cargo_locations(membership):
    qs = Consignment.objects.filter(
        order__deleted_at__isnull=True, order__status__is_final=False
    ).exclude(location_status=Consignment.DELIVERED)
    qs = restrict_orders(qs, membership, "order__")
    counts = dict(
        qs.values_list("location_status")
        .annotate(n=Count("id"))
        .values_list("location_status", "n")
    )
    moving = (
        qs.filter(location_status__in=[Consignment.IN_TRANSIT, Consignment.AT_STOP])
        .select_related("order", "current_stop")
        .order_by(F("updated_at").desc(), "-id")[:CARGO_LIMIT]
    )
    items = [
        {
            "id": c.pk,
            "name": c.name,
            "order": c.order.number,
            "status": c.location_status,
            "city": c.current_stop.city if c.current_stop_id else "",
            "url": f"/consignments/{c.pk}",
        }
        for c in moving
    ]
    return {
        "counts": {
            code: counts.get(code, 0)
            for code in (
                Consignment.PLANNED,
                Consignment.IN_TRANSIT,
                Consignment.AT_STOP,
                Consignment.IN_STORAGE,
            )
        },
        "items": items,
    }


class DashboardLogisticsView(APIView):
    """Карточки «Ближайшие погрузки» и «Где грузы» одним запросом."""

    def get_permissions(self):
        return [ModuleRequired("logistics")(), permission_required("orders.view")()]

    def get(self, request):
        return Response(
            {
                "loads": upcoming_loads(request.membership),
                "cargo": cargo_locations(request.membership),
            }
        )
