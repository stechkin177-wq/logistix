import re
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Count, ProtectedError, Q
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException
from rest_framework.response import Response

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import SectionPermissionMixin, permission_required
from apps.core.audit.mixins import AuditedMixin
from apps.core.handbooks.models import HandbookValue
from apps.core.labels import serialize_labels
from apps.core.pagination import StandardPagination

from . import removal, requisites
from .fields import ActiveHandbookField, CompanyUserField
from .filters import filter_parties
from .models import Carrier, Client, Contact, ContactChannel, Order
from .orders.filters import flag_param
from .requisites_api import BankAccountSerializer

BIN_RE = re.compile(r"[0-9]{10,12}")  # только ASCII: \d принимает и арабо-индийские цифры
DUPLICATE_BIN_MESSAGE = "Контрагент с таким БИН/ИИН уже есть"
CONTACT_FIELDS = (
    "name", "position", "phone", "email", "document_name", "comment", "is_primary", "is_signer",
)  # fmt: skip


class ContactInUse(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "Контакт используется в заказах и не может быть удалён"
    default_code = "contact_in_use"


class ChannelSerializer(serializers.ModelSerializer):
    class Meta:
        model = ContactChannel
        fields = ["id", "kind", "value"]
        extra_kwargs = {"id": {"read_only": True}}

    def validate_value(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Укажите значение способа связи")
        return value

    def validate(self, attrs):
        if attrs.get("kind") == ContactChannel.EMAIL:
            serializers.EmailField().run_validation(attrs.get("value", ""))
        return attrs


class ContactSerializer(serializers.ModelSerializer):
    # id нужен только для сопоставления при замене списка; чужие/несуществующие id - 400
    id = serializers.IntegerField(required=False)

    class Meta:
        model = Contact
        fields = [
            "id", "name", "position", "phone", "email", "document_name", "comment", "is_primary",
            "is_signer",
        ]  # fmt: skip
        extra_kwargs = {"phone": {"required": False}, "email": {"required": False}}


class HandbookTypeField(serializers.PrimaryKeyRelatedField):
    """Значение справочника компании; код справочника задаёт type_handbook."""

    def __init__(self, handbook_code, **kwargs):
        self.handbook_code = handbook_code
        super().__init__(**kwargs)

    def get_queryset(self):  # менеджер компании вычисляется на запросе
        return HandbookValue.objects.filter(handbook__code=self.handbook_code)


PARTY_COMMON_FIELDS = [
    "full_name", "working_name", "activity", "activity_name", "notify_language", "managers",
    "managers_info", "inn", "rnn", "vat_number", "vat_payer_code", "okpo", "kpp", "ogrn",
    "main_code", "payment_delay_days", "payment_delay_condition", "payment_delay_condition_name",
    "payment_terms", "invoice_email", "work_allowed", "contacts_count",
]  # fmt: skip
CODE_FIELDS = ("inn", "rnn", "vat_number", "vat_payer_code", "okpo", "kpp", "ogrn")


class PartySerializer(serializers.ModelSerializer):
    """Общее для клиента и перевозчика. Подклассы задают Meta.model/fields, type и parent_field."""

    parent_field: str
    # к ним у подклассов добавляются свои (география и допуски перевозчика)
    m2m_fields: tuple = ("managers",)
    type_name = serializers.SerializerMethodField()
    activity = ActiveHandbookField("activity_kind", required=False, allow_null=True)
    activity_name = serializers.SerializerMethodField()
    payment_delay_condition = ActiveHandbookField(
        "payment_delay_condition", required=False, allow_null=True
    )
    payment_delay_condition_name = serializers.SerializerMethodField()
    managers = CompanyUserField(many=True, required=False)
    managers_info = serializers.SerializerMethodField()
    contacts_count = serializers.SerializerMethodField()
    notify_language = serializers.ChoiceField(choices=Client.LANGUAGES, required=False)
    main_code = serializers.ChoiceField(choices=Client.MAIN_CODES, required=False)
    contacts = ContactSerializer(many=True, required=False)
    # единый источник банковских реквизитов; bank/iban ниже - зеркало счёта по умолчанию
    accounts = BankAccountSerializer(many=True, read_only=True)
    labels = serializers.SerializerMethodField()

    def get_labels(self, obj):
        return serialize_labels(self, obj, obj._meta.label_lower)

    def get_type_name(self, obj):
        return obj.type.name if obj.type_id else None

    def get_activity_name(self, obj):
        return obj.activity.name if obj.activity_id else None

    def get_payment_delay_condition_name(self, obj):
        return obj.payment_delay_condition.name if obj.payment_delay_condition_id else None

    def get_managers_info(self, obj):
        return [
            {"id": u.pk, "name": getattr(u, "full_name", "") or u.email} for u in obj.managers.all()
        ]

    def get_contacts_count(self, obj):
        return len(obj.contacts.all())

    def validate(self, attrs):
        for field in CODE_FIELDS:
            if field in attrs:
                attrs[field] = attrs[field].strip()
        return attrs

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Название не может быть пустым")
        return value

    def validate_bin_iin(self, value):
        value = value.strip()
        if not value:
            return ""
        if not BIN_RE.fullmatch(value):
            raise serializers.ValidationError("БИН/ИИН должен состоять из 10-12 цифр")
        dup = self.Meta.model.objects.filter(bin_iin=value)
        if self.instance is not None:
            dup = dup.exclude(pk=self.instance.pk)
        if dup.exists():
            raise serializers.ValidationError(DUPLICATE_BIN_MESSAGE)
        return value

    def validate_type(self, value):
        unchanged = self.instance is not None and value is not None
        unchanged = unchanged and self.instance.type_id == value.pk
        if value is not None and not value.is_active and not unchanged:
            raise serializers.ValidationError("Значение справочника отключено")
        return value

    def validate_contacts(self, items):
        ids = [item["id"] for item in items if "id" in item]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError("Контакт указан дважды")
        if ids:
            existing = set()
            if self.instance is not None:
                existing = set(
                    Contact.objects.filter(**{self.parent_field: self.instance}).values_list(
                        "id", flat=True
                    )
                )
            if not set(ids) <= existing:
                raise serializers.ValidationError("Контакт не найден у этого контрагента")
        for item in items:
            if "id" not in item and not item.get("name", "").strip():
                raise serializers.ValidationError("Укажите имя контакта")
        return items

    def _pop_m2m(self, validated_data) -> dict:
        return {
            name: validated_data.pop(name) for name in self.m2m_fields if name in validated_data
        }

    @staticmethod
    def _set_m2m(instance, values: dict) -> dict:
        """Записывает M2M-поля; возвращает {поле: [было, стало]} по изменившимся (для аудита)."""
        changes = {}
        for name, items in values.items():
            manager = getattr(instance, name)
            old = sorted(manager.values_list("pk", flat=True))
            manager.set(items)
            new = sorted(x.pk for x in items)
            if old != new:
                changes[name] = [old, new]
        return changes

    def create(self, validated_data):
        contacts = validated_data.pop("contacts", [])
        m2m = self._pop_m2m(validated_data)
        with transaction.atomic():
            instance = self.Meta.model(**validated_data)
            instance.save()
            instance._m2m_changes = self._set_m2m(instance, m2m)
            for item in contacts:
                Contact(**{self.parent_field: instance}, **item).save()
            requisites.upsert_default_from_legacy(instance)  # прежний путь bank/iban -> счёт
        instance._contacts_changed = bool(contacts)
        return instance

    def update(self, instance, validated_data):
        contacts = validated_data.pop("contacts", None)
        m2m = self._pop_m2m(validated_data)
        with transaction.atomic():
            instance = super().update(instance, validated_data)
            instance._m2m_changes = self._set_m2m(instance, m2m)
            if "bank" in validated_data or "iban" in validated_data:
                requisites.upsert_default_from_legacy(instance)
            instance._contacts_changed = (
                self._replace_contacts(instance, contacts) if contacts is not None else False
            )
        return instance

    def _replace_contacts(self, instance, items) -> bool:
        """Список заменяет набор: по id обновляет, без id создаёт, отсутствующие удаляет."""
        current = {c.pk: c for c in Contact.objects.filter(**{self.parent_field: instance})}
        changed = False
        for item in items:
            contact = current.pop(item.get("id"), None)
            if contact is None:
                Contact(**{self.parent_field: instance}, **{k: v for k, v in item.items()}).save()
                changed = True
                continue
            before = [getattr(contact, f) for f in CONTACT_FIELDS]
            for field in CONTACT_FIELDS:
                if field in item:
                    setattr(contact, field, item[field])
            contact.normalize()
            if [getattr(contact, f) for f in CONTACT_FIELDS] != before:
                contact.save()
                changed = True
        if current:
            try:
                Contact.objects.filter(pk__in=list(current)).delete()
            except ProtectedError:  # контакт указан в заказе (в т.ч. удалённом): PATCH откатывается
                raise ContactInUse() from None
            changed = True
        return changed


class ClientSerializer(PartySerializer):
    parent_field = "client"
    type = HandbookTypeField("client_type", allow_null=True, required=False)
    orders_count = serializers.SerializerMethodField()
    addresses_count = serializers.SerializerMethodField()
    documents_count = serializers.SerializerMethodField()

    def get_documents_count(self, obj):
        count = getattr(obj, "documents_count", None)
        return obj.contracts.count() if count is None else count

    def get_addresses_count(self, obj):
        count = getattr(obj, "addresses_count", None)
        return obj.addresses.count() if count is None else count

    def get_orders_count(self, obj):
        """Не удалённые заказы клиента: аннотация списка/деталей, иначе (после создания) запрос."""
        count = getattr(obj, "orders_count", None)
        return Order.objects.filter(client=obj).count() if count is None else count

    class Meta:
        model = Client
        fields = [
            "id",
            "name",
            "bin_iin",
            "type",
            "type_name",
            "status",
            "credit_limit",
            "orders_count",
            "addresses_count",
            "documents_count",
            "notes",
            "address",
            "bank",
            "iban",
            "accounts",
            "labels",
            "contacts",
            "created_at",
            *PARTY_COMMON_FIELDS,
        ]
        read_only_fields = ["id", "created_at"]
        extra_kwargs = {"credit_limit": {"min_value": 0}}


class CarrierSerializer(PartySerializer):
    parent_field = "carrier"
    m2m_fields = ("managers", "geography", "permits")
    type = HandbookTypeField("carrier_type", allow_null=True, required=False)
    geography = ActiveHandbookField("work_region", many=True, required=False)
    permits = ActiveHandbookField("carrier_permit", many=True, required=False)
    geography_names = serializers.SerializerMethodField()
    permits_names = serializers.SerializerMethodField()
    vehicles_count = serializers.SerializerMethodField()
    trips_count = serializers.SerializerMethodField()
    addresses_count = serializers.SerializerMethodField()
    documents_count = serializers.SerializerMethodField()

    def get_trips_count(self, obj):
        count = getattr(obj, "trips_count", None)
        return obj.trips.filter(deleted_at__isnull=True).count() if count is None else count

    def get_documents_count(self, obj):
        count = getattr(obj, "documents_count", None)
        return obj.contracts.count() if count is None else count

    def get_geography_names(self, obj):
        return [v.name for v in obj.geography.all()]

    def get_permits_names(self, obj):
        return [v.name for v in obj.permits.all()]

    def get_vehicles_count(self, obj):
        count = getattr(obj, "vehicles_count", None)
        return obj.vehicles.count() if count is None else count

    def get_addresses_count(self, obj):
        count = getattr(obj, "addresses_count", None)
        return obj.addresses.count() if count is None else count

    class Meta:
        model = Carrier
        fields = [
            "id",
            "name",
            "bin_iin",
            "type",
            "type_name",
            "status",
            "rating",
            "credit_limit",
            "geography",
            "geography_names",
            "permits",
            "permits_names",
            "vehicles_count",
            "trips_count",
            "addresses_count",
            "documents_count",
            "notes",
            "address",
            "bank",
            "iban",
            "accounts",
            "labels",
            "contacts",
            "created_at",
            *PARTY_COMMON_FIELDS,
        ]
        read_only_fields = ["id", "created_at"]
        extra_kwargs = {
            "rating": {"min_value": 0, "max_value": 5},
            "credit_limit": {"min_value": 0},
        }


class PartyViewSet(AuditedMixin, SectionPermissionMixin, viewsets.ModelViewSet):
    model: type
    ordering_fields: tuple
    pagination_class = StandardPagination

    required_module = "logistics"  # общий слой; справочник перевозчиков - модуль forwarding

    def get_queryset(self):
        qs = self.model.objects.select_related("type", "activity", "payment_delay_condition")
        qs = qs.prefetch_related("contacts", "accounts", "managers")
        if self.action == "list":
            qs = filter_parties(qs, self.request.query_params, self.ordering_fields)
            if flag_param(self.request.query_params, "has_debt"):
                qs = qs.filter(pk__in=list(self._debts()))
        return qs

    def get_permissions(self):
        if self.action == "summary":
            return [
                ModuleRequired(self.required_module)(),
                permission_required(f"{self.permission_section}.view")(),
            ]
        return [ModuleRequired(self.required_module)(), *super().get_permissions()]

    def _debts(self) -> dict[int, Decimal]:
        """{id стороны: долг в тенге > 0}: клиент должен нам / мы должны перевозчику.
        Только при модуле финансов и праве finance.view, иначе пусто."""
        from apps.billing.permissions import company_enabled_modules

        role = self.request.membership.role
        if "finance" not in company_enabled_modules(self.request) or not (
            role and "finance.view" in role.permissions
        ):
            return {}
        from django.utils import timezone

        from apps.finance import debts

        rows = (debts.client_debts if self.model is Client else debts.carrier_debts)(
            timezone.localdate()
        )
        return {r["id"]: r["balance_kzt"] for r in rows if r["balance_kzt"] > 0}

    @action(detail=False, methods=["get"], url_path="summary")
    def summary(self, request):
        """Числа для вкладок списка (всего, активные, неактивные, с долгом) с теми же фильтрами,
        кроме статуса и «с долгом», и долги по сторонам ({id: сумма в тенге})."""
        params = request.query_params.copy()
        for key in ("status", "has_debt", "page", "page_size", "ordering"):
            params.pop(key, None)
        qs = filter_parties(self.model.objects.all(), params, self.ordering_fields).order_by()
        by_status = dict(
            qs.values_list("status").annotate(n=Count("id")).values_list("status", "n")
        )
        owed = self._debts()
        ids = set(qs.values_list("pk", flat=True))
        totals, totals_currency = self._totals(ids)
        return Response(
            {
                "total": sum(by_status.values()),
                "active": by_status.get("active", 0),
                "inactive": by_status.get("inactive", 0),
                "with_debt": len(ids & set(owed)),
                "debts": {str(k): str(v) for k, v in owed.items() if k in ids},
                # сумма заказов клиента / рейсов перевозчика в базовой валюте (курс на дату заказа)
                "totals": {str(k): str(v["amount"]) for k, v in totals.items()},
                "totals_partial": sorted(k for k, v in totals.items() if v["partial"]),
                "totals_currency": totals_currency,
            }
        )

    def _totals(self, ids) -> tuple[dict, str]:
        """Суммы сторон в базовой валюте; без права видеть заказы/рейсы - пусто."""
        need = "orders.view" if self.model is Client else "trips.view"
        role = self.request.membership.role
        if not ids or not (role and need in role.permissions):
            return {}, ""
        from apps.finance import party_totals

        if self.model is Client:
            return party_totals.client_order_totals(ids)
        return party_totals.carrier_trip_totals(ids)

    def audit_extra_changes(self, instance):
        # состав контактов (телефоны, почты) в аудит не пишем - только факт изменения
        changes = getattr(instance, "_m2m_changes", None) or {}
        if getattr(instance, "_contacts_changed", False):
            changes = {**changes, "contacts": "changed"}
        return changes

    def _guarded(self, method, request, *args, **kwargs):
        """Гонка по уникальному БИН/ИИН: ответ БД превращается в 400, а не 500."""
        try:
            with transaction.atomic():
                return method(request, *args, **kwargs)
        except IntegrityError as exc:
            constraint = getattr(getattr(exc.__cause__, "diag", None), "constraint_name", "") or ""
            if not constraint.endswith("_bin_uniq"):
                raise
            raise serializers.ValidationError({"bin_iin": [DUPLICATE_BIN_MESSAGE]}) from None

    def create(self, request, *args, **kwargs):
        return self._guarded(super().create, request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        return self._guarded(super().update, request, *args, **kwargs)


class ClientViewSet(PartyViewSet):
    permission_section = "clients"
    removal_check = staticmethod(removal.check_client)
    serializer_class = ClientSerializer
    model = Client
    ordering_fields = ("name", "created_at")

    def get_queryset(self):
        return (
            super()
            .get_queryset()
            .annotate(
                orders_count=Count(
                    "orders", filter=Q(orders__deleted_at__isnull=True), distinct=True
                ),
                addresses_count=Count("addresses", distinct=True),
                documents_count=Count(
                    "contracts", filter=Q(contracts__deleted_at__isnull=True), distinct=True
                ),
            )
        )


class CarrierViewSet(PartyViewSet):
    required_module = "forwarding"  # сторонние перевозчики - экспедиторское направление
    permission_section = "carriers"
    removal_check = staticmethod(removal.check_carrier)
    serializer_class = CarrierSerializer
    model = Carrier
    ordering_fields = ("name", "created_at", "rating")

    def get_queryset(self):
        qs = super().get_queryset().prefetch_related("geography", "permits")
        return qs.annotate(
            vehicles_count=Count("vehicles", distinct=True),
            trips_count=Count("trips", filter=Q(trips__deleted_at__isnull=True), distinct=True),
            addresses_count=Count("addresses", distinct=True),
            documents_count=Count(
                "contracts", filter=Q(contracts__deleted_at__isnull=True), distinct=True
            ),
        )
