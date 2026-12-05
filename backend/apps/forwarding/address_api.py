"""Адреса клиентов и перевозчиков: /api/addresses/?client=<id>|carrier=<id>.

Чтение - право <раздел>.view стороны, создание/правка/удаление - <раздел>.update (адрес - часть
карточки стороны). Стороной адреса владеет ровно одна из двух ссылок."""

from rest_framework import serializers, viewsets
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import BasePermission

from apps.core.api_permissions import permission_required
from apps.core.audit.mixins import AuditedMixin

from .fields import ActiveHandbookField, CurrentTolerantField
from .models import Carrier, Client, PartyAddress


def _has(request, view, code: str) -> bool:
    return permission_required(code)().has_permission(request, view)


class AddressPermission(BasePermission):
    """Любой, кто видит клиентов или перевозчиков, читает; запись проверяется по стороне
    конкретного адреса (в сериализаторе и get_object)."""

    def has_permission(self, request, view):
        if request.method in ("GET", "HEAD", "OPTIONS"):
            return _has(request, view, "clients.view") or _has(request, view, "carriers.view")
        return _has(request, view, "clients.update") or _has(request, view, "carriers.update")


class ClientRefField(CurrentTolerantField):
    def get_queryset(self):  # клиенты компании без удалённых
        return Client.objects.all()


class CarrierRefField(CurrentTolerantField):
    def get_queryset(self):
        return Carrier.objects.all()


class PartyAddressSerializer(serializers.ModelSerializer):
    client = ClientRefField(required=False, allow_null=True)
    carrier = CarrierRefField(required=False, allow_null=True)
    country = ActiveHandbookField("country", required=False, allow_null=True)
    country_name = serializers.SerializerMethodField()

    class Meta:
        model = PartyAddress
        fields = [
            "id",
            "client",
            "carrier",
            "kind",
            "place",
            "country",
            "country_name",
            "city",
            "street",
            "postal_code",
            "lat",
            "lng",
            "contact",
            "note",
            "phone",
            "fax",
            "email",
            "website",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]
        extra_kwargs = {
            "lat": {"min_value": -90, "max_value": 90},
            "lng": {"min_value": -180, "max_value": 180},
        }

    def get_country_name(self, obj):
        return obj.country.name if obj.country_id else None

    def validate(self, attrs):
        client = attrs["client"] if "client" in attrs else getattr(self.instance, "client", None)
        carrier = (
            attrs["carrier"] if "carrier" in attrs else getattr(self.instance, "carrier", None)
        )
        if (client is None) == (carrier is None):
            raise ValidationError({"client": "Укажите ровно одну сторону: клиента или перевозчика"})
        if self.instance is not None and (
            (client or carrier) != (self.instance.client or self.instance.carrier)
        ):
            raise ValidationError({"client": "Адрес нельзя перенести к другой стороне"})
        if not (attrs.get("city") or attrs.get("place") or attrs.get("street")) and (
            self.instance is None
        ):
            raise ValidationError({"city": "Укажите город или место"})
        return attrs


class PartyAddressViewSet(AuditedMixin, viewsets.ModelViewSet):
    serializer_class = PartyAddressSerializer
    permission_classes = [AddressPermission]
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        qs = PartyAddress.objects.select_related("country")
        params = self.request.query_params
        for name in ("client", "carrier"):
            raw = params.get(name)
            if raw not in (None, ""):
                if not raw.isascii() or not raw.isdigit():
                    raise ValidationError({name: "Ожидается числовой id"})
                qs = qs.filter(**{f"{name}_id": int(raw)})
        return qs

    def _section(self, address: PartyAddress | None = None, data=None) -> str:
        if address is not None:
            return "clients" if address.client_id else "carriers"
        return "clients" if (data or {}).get("client") else "carriers"

    def _check(self, section: str, need: str) -> None:
        if not _has(self.request, self, f"{section}.{need}"):
            raise PermissionDenied()

    def list(self, request, *args, **kwargs):
        params = request.query_params
        if not params.get("client") and not params.get("carrier"):
            raise ValidationError({"client": "Укажите client или carrier"})
        self._check(self._section(data=params), "view")
        return super().list(request, *args, **kwargs)

    def retrieve(self, request, *args, **kwargs):
        self._check(self._section(self.get_object()), "view")
        return super().retrieve(request, *args, **kwargs)

    def perform_create(self, serializer):
        self._check(self._section(data=serializer.validated_data), "update")
        super().perform_create(serializer)

    def perform_update(self, serializer):
        self._check(self._section(serializer.instance), "update")
        super().perform_update(serializer)

    def perform_destroy(self, instance):
        self._check(self._section(instance), "update")
        super().perform_destroy(instance)
