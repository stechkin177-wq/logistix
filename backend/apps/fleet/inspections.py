"""Осмотр техники водителем (DVIR): чек-лист, результаты, заявки на ремонт, блокировка выезда.

Каждая найденная неисправность сразу становится заявкой на ремонт (раздел «Техобслуживание»).
Критичная неисправность по настройке компании не даёт водителю выехать, пока заявка не закрыта:
по умолчанию только предупреждение.
"""

from django.db import IntegrityError, transaction
from rest_framework.exceptions import ValidationError

from . import services
from .models import Inspection, InspectionItem, InspectionResult, ServiceRecord, Vehicle

OPEN = (ServiceRecord.PLANNED, ServiceRecord.IN_PROGRESS)

# (название, критично, вид техники: "" - все)
DEFAULTS = [
    ("Шины и давление", True, ""),
    ("Тормоза", True, ""),
    ("Рулевое управление", True, ""),
    ("Свет и габариты", False, ""),
    ("Уровень масла и жидкостей", False, ""),
    ("Стёкла, зеркала, дворники", False, ""),
    ("Аптечка", False, ""),
    ("Огнетушитель", False, ""),
    ("Знак аварийной остановки", False, ""),
    ("Документы на машину и груз", False, ""),
    ("Крепление груза, пломбы", False, ""),
    ("Сцепное устройство", True, "trailer"),
    ("Опоры и колёса прицепа", False, "trailer"),
]


def ensure_items() -> None:
    """Если списка у компании ещё нет - создаётся стандартный (дальше правится в офисе)."""
    if InspectionItem.objects.exists():
        return
    for order, (title, critical, kind) in enumerate(DEFAULTS):
        InspectionItem.objects.create(
            title=title, is_critical=critical, vehicle_kind=kind, order=order
        )


def items_for(vehicle: Vehicle):
    ensure_items()
    return [
        i
        for i in InspectionItem.objects.filter(is_active=True)
        if not i.vehicle_kind or i.vehicle_kind == vehicle.kind
    ]


def blocking_defects(vehicle: Vehicle):
    """Критичные неисправности по технике, по которым заявка на ремонт ещё не закрыта."""
    return InspectionResult.objects.filter(
        inspection__vehicle=vehicle, is_critical=True, ok=False, repair__status__in=OPEN
    )


def start_blocked(vehicle: Vehicle | None) -> bool:
    if vehicle is None or not services.fleet_settings().block_on_critical:
        return False
    return blocking_defects(vehicle).exists()


def submit(
    *, driver, user, trip, vehicle: Vehicle, kind, odometer_km, lat, lon, note, client_id, answers
) -> tuple[Inspection, bool]:
    """Сохраняет осмотр. Возвращает (осмотр, создан_ли). Повтор с тем же client_id - без дублей."""
    if client_id:
        existing = Inspection.objects.filter(driver=driver, client_id=client_id).first()
        if existing is not None:
            return existing, False
    items = {i.pk: i for i in items_for(vehicle)}
    by_item = {}
    for a in answers:
        try:
            pk = int(a.get("item"))
        except (TypeError, ValueError):
            raise ValidationError({"results": "Неверный пункт"}) from None
        if pk not in items:
            raise ValidationError({"results": "Пункта нет в списке для этой техники"})
        by_item[pk] = a
    missing = [i.title for pk, i in items.items() if pk not in by_item]
    if missing:
        raise ValidationError({"results": f"Не отмечено: {', '.join(missing[:3])}"})
    defects = []
    for pk, a in by_item.items():
        if not bool(a.get("ok")) and not str(a.get("comment") or "").strip():
            raise ValidationError({"results": f"Опишите неисправность: {items[pk].title}"})
    try:
        with transaction.atomic():
            insp = Inspection.objects.create(
                vehicle=vehicle, driver=driver, trip=trip, kind=kind, odometer_km=odometer_km,
                lat=lat, lon=lon, note=note[:500], client_id=client_id,
                status=Inspection.OK,
            )  # fmt: skip
            for pk, item in items.items():
                a = by_item[pk]
                ok = bool(a.get("ok"))
                comment = str(a.get("comment") or "").strip()[:500]
                repair = None
                if not ok:
                    repair = ServiceRecord.objects.create(
                        vehicle=vehicle, kind=ServiceRecord.REPAIR, status=ServiceRecord.PLANNED,
                        title=f"Осмотр: {item.title}"[:255], description=comment,
                        reported_by=driver, planned_date=services.company_today(),
                    )  # fmt: skip
                    defects.append(item)
                InspectionResult.objects.create(
                    inspection=insp, item=item, title=item.title, is_critical=item.is_critical,
                    ok=ok, comment=comment, repair=repair,
                )  # fmt: skip
            if defects:
                insp.status = Inspection.DEFECTS
                insp.save(update_fields=["status"])
    except IntegrityError:  # гонка двух повторов с одним client_id
        return Inspection.objects.get(driver=driver, client_id=client_id), False
    if defects:
        from apps.notifications import services as ns

        critical = any(d.is_critical for d in defects)
        ns.notify(
            "fleet.defect", ns.office_users("fleet.update"),
            {
                "plate": vehicle.plate, "count": len(defects), "critical": critical,
                "driver": driver.full_name if driver else "",
                "items": ", ".join(d.title for d in defects)[:200],
            },
            link="/maintenance", actor=user,
        )  # fmt: skip
    return insp, True
