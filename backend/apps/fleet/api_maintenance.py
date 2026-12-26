"""API раздела «Техобслуживание»: обзор, регламенты, ремонты, поставщики, склад запчастей."""

from datetime import date
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.handbooks.models import HandbookValue

from . import maintenance as m
from . import photos, services
from .costs import cost_data, save_cost
from .models import MaintenanceRule, Part, ServiceRecord, StockMovement, Supplier, Vehicle


class Base(APIView):
    """Модуль автопарка: чтение - fleet.view, запись - fleet.update (заявка - fleet.create)."""

    create_permission = "fleet.update"

    def get_permissions(self):
        method = self.request.method
        if method in ("GET", "HEAD"):
            code = "fleet.view"
        elif method == "POST":
            code = self.create_permission
        else:
            code = "fleet.update"
        return [ModuleRequired("fleet")(), permission_required(code)()]


MAX_INT = 2_000_000_000  # предел целого в базе


def _int(value, field, *, lo=0):
    try:
        v = int(value)
    except (TypeError, ValueError):
        raise ValidationError({field: "Нужно целое число"}) from None
    if v < lo or v > MAX_INT:
        raise ValidationError({field: "Неверное значение"})
    return v


def _dec(value, field):
    try:
        out = Decimal(str(value).replace(",", "."))
    except InvalidOperation:
        raise ValidationError({field: "Неверное число"}) from None
    if not out.is_finite() or abs(out) >= 10**8:
        raise ValidationError({field: "Неверное число"})
    if out != round(out, 2):
        raise ValidationError({field: "Не больше двух знаков после запятой"})
    return out


def _date(value, field, *, required=True):
    if value in (None, ""):
        if required:
            raise ValidationError({field: "Укажите дату"})
        return None
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        raise ValidationError({field: "Формат даты ГГГГ-ММ-ДД"}) from None


def _opt(model, pk, field):
    if pk in (None, ""):
        return None
    return get_object_or_404(model, pk=pk) if str(pk).isdigit() else _bad(field)


def _bad(field):
    raise ValidationError({field: "Не найдено"})


# --- обзор ---


class OverviewView(Base):
    def get(self, request):
        return Response(m.overview())


# --- регламенты ---


def rule_json(r: MaintenanceRule) -> dict:
    return {
        "id": r.pk,
        "title": r.title,
        "vehicle": r.vehicle_id,
        "plate": r.vehicle.plate if r.vehicle_id else "",
        "vehicle_kind": r.vehicle_kind,
        "interval_km": r.interval_km,
        "interval_days": r.interval_days,
        "is_active": r.is_active,
    }


def _fill_rule(rule: MaintenanceRule, data) -> MaintenanceRule:
    title = str(data.get("title", rule.title) or "").strip()
    if not title:
        raise ValidationError({"title": "Укажите название"})
    rule.title = title[:255]
    if "vehicle" in data:
        rule.vehicle = _opt(Vehicle, data.get("vehicle"), "vehicle")
    if "vehicle_kind" in data:
        kind = str(data.get("vehicle_kind") or "")
        if kind and kind not in dict(Vehicle.KINDS):
            raise ValidationError({"vehicle_kind": "Неизвестный вид техники"})
        rule.vehicle_kind = kind
    for field in ("interval_km", "interval_days"):
        if field in data:
            raw = data.get(field)
            setattr(rule, field, None if raw in (None, "") else _int(raw, field, lo=1))
    if "is_active" in data:
        rule.is_active = bool(data["is_active"])
    if rule.interval_km is None and rule.interval_days is None:
        raise ValidationError({"interval_km": "Укажите интервал по пробегу или по дням"})
    rule.save()
    return rule


class RulesView(Base):
    def get(self, request):
        rules = MaintenanceRule.objects.select_related("vehicle")
        return Response(
            {
                "results": [rule_json(r) for r in rules],
                "status": m.rules_status(),
                "vehicle_kinds": [{"code": k, "name": n} for k, n in Vehicle.KINDS],
            }
        )

    def post(self, request):
        return Response(rule_json(_fill_rule(MaintenanceRule(), request.data)), status=201)


class RuleDetailView(Base):
    def patch(self, request, pk):
        return Response(
            rule_json(_fill_rule(get_object_or_404(MaintenanceRule, pk=pk), request.data))
        )

    def delete(self, request, pk):
        get_object_or_404(MaintenanceRule, pk=pk).delete()
        return Response(status=204)


class RuleCompleteView(Base):
    """«Выполнено»: создаёт запись ТО по регламенту и сдвигает следующий срок."""

    @transaction.atomic
    def post(self, request, pk):
        rule = get_object_or_404(MaintenanceRule, pk=pk)
        vehicle = get_object_or_404(Vehicle, pk=request.data.get("vehicle"))
        km = request.data.get("odometer_km")
        record = m.complete_rule(
            rule,
            vehicle,
            done_date=_date(
                request.data.get("done_date") or services.company_today().isoformat(), "done_date"
            ),
            odometer_km=None if km in (None, "") else _int(km, "odometer_km"),
            supplier=_opt(Supplier, request.data.get("supplier"), "supplier"),
            note=str(request.data.get("note") or ""),
        )
        save_cost(record, request.data, request)
        return Response(repair_json(record, request), status=201)


# --- ремонты и заявки ---


def repair_json(r: ServiceRecord, request=None) -> dict:
    return {
        **cost_data(r, request),
        "id": r.pk,
        "vehicle": r.vehicle_id,
        "plate": r.vehicle.plate,
        "kind": r.kind,
        "status": r.status,
        "title": r.title,
        "description": r.description,
        "category": r.repair_category.code if r.repair_category_id else "",
        "category_name": r.repair_category.name if r.repair_category_id else "",
        "supplier": r.supplier_id,
        "supplier_name": r.supplier.name if r.supplier_id else "",
        "planned_date": r.planned_date,
        "done_date": r.done_date,
        "odometer_km": r.odometer_km,
        "warranty_until": r.warranty_until,
        "expense": r.expense_id,
        "reported_by": r.reported_by.full_name if r.reported_by_id else "",
        "created_at": r.created_at,
    }


def _category(code):
    if code in (None, ""):
        return None
    value = (
        HandbookValue.objects.filter(handbook__code="repair_category", code=code).first()
        or HandbookValue.objects.filter(
            handbook__code="repair_category", pk=code if str(code).isdigit() else 0
        ).first()
    )
    if value is None:
        raise ValidationError({"category": "Выберите категорию из справочника"})
    return value


def _fill_repair(r: ServiceRecord, data) -> ServiceRecord:
    if "title" in data:
        title = str(data["title"] or "").strip()
        if not title:
            raise ValidationError({"title": "Укажите название"})
        r.title = title[:255]
    for field in ("description",):
        if field in data:
            setattr(r, field, str(data[field] or ""))
    if "category" in data:
        r.repair_category = _category(data["category"])
    if "supplier" in data:
        r.supplier = _opt(Supplier, data["supplier"], "supplier")
    for field in ("planned_date", "done_date", "warranty_until"):
        if field in data:
            setattr(r, field, _date(data[field], field, required=False))
    if data.get("done_date"):
        m.check_done_date(r.done_date)
    if "odometer_km" in data:
        r.odometer_km = (
            None if data["odometer_km"] in (None, "") else _int(data["odometer_km"], "odometer_km")
        )
    if "status" in data:
        if data["status"] not in dict(ServiceRecord.STATUSES):
            raise ValidationError({"status": "Неизвестный статус"})
        r.status = data["status"]
    if r.status == ServiceRecord.DONE and r.done_date is None:
        r.done_date = services.company_today()
    r.save()
    return r


def _with_open(qs) -> list[ServiceRecord]:
    """Открытые ремонты - все, закрытые - последние 200."""
    open_ = Q(status__in=[ServiceRecord.PLANNED, ServiceRecord.IN_PROGRESS])
    rows = [*qs.filter(open_), *qs.exclude(open_).order_by("-id")[:200]]
    return sorted(rows, key=lambda r: -r.pk)


class RepairsView(Base):
    create_permission = "fleet.create"

    def get(self, request):
        qs = ServiceRecord.objects.filter(kind=ServiceRecord.REPAIR).select_related(
            "vehicle", "repair_category", "supplier", "reported_by", "expense__currency"
        )
        status = request.query_params.get("status")
        if status == "open":
            qs = qs.filter(status__in=[ServiceRecord.PLANNED, ServiceRecord.IN_PROGRESS])
        elif status:
            if status not in dict(ServiceRecord.STATUSES):
                raise ValidationError({"status": "Неизвестный статус"})
            qs = qs.filter(status=status)
        if vehicle := request.query_params.get("vehicle"):
            qs = qs.filter(vehicle_id=_int(vehicle, "vehicle"))
        cats = [
            {"code": v.code or str(v.pk), "name": v.name}
            for v in HandbookValue.objects.filter(
                handbook__code="repair_category", is_active=True
            ).order_by("order")
        ]
        return Response(
            {
                "results": [repair_json(r, request) for r in _with_open(qs)],
                "categories": cats,
                "vehicles": list(
                    Vehicle.objects.exclude(status=Vehicle.INACTIVE)
                    .order_by("plate")
                    .values("id", "plate")
                ),
            }
        )

    @transaction.atomic
    def post(self, request):
        vehicle = get_object_or_404(Vehicle, pk=request.data.get("vehicle"))
        r = ServiceRecord(
            vehicle=vehicle, kind=ServiceRecord.REPAIR, status=ServiceRecord.PLANNED, title="x"
        )
        _fill_repair(
            r, {"status": "planned", **{k: v for k, v in request.data.items() if k != "vehicle"}}
        )
        save_cost(r, request.data, request)
        return Response(repair_json(r, request), status=201)


class RepairDetailView(Base):
    def _get(self, pk):
        return get_object_or_404(
            ServiceRecord.objects.select_related(
                "vehicle", "repair_category", "supplier", "reported_by"
            ),
            pk=pk,
            kind=ServiceRecord.REPAIR,
        )

    def get(self, request, pk):
        r = self._get(pk)
        return Response(
            {
                **repair_json(r, request),
                "photos": [photos.photo_json(p) for p in r.photos.all()],
                "parts": [
                    {
                        "id": x["id"],
                        "part": x["part"].name,
                        "unit": x["part"].unit,
                        "quantity": str(x["quantity"]),
                    }
                    for x in m.parts_of(r)
                ],
            }
        )

    @transaction.atomic
    def patch(self, request, pk):
        r = _fill_repair(self._get(pk), request.data)
        m.return_parts(r, request.user)
        save_cost(r, request.data, request)
        return Response(repair_json(r, request))


class RepairPartsView(Base):
    """Списать запчасть со склада на ремонт."""

    @transaction.atomic
    def post(self, request, pk):
        repair = get_object_or_404(
            ServiceRecord.objects.select_for_update(), pk=pk, kind=ServiceRecord.REPAIR
        )
        if repair.status == ServiceRecord.CANCELLED:
            raise ValidationError({"part": "Ремонт отменён: запчасти на него не списываются"})
        part = get_object_or_404(Part, pk=request.data.get("part"))
        move = m.add_movement(
            part,
            kind=StockMovement.WRITEOFF,
            quantity=_dec(request.data.get("quantity"), "quantity"),
            moved_on=services.company_today(),
            user=request.user,
            service=repair,
            vehicle=repair.vehicle,
        )
        return Response({"id": move.pk, "stock": str(m.stock_of(part.pk))}, status=201)


# --- поставщики ---


def supplier_json(s: Supplier) -> dict:
    return {
        "id": s.pk,
        "name": s.name,
        "kind": s.kind,
        "phone": s.phone,
        "address": s.address,
        "note": s.note,
        "is_active": s.is_active,
    }


def _fill_supplier(s: Supplier, data) -> Supplier:
    name = str(data.get("name", s.name) or "").strip()
    if not name:
        raise ValidationError({"name": "Укажите название"})
    if Supplier.objects.filter(name__iexact=name).exclude(pk=s.pk).exists():
        raise ValidationError({"name": "Такой поставщик уже есть"})
    s.name = name[:255]
    if "kind" in data:
        if data["kind"] not in dict(Supplier.KINDS):
            raise ValidationError({"kind": "Неизвестный вид"})
        s.kind = data["kind"]
    for field in ("phone", "address", "note"):
        if field in data:
            setattr(s, field, str(data[field] or "")[:255])
    if "is_active" in data:
        s.is_active = bool(data["is_active"])
    s.save()
    return s


class SuppliersView(Base):
    def get(self, request):
        return Response({"results": [supplier_json(s) for s in Supplier.objects.all()]})

    def post(self, request):
        return Response(supplier_json(_fill_supplier(Supplier(), request.data)), status=201)


class SupplierDetailView(Base):
    def patch(self, request, pk):
        return Response(
            supplier_json(_fill_supplier(get_object_or_404(Supplier, pk=pk), request.data))
        )


# --- склад ---


def part_json(p: Part, stock: Decimal) -> dict:
    return {
        "id": p.pk,
        "name": p.name,
        "sku": p.sku,
        "unit": p.unit,
        "min_stock": str(p.min_stock),
        "stock": str(stock),
        "low": p.min_stock > 0 and stock <= p.min_stock,
        "supplier": p.supplier_id,
        "supplier_name": p.supplier.name if p.supplier_id else "",
        "is_active": p.is_active,
    }


def _fill_part(p: Part, data) -> Part:
    name = str(data.get("name", p.name) or "").strip()
    if not name:
        raise ValidationError({"name": "Укажите название"})
    if Part.objects.filter(name__iexact=name).exclude(pk=p.pk).exists():
        raise ValidationError({"name": "Такая запчасть уже есть"})
    p.name = name[:255]
    for field in ("sku", "unit"):
        if field in data:
            setattr(p, field, str(data[field] or "")[: 64 if field == "sku" else 16])
    if not p.unit:
        p.unit = "шт"
    if "min_stock" in data:
        v = _dec(data["min_stock"] or 0, "min_stock")
        if v < 0:
            raise ValidationError({"min_stock": "Не меньше нуля"})
        p.min_stock = v
    if "supplier" in data:
        p.supplier = _opt(Supplier, data["supplier"], "supplier")
    if "is_active" in data:
        p.is_active = bool(data["is_active"])
    p.save()
    return p


class PartsView(Base):
    def get(self, request):
        q = (request.query_params.get("q") or "").strip().lower()
        rows = [
            part_json(p, s)
            for p, s in m.parts_with_stock()
            if not q or q in p.name.lower() or q in p.sku.lower()
        ]
        return Response({"results": rows})

    def post(self, request):
        p = _fill_part(Part(), request.data)
        return Response(part_json(p, Decimal(0)), status=201)


class PartDetailView(Base):
    def patch(self, request, pk):
        p = _fill_part(get_object_or_404(Part, pk=pk), request.data)
        return Response(part_json(p, m.stock_of(p.pk)))


class PartMovementsView(Base):
    def get(self, request, pk):
        part = get_object_or_404(Part, pk=pk)
        qs = StockMovement.objects.filter(part=part).select_related("vehicle", "service")[:100]
        return Response(
            {
                "results": [
                    {
                        "id": x.pk,
                        "kind": x.kind,
                        "quantity": str(x.quantity),
                        "moved_on": x.moved_on,
                        "plate": x.vehicle.plate if x.vehicle_id else "",
                        "service": x.service_id,
                        "note": x.note,
                    }
                    for x in qs
                ]
            }
        )

    def post(self, request, pk):
        part = get_object_or_404(Part, pk=pk)
        kind = request.data.get("kind")
        vehicle = _opt(Vehicle, request.data.get("vehicle"), "vehicle")
        move = m.add_movement(
            part,
            kind=kind,
            quantity=_dec(request.data.get("quantity"), "quantity"),
            moved_on=_date(
                request.data.get("moved_on") or services.company_today().isoformat(), "moved_on"
            ),
            user=request.user,
            vehicle=vehicle,
            note=str(request.data.get("note") or ""),
        )
        return Response({"id": move.pk, "stock": str(m.stock_of(part.pk))}, status=201)


# --- водитель: сообщить о поломке ---


class BreakdownView(APIView):
    """POST {text, trip?}: заявка на ремонт по технике текущего рейса водителя."""

    def get_permissions(self):
        from apps.drivers.mobile import driver_permissions

        return driver_permissions()

    def post(self, request):
        from apps.drivers.mobile import current_driver, my_trips
        from apps.notifications import services as ns

        driver = current_driver(request)
        text = str(request.data.get("text") or "").strip()
        if not text:
            raise ValidationError({"text": "Опишите, что случилось"})
        trips = (
            my_trips(driver)
            .exclude(status__code__in=["COMPLETED", "CANCELLED"])
            .filter(vehicle__isnull=False)
        )
        if request.data.get("trip"):
            trips = trips.filter(pk=_int(request.data["trip"], "trip"))
        trip = trips.order_by("-id").first()
        if trip is None:
            raise ValidationError({"trip": "Нет рейса с назначенной техникой"})
        record = ServiceRecord.objects.create(
            vehicle=trip.vehicle,
            kind=ServiceRecord.REPAIR,
            status=ServiceRecord.PLANNED,
            title=f"Поломка: {text[:100]}",
            description=text[:2000],
            reported_by=driver,
            planned_date=services.company_today(),
        )
        ns.notify(
            "fleet.breakdown",
            ns.office_users("fleet.update"),
            {"plate": trip.vehicle.plate, "driver": driver.full_name, "text": text[:200]},
            link="/maintenance",
            actor=request.user,
        )
        return Response({"id": record.pk, "plate": trip.vehicle.plate}, status=201)
