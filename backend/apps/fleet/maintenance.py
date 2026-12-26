"""Техобслуживание: регламенты ТО, ремонты, склад запчастей, обзор по парку.

Деньги здесь не хранятся: стоимость работ и запчастей - расход в финансах
(ServiceRecord.expense).
Официальный пробег не меняется: пробег записи ТО справочный."""

from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from rest_framework.exceptions import ValidationError

from . import services, tires
from .models import MaintenanceRule, Part, ServiceRecord, StockMovement, Vehicle

DONE = ServiceRecord.DONE


def applies(rule: MaintenanceRule, vehicle: Vehicle) -> bool:
    if not rule.is_active:
        return False
    if rule.vehicle_id is not None:
        return rule.vehicle_id == vehicle.pk
    return not rule.vehicle_kind or rule.vehicle_kind == vehicle.kind


def next_due(rule: MaintenanceRule, done_date: date | None, odometer_km: int | None):
    nd = (
        done_date + timedelta(days=rule.interval_days) if done_date and rule.interval_days else None
    )
    nk = odometer_km + rule.interval_km if odometer_km is not None and rule.interval_km else None
    return nd, nk


def rules_status(
    days: int = 30, km_margin: int = 1000, vehicle_id: int | None = None
) -> list[dict]:
    """По каждой паре «машина - действующий регламент»: когда выполнено и когда следующее."""
    today = services.company_today()
    rules = list(MaintenanceRule.objects.filter(is_active=True).select_related("vehicle"))
    vehicles = Vehicle.objects.exclude(status=Vehicle.INACTIVE).order_by("plate")
    if vehicle_id:
        vehicles = vehicles.filter(pk=vehicle_id)
    vehicles = list(vehicles)
    odometers = services.odometers([v.pk for v in vehicles])
    lasts: dict[tuple[int, int], ServiceRecord] = {}
    done = ServiceRecord.objects.filter(vehicle__in=vehicles, rule__in=rules, status=DONE)
    for rec in done.order_by("-done_date", "-id"):
        lasts.setdefault((rec.vehicle_id, rec.rule_id), rec)
    out = []
    for vehicle in vehicles:
        current = odometers.get(vehicle.pk)
        for rule in rules:
            if not applies(rule, vehicle):
                continue
            last = lasts.get((vehicle.pk, rule.pk))
            due_date = due_km = None
            state = "never"
            if last is not None:
                due_date, due_km = next_due(rule, last.done_date, last.odometer_km)
                state = services._state(due_date, due_km, current, today, days, km_margin) or "ok"
                if due_date is None and (due_km is None or current is None):
                    state = "no_km"  # регламент по пробегу, а пробега нет: судить не по чему
            out.append(
                {
                    "rule_id": rule.pk,
                    "title": rule.title,
                    "vehicle": vehicle.pk,
                    "plate": vehicle.plate,
                    "state": state,
                    "last_date": last.done_date if last else None,
                    "last_km": last.odometer_km if last else None,
                    "due_date": due_date,
                    "due_km": due_km,
                    "current_km": current,
                }
            )
    order = {"overdue": 0, "due_soon": 1, "no_km": 2, "never": 3, "ok": 4}
    out.sort(key=lambda r: (order[r["state"]], r["due_date"] or date.max, r["plate"]))
    return out


def check_done_date(day: date | None) -> None:
    if day is not None and day > services.company_today():
        raise ValidationError({"done_date": "Дата выполнения не может быть в будущем"})


def complete_rule(
    rule, vehicle, *, done_date, odometer_km=None, supplier=None, note=""
) -> ServiceRecord:
    if not applies(rule, vehicle):
        raise ValidationError({"vehicle": "Регламент не относится к этой технике"})
    check_done_date(done_date)
    if odometer_km is None:
        odometer_km = services.latest_odometer(vehicle.pk)
    nd, nk = next_due(rule, done_date, odometer_km)
    return ServiceRecord.objects.create(
        vehicle=vehicle,
        kind=ServiceRecord.MAINTENANCE,
        status=DONE,
        title=rule.title,
        done_date=done_date,
        odometer_km=odometer_km,
        description=note,
        rule=rule,
        supplier=supplier,
        next_due_date=nd,
        next_due_km=nk,
    )


def sync_vehicle_status(vehicle: Vehicle, *, closed: bool = False) -> None:
    """Открытый ремонт «в работе» ставит технику «в ремонте»; закрыли последний такой ремонт
    (closed) - она возвращается в работу. Статус, выставленный вручную, другие заявки не меняют."""
    busy = ServiceRecord.objects.filter(
        vehicle=vehicle, kind=ServiceRecord.REPAIR, status=ServiceRecord.IN_PROGRESS
    ).exists()
    if busy and vehicle.status == Vehicle.ACTIVE:
        Vehicle.objects.filter(pk=vehicle.pk).update(status=Vehicle.REPAIR)
    elif closed and not busy and vehicle.status == Vehicle.REPAIR:
        Vehicle.objects.filter(pk=vehicle.pk).update(status=Vehicle.ACTIVE)


# --- склад ---


def stock_of(part_id: int) -> Decimal:
    total = StockMovement.objects.filter(part_id=part_id).aggregate(s=Sum("quantity"))["s"]
    return total or Decimal(0)


def parts_with_stock() -> list[tuple[Part, Decimal]]:
    sums = dict(StockMovement.objects.values_list("part_id").annotate(s=Sum("quantity")))
    return [(p, sums.get(p.pk) or Decimal(0)) for p in Part.objects.select_related("supplier")]


def parts_of(service: ServiceRecord) -> list[dict]:
    """Запчасти, которые сейчас числятся за ремонтом: списано минус возвращено."""
    out: dict[int, dict] = {}
    rows = StockMovement.objects.filter(service=service).select_related("part").order_by("id")
    for x in rows:
        row = out.setdefault(x.part_id, {"id": x.part_id, "part": x.part, "quantity": Decimal(0)})
        row["quantity"] -= x.quantity
    return [r for r in out.values() if r["quantity"] > 0]


def return_parts(service: ServiceRecord, user) -> None:
    """Ремонт отменили: списанные на него запчасти возвращаются на склад (один раз)."""
    if service.status != ServiceRecord.CANCELLED:
        return
    ServiceRecord.objects.select_for_update().get(pk=service.pk)
    for row in parts_of(service):
        add_movement(
            row["part"], kind=StockMovement.RECEIPT, quantity=row["quantity"],
            moved_on=services.company_today(), user=user, service=service,
            vehicle=service.vehicle, note="Возврат: ремонт отменён",
        )  # fmt: skip


@transaction.atomic
def add_movement(
    part, *, kind, quantity, moved_on, user, service=None, vehicle=None, note=""
) -> StockMovement:
    """receipt/writeoff: quantity > 0 (знак ставит сервис); inventory: фактический остаток."""
    Part.objects.select_for_update().get(pk=part.pk)  # два списания сразу: второе видит остаток
    before = stock_of(part.pk)
    if kind == StockMovement.INVENTORY:
        delta = quantity - before
        if delta == 0:
            raise ValidationError({"quantity": "Остаток уже совпадает"})
    elif quantity <= 0:
        raise ValidationError({"quantity": "Количество должно быть больше нуля"})
    elif kind == StockMovement.RECEIPT:
        delta = quantity
    elif kind == StockMovement.WRITEOFF:
        if quantity > before:
            raise ValidationError({"quantity": f"На складе только {before} {part.unit}"})
        delta = -quantity
    else:
        raise ValidationError({"kind": "Неизвестный вид движения"})
    move = StockMovement.objects.create(
        part=part,
        kind=kind,
        quantity=delta,
        moved_on=moved_on,
        service=service,
        vehicle=vehicle,
        note=note[:255],
        created_by=user,
    )
    after = before + delta
    if delta < 0 and before > part.min_stock >= after:
        _notify_low(part, after)
    return move


def _notify_low(part, stock) -> None:
    from apps.notifications import services as ns

    ns.notify(
        "fleet.low_stock",
        ns.office_users("fleet.update"),
        {
            "part": part.name,
            "stock": str(stock),
            "unit": part.unit,
            "min_stock": str(part.min_stock),
        },
        link="/maintenance",
    )


# --- обзор ---


def overview(days: int = 30, km_margin: int = 1000) -> dict:
    rules = [r for r in rules_status(days, km_margin) if r["state"] in ("overdue", "due_soon")]
    in_repair = list(Vehicle.objects.filter(status=Vehicle.REPAIR).values("id", "plate"))
    open_repairs = ServiceRecord.objects.filter(
        kind=ServiceRecord.REPAIR, status__in=[ServiceRecord.PLANNED, ServiceRecord.IN_PROGRESS]
    )
    low = [
        {"id": p.pk, "name": p.name, "unit": p.unit, "stock": str(s), "min_stock": str(p.min_stock)}
        for p, s in parts_with_stock()
        if p.is_active and s <= p.min_stock and p.min_stock > 0
    ]
    return {
        "rules": rules,
        "in_repair": in_repair,
        "low_stock": low,
        "tires_attention": tires.attention(),
        "open_requests": open_repairs.filter(status=ServiceRecord.PLANNED).count(),
        "open_repairs": open_repairs.filter(status=ServiceRecord.IN_PROGRESS).count(),
        "warranty_soon": [
            {
                "id": r.pk,
                "title": r.title,
                "plate": r.vehicle.plate,
                "warranty_until": r.warranty_until,
            }
            for r in ServiceRecord.objects.filter(
                status=DONE,
                warranty_until__gte=services.company_today(),
                warranty_until__lte=services.company_today() + timedelta(days=days),
            ).select_related("vehicle")
        ],
    }
