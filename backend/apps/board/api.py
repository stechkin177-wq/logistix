from datetime import date, timedelta

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core import platform
from apps.core.api_permissions import permission_required

from . import services
from .models import ContactView, FleetListing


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
        # дата клиента может отставать от пояса сервера на сутки: прошлым считаем только вчера и раньше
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
        if p.get("city"):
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
        rows = list(qs.order_by("-created_at")[:200])
        opened = set(
            ContactView.objects.filter(
                viewer=request.user, listing__in=rows, created_at__gte=timezone.now()
                - timedelta(days=1)
            ).values_list("listing_id", flat=True)
        )
        data = PublicListingSerializer(rows, many=True, context={"opened": opened}).data
        return Response({"results": data})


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
        return Response(self._state())
