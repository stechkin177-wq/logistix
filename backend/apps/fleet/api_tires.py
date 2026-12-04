"""API учёта шин: список и карточка, установка/снятие/перестановка/заметка, схема техники."""

from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from . import services, tires
from .api_maintenance import Base, _date, _int
from .models import Tire, TireEvent, Vehicle


def _resource(value) -> int:
    km = _int(value, "resource_km")
    if not 1000 <= km <= 2_000_000:
        raise ValidationError({"resource_km": "Ресурс от 1 000 до 2 000 000 км"})
    return km


def tire_json(t: Tire, cfg=None) -> dict:
    cfg = cfg or services.fleet_settings()
    km = tires.current_km(t)
    return {
        "id": t.pk, "number": t.number, "brand": t.brand, "model": t.model_name, "size": t.size,
        "season": t.season, "status": t.status, "vehicle": t.vehicle_id,
        "plate": t.vehicle.plate if t.vehicle_id else "", "position": t.position,
        "mounted_at": t.mounted_at, "km": km, "resource_km": t.resource_km,
        "left_km": max(0, t.resource_km - km), "needs_replacement": t.needs_replacement,
        "note": t.note, "state": tires.state(t, cfg.tire_warn_percent),
    }  # fmt: skip


def event_json(e: TireEvent) -> dict:
    return {
        "id": e.pk, "kind": e.kind, "date": e.on_date,
        "plate": e.vehicle.plate if e.vehicle_id else "", "position": e.position,
        "odometer_km": e.odometer_km, "km": e.km, "note": e.note,
    }  # fmt: skip


def _fill(t: Tire, data) -> Tire:
    number = str(data.get("number", t.number) or "").strip()
    if not number:
        raise ValidationError({"number": "Укажите номер шины"})
    if Tire.objects.filter(number__iexact=number).exclude(pk=t.pk).exists():
        raise ValidationError({"number": "Шина с таким номером уже есть"})
    t.number = number[:64]
    for field, key in (
        ("brand", "brand"),
        ("model_name", "model"),
        ("size", "size"),
        ("note", "note"),
    ):
        if key in data:
            setattr(t, field, str(data.get(key) or "").strip()[: 500 if key == "note" else 64])
    if "season" in data:
        if data["season"] not in dict(Tire.SEASONS):
            raise ValidationError({"season": "Неизвестный сезон"})
        t.season = data["season"]
    if data.get("resource_km") not in (None, ""):
        t.resource_km = _resource(data["resource_km"])
    if "km_before" in data and t.status != Tire.MOUNTED:
        t.km_before = _int(data.get("km_before"), "km_before")
    return t


class TiresView(Base):
    def get(self, request):
        cfg = services.fleet_settings()
        qs = Tire.objects.select_related("vehicle")
        if (st := request.query_params.get("status")) in dict(Tire.STATUSES):
            qs = qs.filter(status=st)
        if (v := request.query_params.get("vehicle")) and v.isdigit():
            qs = qs.filter(vehicle_id=int(v))
        vehicles = Vehicle.objects.order_by("plate")
        return Response({
            "results": [tire_json(t, cfg) for t in qs[:500]],
            "vehicles": [{"id": v.pk, "plate": v.plate, "kind": v.kind} for v in vehicles],
            "default_resource_km": cfg.tire_default_resource_km,
            "warn_percent": cfg.tire_warn_percent,
        })  # fmt: skip

    def post(self, request):
        data = request.data
        t = Tire(resource_km=services.fleet_settings().tire_default_resource_km)
        _fill(t, data)
        t.km_before = _int(data.get("km_before", 0) or 0, "km_before")
        t.save()
        from django.utils import timezone

        tires._log(t, TireEvent.ADD, request.user, timezone.localdate())
        return Response(tire_json(t), status=201)


class TireDetailView(Base):
    def get(self, request, pk):
        t = get_object_or_404(Tire.objects.select_related("vehicle"), pk=pk)
        events = t.events.select_related("vehicle")
        return Response({**tire_json(t), "events": [event_json(e) for e in events]})

    def patch(self, request, pk):
        t = get_object_or_404(Tire.objects.select_related("vehicle"), pk=pk)
        _fill(t, request.data).save()
        return Response(tire_json(t))


class TireActionView(Base):
    """POST /api/tires/<pk>/<action>/: mount, dismount, move, note, scrap."""

    def post(self, request, pk, action):
        t = get_object_or_404(Tire.objects.select_related("vehicle"), pk=pk)
        d = request.data
        on_date = _date(d.get("date"), "date", required=False) or services.company_today()
        km = d.get("odometer_km")
        km = None if km in (None, "") else _int(km, "odometer_km")
        user = request.user
        if action == "mount":
            veh = (
                get_object_or_404(Vehicle, pk=int(d["vehicle"]))
                if str(d.get("vehicle") or "").isdigit()
                else None
            )
            if veh is None:
                raise ValidationError({"vehicle": "Выберите технику"})
            tires.mount(t, vehicle=veh, position=str(d.get("position") or ""), odometer_km=km,
                        on_date=on_date, user=user)  # fmt: skip
        elif action in ("dismount", "scrap"):
            if t.status == Tire.MOUNTED:
                tires.dismount(t, odometer_km=km, on_date=on_date, user=user,
                               scrap=action == "scrap",
                               note=str(d.get("note") or "")[:500])  # fmt: skip
            elif action == "scrap" and t.status == Tire.STOCK:
                t.status = Tire.SCRAPPED
                t.save(update_fields=["status"])
                tires._log(t, TireEvent.SCRAP, user, on_date, note=str(d.get("note") or "")[:500])
            else:
                raise ValidationError({"tire": "Действие недоступно"})
        elif action == "move":
            tires.move(t, position=str(d.get("position") or ""), on_date=on_date, user=user)
        elif action == "note":
            was = t.needs_replacement
            text = str(d.get("note") or "")
            tires.add_note(t, text=text, needs_replacement=bool(d.get("needs_replacement")),
                           on_date=on_date, user=user, odometer_km=km)  # fmt: skip
            if t.needs_replacement and not was:
                tires.notify_damaged(t, text)
        else:
            raise ValidationError({"action": "Неизвестное действие"})
        t.refresh_from_db()
        return Response(tire_json(t))


class VehicleTiresView(Base):
    """Схема техники: места и шины на них."""

    def get(self, request, pk):
        v = get_object_or_404(Vehicle, pk=pk)
        cfg = services.fleet_settings()
        mounted = {t.position: t for t in Tire.objects.filter(vehicle=v, status=Tire.MOUNTED)}
        return Response({
            "vehicle": {"id": v.pk, "plate": v.plate, "kind": v.kind},
            "positions": [
                {**p, "tire": tire_json(mounted[p["code"]], cfg) if p["code"] in mounted else None}
                for p in tires.positions_for(v)
            ],
        })  # fmt: skip


class TireSettingsView(Base):
    def _out(self, cfg):
        return {
            "default_resource_km": cfg.tire_default_resource_km,
            "warn_percent": cfg.tire_warn_percent,
        }

    def get(self, request):
        return Response(self._out(services.fleet_settings()))

    def patch(self, request):
        cfg = services.fleet_settings()
        if "default_resource_km" in request.data:
            cfg.tire_default_resource_km = _resource(request.data["default_resource_km"])
        if "warn_percent" in request.data:
            pct = _int(request.data["warn_percent"], "warn_percent")
            if not 0 <= pct <= 100:
                raise ValidationError({"warn_percent": "От 0 до 100 процентов"})
            cfg.tire_warn_percent = pct
        cfg.save()
        return Response(self._out(cfg))
