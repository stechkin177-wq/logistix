from datetime import date, timedelta

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing import events
from apps.billing.models import BillingEvent
from apps.billing.permissions import ModuleRequired
from apps.core import platform
from apps.core.api_permissions import permission_required

from . import services
from .models import City, ContactView, FleetListing


class PublicListingSerializer(serializers.ModelSerializer):
    """Только публичные поля: контакт сюда НЕ входит (отдаётся отдельной кнопкой)."""

    company_name = serializers.CharField(source="company.name", read_only=True)
    contact_opened = serializers.SerializerMethodField()

    class Meta:
        model = FleetListing
        fields = [
            "id", "company_name", "city", "region", "body_type", "capacity_kg", "volume_m3",
            "available_from", "available_to", "directions", "comment", "created_at",
            "expires_at", "contact_opened",
        ]  # fmt: skip

    def get_contact_opened(self, obj):
        return obj.id in self.context.get("opened", ())


class MineSerializer(PublicListingSerializer):
    views_count = serializers.IntegerField(read_only=True)
    active = serializers.SerializerMethodField()

    class Meta(PublicListingSerializer.Meta):
        fields = [*PublicListingSerializer.Meta.fields, "views_count", "active", "withdrawn_at"]

    def get_active(self, obj):
        return obj.withdrawn_at is None and obj.expires_at > timezone.now()


class PublishSerializer(serializers.Serializer):
    city = serializers.CharField(max_length=120)
    region = serializers.CharField(max_length=120, required=False, allow_blank=True)
    body_type = serializers.CharField(max_length=64, required=False, allow_blank=True)
    capacity_kg = serializers.IntegerField(min_value=1, max_value=200000, required=False)
    volume_m3 = serializers.DecimalField(
        max_digits=8, decimal_places=2, min_value=0, required=False
    )
    available_from = serializers.DateField()
    available_to = serializers.DateField(required=False, allow_null=True)
    directions = serializers.CharField(max_length=255, required=False, allow_blank=True)
    comment = serializers.CharField(max_length=500, required=False, allow_blank=True)
    consent = serializers.BooleanField()

    def validate(self, attrs):
        for key in ("city", "region", "body_type", "directions", "comment"):
            if key in attrs:
                attrs[key] = attrs[key].strip()
        if not attrs["city"]:
            raise serializers.ValidationError({"city": "Укажите город"})
        end = attrs.get("available_to")
        if end and end < attrs["available_from"]:
            raise serializers.ValidationError({"available_to": "Раньше даты начала"})
        # дата клиента может отставать от пояса сервера на сутки: прошлым считаем вчера и раньше
        if (end or attrs["available_from"]) < timezone.localdate() - timedelta(days=1):
            raise serializers.ValidationError({"available_from": "Дата уже прошла"})
        return attrs


def _company(request):
    return request.membership.company


class ListingsView(APIView):
    """Витрина для экспедиторов: активные публикации чужих компаний с фильтрами."""

    def get_permissions(self):
        return [ModuleRequired("forwarding")(), permission_required("board.view")()]

    def get(self, request):
        services.ensure_open()
        company = _company(request)
        qs = services.active_listings().exclude(company=company).select_related("company")
        p = request.query_params
        radius = None
        center = None
        if p.get("radius_km"):
            try:
                radius = float(p["radius_km"])
            except ValueError:
                raise ValidationError({"radius_km": "Введите число"}) from None
            if not 0 < radius <= 3000:
                raise ValidationError({"radius_km": "От 1 до 3000 км"})
            center = services.find_city(p.get("city", ""))
            if center is None:
                raise ValidationError({"city": "Для поиска по радиусу выберите город из списка"})
        elif p.get("city"):
            qs = qs.filter(city__icontains=p["city"].strip())
        if p.get("region"):
            qs = qs.filter(region__icontains=p["region"].strip())
        if p.get("body_type"):
            qs = qs.filter(body_type__icontains=p["body_type"].strip())
        if p.get("min_capacity_kg"):
            try:
                qs = qs.filter(capacity_kg__gte=int(p["min_capacity_kg"]))
            except ValueError:
                raise ValidationError({"min_capacity_kg": "Введите число"}) from None
        if p.get("date"):
            try:
                day = date.fromisoformat(p["date"])
            except ValueError:
                raise ValidationError({"date": "Формат ГГГГ-ММ-ДД"}) from None
            qs = qs.filter(available_from__lte=day).filter(
                Q(available_to__isnull=True) | Q(available_to__gte=day)
            )
        rows = list(qs.order_by("-created_at")[:500])
        distances = {}
        if center is not None:
            kept = []
            for row in rows:
                if row.lat is not None and row.lon is not None:
                    dist = services.distance_km(center.lat, center.lon, row.lat, row.lon)
                elif row.city.lower() == center.name.lower():
                    dist = 0.0  # города нет в справочнике координат, но название совпало
                else:
                    continue
                if dist <= radius:
                    distances[row.id] = round(dist)
                    kept.append(row)
            rows = sorted(kept, key=lambda r: (distances[r.id], -r.created_at.timestamp()))
        rows = rows[:200]
        opened = set(
            ContactView.objects.filter(
                viewer=request.user,
                listing__in=rows,
                created_at__gte=timezone.now() - timedelta(days=1),
            ).values_list("listing_id", flat=True)
        )
        data = PublicListingSerializer(rows, many=True, context={"opened": opened}).data
        if distances:
            for item in data:
                item["distance_km"] = distances.get(item["id"])
        return Response({"results": data})


class CitiesView(APIView):
    """Подсказка города (справочник с координатами) для публикации и поиска по радиусу."""

    permission_classes = [IsAuthenticated]  # справочник не содержит закрытых данных

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        qs = City.objects.all()
        if q:
            qs = qs.filter(name__icontains=q)
        return Response(
            {"results": list(qs.order_by("name").values("id", "name", "region", "lat", "lon")[:20])}
        )


class ContactOpenView(APIView):
    def get_permissions(self):
        return [ModuleRequired("forwarding")(), permission_required("board.view")()]

    def post(self, request, pk):
        listing = get_object_or_404(
            services.active_listings().exclude(company=_company(request)), pk=pk
        )
        return Response(
            services.open_contact(listing=listing, user=request.user, company=_company(request))
        )


class AddCarrierView(APIView):
    """Перенос автора объявления в справочник «Перевозчики» экспедитора."""

    def get_permissions(self):
        return [ModuleRequired("forwarding")(), permission_required("carriers.create")()]

    def post(self, request, pk):
        listing = get_object_or_404(
            services.active_listings().exclude(company=_company(request)).select_related("company"),
            pk=pk,
        )
        carrier, created = services.add_to_carriers(listing=listing, user=request.user)
        return Response(
            {"carrier_id": carrier.pk, "name": carrier.name, "created": created},
            status=201 if created else 200,
        )


class MineView(APIView):
    """Мои публикации (перевозчик) и создание новой."""

    def get_permissions(self):
        return [ModuleRequired("fleet")(), permission_required("board.publish")()]

    @staticmethod
    def _mine(request):
        from django.db.models import Count

        return (
            FleetListing.objects.filter(company=_company(request))
            .select_related("company")
            .annotate(views_count=Count("views"))
            .order_by("-created_at")
        )

    def get(self, request):
        return Response({"results": MineSerializer(self._mine(request)[:50], many=True).data})

    def post(self, request):
        ser = PublishSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        listing = services.publish(
            user=request.user, company=_company(request), data=ser.validated_data
        )
        listing = self._mine(request).get(pk=listing.pk)
        return Response(MineSerializer(listing).data, status=201)


class SuggestView(APIView):
    """Автозаполнение формы «Готов к погрузке» из рейса и машины."""

    def get_permissions(self):
        return [ModuleRequired("fleet")(), permission_required("board.publish")()]

    def get(self, request):
        data = services.suggest_listing(user=request.user, company=_company(request))
        vehicle = data.get("vehicle")
        if vehicle and vehicle["volume_m3"] is not None:
            vehicle["volume_m3"] = str(vehicle["volume_m3"])
        return Response(data)


class MineActionView(APIView):
    action = ""

    def get_permissions(self):
        return [ModuleRequired("fleet")(), permission_required("board.publish")()]

    def post(self, request, pk):
        listing = get_object_or_404(FleetListing, pk=pk, company=_company(request))
        if self.action == "extend":
            services.extend(listing)
        else:
            services.withdraw(listing)
        listing = MineView._mine(request).get(pk=listing.pk)
        return Response(MineSerializer(listing).data)


class PlatformBoardView(APIView):
    """Настройки доски (владелец платформы)."""

    permission_classes = [IsAuthenticated, platform.PlatformAccess]
    platform_write = platform.BOARD

    @staticmethod
    def _state():
        row = services.get_settings()
        return {
            "enabled": row.enabled,
            "ttl_hours": row.ttl_hours,
            "contact_views_per_day": row.contact_views_per_day,
            "max_active_per_company": row.max_active_per_company,
            "active_count": services.active_listings().count(),
        }

    def get(self, request):
        return Response(self._state())

    def patch(self, request):
        row = services.get_settings()
        before = self._state()
        data = request.data
        if "enabled" in data:
            if not isinstance(data["enabled"], bool):
                raise ValidationError({"enabled": "Ожидается да или нет"})
            row.enabled = data["enabled"]
        for key, low, high in (
            ("ttl_hours", 1, 720),
            ("contact_views_per_day", 1, 1000),
            ("max_active_per_company", 1, 100),
        ):
            if key in data:
                try:
                    value = int(data[key])
                except (TypeError, ValueError):
                    raise ValidationError({key: "Введите целое число"}) from None
                if not low <= value <= high:
                    raise ValidationError({key: f"От {low} до {high}"})
                setattr(row, key, value)
        row.save()
        if changes := events.diff(before, self._state()):
            events.record(BillingEvent.SETTINGS, "board", "update", changes, request.user)
        return Response(self._state())


class PlatformCitiesView(APIView):
    """Справочник городов в Центре управления: список и добавление."""

    permission_classes = [IsAuthenticated, platform.PlatformAccess]
    platform_write = platform.BOARD

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        qs = City.objects.all()
        if q:
            qs = qs.filter(name__icontains=q)
        return Response(
            {
                "total": City.objects.count(),
                "results": list(
                    qs.order_by("name").values("id", "name", "region", "lat", "lon")[:200]
                ),
            }
        )

    def post(self, request):
        data = _city_data(request.data)
        if City.objects.filter(name__iexact=data["name"]).exists():
            raise ValidationError({"name": "Такой город уже есть"})
        city = City.objects.create(**data)
        return Response(_city_json(city), status=201)


class PlatformCityView(APIView):
    permission_classes = [IsAuthenticated, platform.PlatformAccess]
    platform_write = platform.BOARD

    def patch(self, request, pk):
        city = get_object_or_404(City, pk=pk)
        data = _city_data({**_city_json(city), **request.data})
        if City.objects.filter(name__iexact=data["name"]).exclude(pk=pk).exists():
            raise ValidationError({"name": "Такой город уже есть"})
        for key, value in data.items():
            setattr(city, key, value)
        city.save()
        return Response(_city_json(city))

    def delete(self, request, pk):
        get_object_or_404(City, pk=pk).delete()
        return Response(status=204)


def _city_json(city):
    return {
        "id": city.id,
        "name": city.name,
        "region": city.region,
        "lat": city.lat,
        "lon": city.lon,
    }


def _city_data(raw) -> dict:
    name = str(raw.get("name") or "").strip()
    if not name:
        raise ValidationError({"name": "Укажите название"})
    out = {"name": name[:120], "region": str(raw.get("region") or "").strip()[:120]}
    for key, low, high in (("lat", -90, 90), ("lon", -180, 180)):
        try:
            value = float(raw.get(key))
        except (TypeError, ValueError):
            raise ValidationError({key: "Введите число"}) from None
        if not low <= value <= high:
            raise ValidationError({key: f"От {low} до {high}"})
        out[key] = value
    return out
