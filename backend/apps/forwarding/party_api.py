"""Контакты и транспорт карточки клиента и перевозчика (блок C паритета).

/api/contacts/?client=|carrier=<id> - контакты стороны с дополнительными способами связи;
/api/carrier-vehicles/?carrier=<id> - транспорт перевозчика. Чтение - <раздел>.view, изменение -
<раздел>.update (по стороне объекта), как у адресов и счетов.
"""

from django.db import transaction
from django.db.models import ProtectedError
from rest_framework import serializers, status, viewsets
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.permissions import BasePermission

from apps.billing.permissions import ModuleRequired, effective_modules
from apps.core.audit.mixins import AuditedMixin

from .api import ChannelSerializer, ContactInUse
from .fields import ActiveHandbookField, CurrentTolerantField
from .models import Carrier, CarrierVehicle, Client, Contact, ContactChannel
from .owner_permissions import OwnerSectionPermission


class _ClientField(CurrentTolerantField):
    def get_queryset(self):
        return Client.objects.all()


class _CarrierField(CurrentTolerantField):
    def get_queryset(self):
        return Carrier.objects.all()


def _owner_param(params, fields) -> tuple[str, int]:
    for field in fields:
        value = params.get(field)
        if value not in (None, ""):
            if not value.isascii() or not value.isdigit():
                raise ValidationError({field: "Ожидается числовой id"})
            return field, int(value)
    raise ValidationError({"detail": "Укажите client или carrier"})


class ContactFullSerializer(serializers.ModelSerializer):
    client = _ClientField(required=False, allow_null=True)
    carrier = _CarrierField(required=False, allow_null=True)
    channels = ChannelSerializer(many=True, required=False)

    class Meta:
        model = Contact
        fields = [
            "id", "client", "carrier", "name", "position", "phone", "email", "document_name",
            "comment", "is_primary", "is_signer", "channels",
        ]  # fmt: skip
        read_only_fields = ["id"]
        validators: list = []

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Укажите ФИО контакта")
        return value

    def validate(self, attrs):
        if self.instance is None:
            if (attrs.get("client") is None) == (attrs.get("carrier") is None):
                raise serializers.ValidationError(
                    {"client": "Укажите ровно одну сторону: клиента или перевозчика"}
                )
        elif any(
            f in attrs and attrs[f] != getattr(self.instance, f) for f in ("client", "carrier")
        ):
            raise serializers.ValidationError(
                {"client": "Контакт нельзя перенести к другой стороне"}
            )
        return attrs

    @staticmethod
    def _set_channels(contact, items):
        contact.channels.all().delete()
        for item in items:
            ContactChannel.objects.create(contact=contact, **item)

    @transaction.atomic
    def create(self, validated_data):
        channels = validated_data.pop("channels", [])
        contact = Contact(**validated_data)
        contact.save()
        self._set_channels(contact, channels)
        return contact

    @transaction.atomic
    def update(self, instance, validated_data):
        channels = validated_data.pop("channels", None)
        for key, value in validated_data.items():
            if key not in ("client", "carrier"):
                setattr(instance, key, value)
        instance.save()
        if channels is not None:
            self._set_channels(instance, channels)
        return instance


class ContactViewSet(AuditedMixin, viewsets.ModelViewSet):
    """Контакты стороны: /api/contacts/?client=|carrier=<id>."""

    serializer_class = ContactFullSerializer
    permission_classes = [OwnerSectionPermission]
    owner_fields = ("client", "carrier")
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        qs = Contact.objects.prefetch_related("channels")
        if self.action != "list":
            return qs
        field, value = _owner_param(self.request.query_params, self.owner_fields)
        return qs.filter(**{f"{field}_id": value}).order_by("-is_primary", "id")

    def audit_extra_changes(self, instance):
        return {"channels": "changed"}  # способы связи (телефоны, почты) в аудит не пишем

    def perform_destroy(self, instance):
        parent = (
            {"client_id": instance.client_id}
            if instance.client_id
            else {"carrier_id": instance.carrier_id}
        )
        was_primary = instance.is_primary
        try:
            with transaction.atomic():
                super().perform_destroy(instance)
        except ProtectedError:
            raise ContactInUse() from None
        if was_primary:  # основным становится самый ранний из оставшихся
            nxt = Contact.objects.filter(**parent).order_by("id").first()
            if nxt is not None:
                Contact.objects.filter(pk=nxt.pk).update(is_primary=True)


class VehicleConflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "Транспорт используется и не может быть удалён"


class CarrierVehicleSerializer(serializers.ModelSerializer):
    carrier = _CarrierField(required=False, allow_null=True)
    vehicle_type = ActiveHandbookField("transport_type", required=False, allow_null=True)
    transport_group = ActiveHandbookField("transport_group", required=False, allow_null=True)
    vehicle_type_name = serializers.SerializerMethodField()
    transport_group_name = serializers.SerializerMethodField()

    class Meta:
        model = CarrierVehicle
        fields = [
            "id", "carrier", "plate", "vehicle_type", "vehicle_type_name", "transport_group",
            "transport_group_name", "capacity_t", "volume_m3", "driver_name", "driver_phone",
            "note", "created_at",
        ]  # fmt: skip
        read_only_fields = ["id", "created_at"]
        extra_kwargs = {
            "capacity_t": {"min_value": 0},
            "volume_m3": {"min_value": 0},
        }

    def get_vehicle_type_name(self, obj):
        return obj.vehicle_type.name if obj.vehicle_type_id else None

    def get_transport_group_name(self, obj):
        return obj.transport_group.name if obj.transport_group_id else None

    def validate_plate(self, value):
        value = " ".join(value.upper().split())
        if not value:
            raise serializers.ValidationError("Укажите госномер")
        return value

    def validate(self, attrs):
        if self.instance is None:
            if attrs.get("carrier") is None:
                raise serializers.ValidationError({"carrier": "Укажите перевозчика"})
        elif "carrier" in attrs and attrs["carrier"] != self.instance.carrier:
            raise serializers.ValidationError(
                {"carrier": "Транспорт нельзя перенести к другому перевозчику"}
            )
        carrier = attrs.get("carrier") or self.instance.carrier
        plate = attrs.get("plate", getattr(self.instance, "plate", None))
        dup = CarrierVehicle.objects.filter(carrier=carrier, plate=plate)
        if self.instance is not None:
            dup = dup.exclude(pk=self.instance.pk)
        if dup.exists():
            raise serializers.ValidationError({"plate": "Такой госномер у перевозчика уже есть"})
        return attrs


class CarrierVehiclesUnavailable(PermissionDenied):
    default_detail = "ТС перевозчиков ведутся в автопарке: отдельный список не нужен"
    default_code = "carrier_vehicles_unavailable"


class CarrierVehiclesAvailable(BasePermission):
    """ТС перевозчика доступны, когда включено экспедирование и НЕ включён автопарк: у компании с
    автопарком ТС берутся из автопарка, дублировать их у перевозчиков не нужно."""

    def has_permission(self, request, view):
        if "fleet" in effective_modules(request):
            raise CarrierVehiclesUnavailable()
        return True


class CarrierVehicleViewSet(AuditedMixin, viewsets.ModelViewSet):
    """Транспорт перевозчика: /api/carrier-vehicles/?carrier=<id>.

    Только при включённом forwarding и выключенном fleet (см. CarrierVehiclesAvailable)."""

    serializer_class = CarrierVehicleSerializer
    permission_classes = [
        ModuleRequired("forwarding"),
        CarrierVehiclesAvailable,
        OwnerSectionPermission,
    ]
    owner_fields = ("carrier",)
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        qs = CarrierVehicle.objects.select_related("vehicle_type", "transport_group")
        if self.action != "list":
            return qs
        value = self.request.query_params.get("carrier")
        if value in (None, "") or not value.isascii() or not value.isdigit():
            raise ValidationError({"carrier": "Укажите числовой id перевозчика"})
        return qs.filter(carrier_id=int(value))
