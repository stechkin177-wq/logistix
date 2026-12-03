"""API осмотров: форма и отправка у водителя, журнал и настройка чек-листа в офисе."""

from decimal import Decimal, InvalidOperation

from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired

from . import inspections, photos, services
from .api_maintenance import Base
from .models import Inspection, InspectionItem, Vehicle


def result_json(r) -> dict:
    return {
        "id": r.pk, "title": r.title, "is_critical": r.is_critical, "ok": r.ok,
        "comment": r.comment, "repair": r.repair_id,
        "repair_status": r.repair.status if r.repair_id else "",
    }  # fmt: skip


def inspection_json(i: Inspection, *, detail=False) -> dict:
    out = {
        "id": i.pk, "vehicle": i.vehicle_id, "plate": i.vehicle.plate, "kind": i.kind,
        "status": i.status, "driver_name": i.driver.full_name if i.driver_id else "",
        "trip_number": i.trip.number if i.trip_id else "", "odometer_km": i.odometer_km,
        "created_at": i.created_at, "note": i.note,
        "defects": sum(1 for r in i.results.all() if not r.ok),
        "critical": any(r.is_critical and not r.ok for r in i.results.all()),
    }  # fmt: skip
    if detail:
        out["results"] = [result_json(r) for r in i.results.all()]
        out["lat"] = str(i.lat) if i.lat is not None else None
        out["lon"] = str(i.lon) if i.lon is not None else None
        out["photos"] = [photos.photo_json(p) for p in i.photos.all()]
    return out


class InspectionListView(Base):
    def get(self, request):
        qs = Inspection.objects.select_related("vehicle", "driver", "trip").prefetch_related(
            "results"
        )
        status = request.query_params.get("status")
        if status:
            if status not in dict(Inspection.STATUSES):
                raise ValidationError({"status": "Неизвестный статус"})
            qs = qs.filter(status=status)
        if v := request.query_params.get("vehicle"):
            qs = qs.filter(vehicle_id=int(v) if v.isdigit() else 0)
        return Response({"results": [inspection_json(i) for i in qs[:200]]})


class InspectionDetailView(Base):
    def get(self, request, pk):
        i = get_object_or_404(
            Inspection.objects.select_related("vehicle", "driver", "trip").prefetch_related(
                "results__repair", "photos"
            ),
            pk=pk,
        )
        return Response(inspection_json(i, detail=True))


def item_json(i: InspectionItem) -> dict:
    return {
        "id": i.pk, "title": i.title, "vehicle_kind": i.vehicle_kind,
        "is_critical": i.is_critical, "is_active": i.is_active,
    }  # fmt: skip


class ChecklistView(Base):
    """GET - чек-лист и настройка блокировки; PUT {items, block_on_critical} - сохранить целиком."""

    def get(self, request):
        inspections.ensure_items()
        return Response({
            "items": [item_json(i) for i in InspectionItem.objects.all()],
            "block_on_critical": services.fleet_settings().block_on_critical,
            "vehicle_kinds": [{"code": k, "name": n} for k, n in Vehicle.KINDS],
        })  # fmt: skip

    def put(self, request):
        raw = request.data.get("items")
        if not isinstance(raw, list) or not raw:
            raise ValidationError({"items": "Нужен непустой список пунктов"})
        kinds = dict(Vehicle.KINDS)
        seen, clean = set(), []
        for n, row in enumerate(raw):
            title = str(row.get("title") or "").strip()[:255]
            kind = str(row.get("vehicle_kind") or "")
            if not title:
                raise ValidationError({"items": "У каждого пункта нужно название"})
            if kind and kind not in kinds:
                raise ValidationError({"items": "Неизвестный вид техники"})
            if (title.lower(), kind) in seen:
                raise ValidationError({"items": f"Пункт повторяется: {title}"})
            seen.add((title.lower(), kind))
            clean.append(
                (
                    row.get("id"), title, kind, bool(row.get("is_critical")),
                    bool(row.get("is_active", True)), n,
                )
            )  # fmt: skip
        keep = set()
        for pk, title, kind, critical, active, order in clean:
            obj = InspectionItem.objects.filter(pk=pk).first() if pk else None
            if obj is None:
                obj = InspectionItem()
            obj.title, obj.vehicle_kind, obj.is_critical = title, kind, critical
            obj.is_active, obj.order = active, order
            obj.save()
            keep.add(obj.pk)
        # удалённые из списка пункты скрываются, история осмотров хранит копию названия
        InspectionItem.objects.exclude(pk__in=keep).update(is_active=False)
        if "block_on_critical" in request.data:
            fs = services.fleet_settings()
            fs.block_on_critical = bool(request.data["block_on_critical"])
            fs.save(update_fields=["block_on_critical"])
        return self.get(request)


def _num(value, field, lo, hi):
    if value in (None, ""):
        return None
    try:
        v = Decimal(str(value))
    except InvalidOperation:
        raise ValidationError({field: "Неверное число"}) from None
    if not lo <= v <= hi:
        raise ValidationError({field: "Вне допустимых значений"})
    return v


class DriverInspectionView(APIView):
    """Водитель: GET ?trip=&vehicle= - форма осмотра; POST - отправить результат."""

    def get_permissions(self):
        from apps.drivers.mobile import driver_permissions

        return [*driver_permissions(), ModuleRequired("fleet")()]

    def _context(self, request, trip_id, vehicle_id=None):
        from apps.drivers.mobile import _own_trip

        trip = _own_trip(request, int(trip_id))
        options = [v for v in (trip.vehicle, trip.trailer) if v is not None]
        if not options:
            raise ValidationError({"trip": "На рейс не назначена техника"})
        vehicle = options[0]
        if vehicle_id:
            vehicle = next((v for v in options if str(v.pk) == str(vehicle_id)), None)
            if vehicle is None:
                raise ValidationError({"vehicle": "Эта техника не назначена на рейс"})
        return trip, vehicle, options

    def get(self, request):
        trip_id = request.query_params.get("trip")
        if not (trip_id or "").isdigit():
            raise ValidationError({"trip": "Укажите рейс"})
        trip, vehicle, options = self._context(
            request, trip_id, request.query_params.get("vehicle")
        )
        last = Inspection.objects.filter(vehicle=vehicle).first()
        return Response({
            "vehicle": {"id": vehicle.pk, "plate": vehicle.plate, "kind": vehicle.kind},
            "vehicles": [{"id": v.pk, "plate": v.plate, "kind": v.kind} for v in options],
            "items": [
                {"id": i.pk, "title": i.title, "is_critical": i.is_critical}
                for i in inspections.items_for(vehicle)
            ],
            "last": {"created_at": last.created_at, "status": last.status} if last else None,
            "blocking": [r.title for r in inspections.blocking_defects(vehicle)],
            "block_enabled": services.fleet_settings().block_on_critical,
        })  # fmt: skip

    def post(self, request):
        from apps.drivers.mobile import current_driver

        data = request.data
        if not str(data.get("trip") or "").isdigit():
            raise ValidationError({"trip": "Укажите рейс"})
        trip, vehicle, _ = self._context(request, data["trip"], data.get("vehicle"))
        kind = data.get("kind") or Inspection.PRE
        if kind not in dict(Inspection.KINDS):
            raise ValidationError({"kind": "Неизвестный вид осмотра"})
        km = data.get("odometer_km")
        if km not in (None, ""):
            if not str(km).isdigit() or int(km) > 10_000_000:
                raise ValidationError({"odometer_km": "Неверный пробег"})
            km = int(km)
        else:
            km = None
        answers = data.get("results")
        if not isinstance(answers, list):
            raise ValidationError({"results": "Нужен список результатов"})
        insp, created = inspections.submit(
            driver=current_driver(request), user=request.user, trip=trip, vehicle=vehicle,
            kind=kind, odometer_km=km, lat=_num(data.get("lat"), "lat", Decimal(-90), Decimal(90)),
            lon=_num(data.get("lon"), "lon", Decimal(-180), Decimal(180)),
            note=str(data.get("note") or ""), client_id=str(data.get("client_id") or "")[:64],
            answers=answers,
        )  # fmt: skip
        out = inspection_json(insp, detail=True)
        return Response(out, status=201 if created else 200)
