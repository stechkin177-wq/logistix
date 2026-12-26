"""Текущий рейс машины или водителя для колонки «Сейчас» в списках техники и водителей.

Текущий - незавершённый рейс, который уже едет («В пути», «На выгрузке»); если такого нет -
последний созданный из ожидающих. Машина стоит тягачом/машиной или прицепом, водитель - водителем рейса.
"""

from django.db.models import Case, OuterRef, Q, Subquery, Value, When

from .models import Trip

MOVING = ("IN_PROGRESS", "UNLOADING")


def _subquery(cond, field):
    return Subquery(
        Trip.objects.filter(cond, deleted_at__isnull=True, status__is_final=False)
        .annotate(moving=Case(When(status__code__in=MOVING, then=Value(0)), default=Value(1)))
        .order_by("moving", "-created_at", "-id")
        .values(field)[:1]
    )


def annotate_current_trip(qs, role: str):
    """role: "vehicle" (тягач/машина или прицеп) или "driver"."""
    if role == "vehicle":
        cond = Q(vehicle=OuterRef("pk")) | Q(trailer=OuterRef("pk"))
    else:
        cond = Q(driver=OuterRef("pk"))
    return qs.annotate(
        current_trip_id=_subquery(cond, "id"),
        current_trip_number=_subquery(cond, "number"),
        current_trip_status=_subquery(cond, "status__name"),
        current_trip_code=_subquery(cond, "status__code"),
    )


def current_trip(obj) -> dict | None:
    """Поле сериализатора из аннотаций (в карточке без аннотаций - None)."""
    trip_id = getattr(obj, "current_trip_id", None)
    if not trip_id:
        return None
    return {
        "id": trip_id,
        "number": obj.current_trip_number,
        "status": obj.current_trip_status,
        "code": obj.current_trip_code or "",
    }
