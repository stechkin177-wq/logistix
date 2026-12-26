from collections.abc import Mapping

from django.db import transaction
from django.db.models import Prefetch
from rest_framework import serializers

from apps.core.audit.services import client_ip
from apps.core.handbooks.models import HandbookValue
from apps.core.handbooks.services import status_colors
from apps.core.labels import serialize_labels
from apps.core.models import LegalEntity

from .. import removal
from ..consignments.models import Consignment, ConsignmentPoint
from ..consignments.serializers import NestedConsignmentSerializer
from ..consignments.services import first_load, last_unload
from ..fields import ActiveHandbookField, CompanyUserField, CurrentTolerantField
from ..finance_lines.services import (
    attach_totals,
    forget_totals,
    order_cost_split,
    sync_base_line,
)
from ..models import Client, Contact, Contract, Order, OrderStatusHistory, TripConsignment
from .services import carried_with_carrier, change_status, create_order, ensure_client_active

FORBIDDEN_FIELDS = {
    "number": "Номер выдаётся автоматически",
    "status": "Статус меняется действием POST /api/orders/{id}/status/",
    "completed_at": "Дата завершения ставится при переводе в статус «Завершён»",
}


def consignments_prefetch(details: bool = True) -> Prefetch:
    """Грузы заказа (без удалённых) по id, сразу с точками и справочниками: без N+1."""
    points = Prefetch(
        "points", queryset=ConsignmentPoint.objects.select_related("country", "method")
    )
    links = Prefetch(
        "trip_links",
        queryset=TripConsignment.objects.select_related(
            "trip", "trip__carrier", "trip__vehicle", "from_stop", "to_stop"
        ).order_by("leg_seq", "id"),
    )
    return Prefetch(
        "consignments",
        queryset=Consignment.objects.select_related("status", "packaging")
        .prefetch_related(points, links, *(("boxes", "attributes") if details else ()))
        .order_by("id"),
    )


def order_route(order) -> str:
    """«Город первой погрузки → Город последней выгрузки» первого (по id) груза, у которого
    есть обе остановки (промежуточные в строке не показываются).

    Грузы и точки должны быть предзагружены (prefetch_related), иначе по запросу на заказ."""
    for consignment in order.consignments.all():
        stops = sorted(consignment.points.all(), key=lambda p: (p.seq, p.pk))
        load, unload = first_load(stops), last_unload(stops)
        if load is not None and unload is not None:
            return f"{load.city} → {unload.city}"
    return ""


class ClientField(CurrentTolerantField):
    def get_queryset(self):
        return Client.objects.all()  # клиенты компании без удалённых


class ContractField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return Contract.objects.all()  # договоры компании без удалённых


class ContactField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return Contact.objects.filter(client__isnull=False)


class LegalEntityField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return LegalEntity.objects.all()


class HistorySerializer(serializers.ModelSerializer):
    from_status_name = serializers.SerializerMethodField()
    to_status_name = serializers.CharField(source="to_status.name", read_only=True)

    class Meta:
        model = OrderStatusHistory
        fields = [
            "id",
            "from_status",
            "from_status_name",
            "to_status",
            "to_status_name",
            "user",
            "note",
            "created_at",
        ]

    def get_from_status_name(self, obj):
        return obj.from_status.name if obj.from_status_id else None


class OrderSerializer(serializers.ModelSerializer):
    client = ClientField()
    contact = ContactField(allow_null=True, required=False)
    contract = ContractField(allow_null=True, required=False)
    manager = CompanyUserField(required=False)
    forwarder = CompanyUserField(allow_null=True, required=False)
    extra_managers = CompanyUserField(many=True, required=False)
    legal_entity = LegalEntityField(required=False)
    currency = ActiveHandbookField("currency", required=False)
    transport_condition = ActiveHandbookField(
        "transport_condition", allow_null=True, required=False
    )
    payment_delay_condition = ActiveHandbookField(
        "payment_delay_condition", allow_null=True, required=False
    )
    consignments = NestedConsignmentSerializer(many=True, required=False)
    client_name = serializers.CharField(source="client.name", read_only=True)
    status_name = serializers.CharField(source="status.name", read_only=True)
    manager_name = serializers.SerializerMethodField()
    route = serializers.SerializerMethodField()
    has_carrier = serializers.SerializerMethodField()
    carrier_names = serializers.SerializerMethodField()
    own_vehicles = serializers.SerializerMethodField()
    status_bg_color = serializers.SerializerMethodField()
    status_text_color = serializers.SerializerMethodField()
    revenue = serializers.DecimalField(
        max_digits=18, decimal_places=2, read_only=True, allow_null=True
    )
    cost = serializers.DecimalField(
        max_digits=18, decimal_places=2, read_only=True, allow_null=True
    )
    profit = serializers.DecimalField(
        max_digits=18, decimal_places=2, read_only=True, allow_null=True
    )
    margin_pct = serializers.DecimalField(
        max_digits=20, decimal_places=2, read_only=True, allow_null=True
    )
    history = serializers.SerializerMethodField()
    labels = serializers.SerializerMethodField()
    # почему прибыль ещё не окончательная: open - рейс идёт, report - отчёт водителя не принят
    preliminary = serializers.SerializerMethodField()
    trips_cost = serializers.SerializerMethodField()
    extra_cost = serializers.SerializerMethodField()
    trips_cost_partial = serializers.SerializerMethodField()

    def _cost_split(self, obj):
        """Цены рейсов и доп. расходы для сводки: карточка заказа, право на финансы."""
        if not (self.context.get("with_finance") and self.context.get("with_history")):
            return None
        cache = self.context.setdefault("_cost_split", {})
        if obj.pk not in cache:
            cache[obj.pk] = order_cost_split(obj)
        return cache[obj.pk]

    def get_preliminary(self, obj):
        return getattr(obj, "preliminary", None) if self.context.get("with_finance") else None

    def get_trips_cost(self, obj):
        data = self._cost_split(obj)
        return None if data is None else str(data["trips_cost"])

    def get_extra_cost(self, obj):
        data = self._cost_split(obj)
        return None if data is None else str(data["extra_cost"])

    def get_trips_cost_partial(self, obj):
        data = self._cost_split(obj)
        return None if data is None else data["trips_partial"]

    def get_labels(self, obj):
        return serialize_labels(self, obj, "forwarding.order")

    class Meta:
        model = Order
        fields = [
            "id",
            "number",
            "client",
            "client_name",
            "client_ref",
            "order_date",
            "contract_number",
            "contract",
            "labels",
            "contact",
            "manager",
            "manager_name",
            "forwarder",
            "extra_managers",
            "legal_entity",
            "client_rate",
            "currency",
            "transport_condition",
            "delivery_days",
            "payment_delay_days",
            "payment_delay_condition",
            "comment",
            "status",
            "status_name",
            "completed_at",
            "route",
            "has_carrier",
            "carrier_names",
            "own_vehicles",
            "status_bg_color",
            "status_text_color",
            "revenue",
            "cost",
            "profit",
            "margin_pct",
            "preliminary",
            "trips_cost",
            "extra_cost",
            "trips_cost_partial",
            "consignments",
            "history",
            "created_by",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "number",
            "status",
            "completed_at",
            "created_by",
            "created_at",
            "updated_at",
        ]
        extra_kwargs = {"client_rate": {"min_value": 0}}

    def get_manager_name(self, obj):
        return obj.manager.full_name or str(obj.manager)

    def get_route(self, obj):
        return order_route(obj)

    def get_has_carrier(self, obj):
        """Аннотация списка/деталей; у только что созданного заказа - запрос."""
        value = getattr(obj, "has_carrier", None)
        if value is None:
            value = carried_with_carrier(obj.pk).exists()
        return value

    def get_carrier_names(self, obj):
        """Перевозчики рейсов заказа (без удалённых рейсов и рейсов без перевозчика)."""
        names: list[str] = []
        for consignment in obj.consignments.all():
            for link in consignment.trip_links.all():
                trip = link.trip
                if link.status == link.CANCELLED:
                    continue
                if trip.deleted_at is None and trip.carrier_id is not None:
                    name = trip.carrier.name
                    if name not in names:
                        names.append(name)
        return names

    def get_own_vehicles(self, obj):
        """Госномера своих машин (рейсы без перевозчика со своей техникой из автопарка)."""
        plates: list[str] = []
        for consignment in obj.consignments.all():
            for link in consignment.trip_links.all():
                trip = link.trip
                if link.status == link.CANCELLED:
                    continue
                if trip.deleted_at is None and trip.carrier_id is None and trip.vehicle_id:
                    if trip.vehicle.plate not in plates:
                        plates.append(trip.vehicle.plate)
        return plates

    def get_status_bg_color(self, obj):
        return status_colors("order_status", obj.status)["status_bg_color"]

    def get_status_text_color(self, obj):
        return status_colors("order_status", obj.status)["status_text_color"]

    def get_history(self, obj):
        return HistorySerializer(obj.history.all(), many=True).data

    def to_representation(self, instance):
        data_with_finance = self.context.get("with_finance", False)
        if data_with_finance:
            attach_totals(instance)  # аннотация списка/деталей; у только что созданного - запрос
        data = super().to_representation(instance)
        if not data_with_finance:  # ключи остаются, значения скрыты (как в сводке дашборда)
            for key in ("revenue", "cost", "profit", "margin_pct"):
                data[key] = None
        return data

    def get_fields(self):
        fields = super().get_fields()
        if not self.context.get("with_history"):  # история - только в карточке заказа
            fields.pop("history")
        return fields

    def to_internal_value(self, data):
        if isinstance(data, Mapping):
            errors = {name: [text] for name, text in FORBIDDEN_FIELDS.items() if name in data}
            if self.instance is not None and "consignments" in data:
                errors["consignments"] = [
                    "Грузы меняются через /api/consignments/, а не через заказ"
                ]
            if errors:
                raise serializers.ValidationError(errors)
        return super().to_internal_value(data)

    def validate(self, attrs):
        new_client = attrs.get("client")
        changed = self.instance is None or (
            new_client is not None and self.instance.client_id != new_client.pk
        )
        if new_client is not None and changed:
            # новый заказ или перенос на другого клиента: неактивный не подходит; правка прочих
            # полей уже созданного заказа неактивного клиента не блокируется
            ensure_client_active(new_client)
        if self.instance is not None and changed:
            if invoices := removal.active_invoices(order=self.instance):
                raise serializers.ValidationError(
                    {
                        "client": f"По заказу есть счета прежнему клиенту: {', '.join(invoices)}. "
                        "Сначала отмените их, потом меняйте клиента"
                    }
                )
        client = attrs.get("client") or (self.instance.client if self.instance else None)
        self._check_money(attrs)
        self._apply_contract(attrs, client)
        contact = (
            attrs["contact"] if "contact" in attrs else getattr(self.instance, "contact", None)
        )
        if contact is not None and client is not None and contact.client_id != client.pk:
            raise serializers.ValidationError({"contact": "Контакт принадлежит другому клиенту"})
        return attrs

    def _check_money(self, attrs):
        """Смена валюты не должна переименовать уже записанные суммы, а ставка - изменить
        закрытый месяц."""
        order = self.instance
        if order is None:
            return
        currency = attrs.get("currency")
        if currency is not None and currency.pk != order.currency_id:
            invoices = removal.active_invoices(order=order)
            if invoices or order.lines.filter(is_base=False, deleted_at__isnull=True).exists():
                why = f"счета {', '.join(invoices)}" if invoices else "услуги и расходы"
                raise serializers.ValidationError(
                    {
                        "currency": f"В заказе уже есть {why} в прежней валюте. "
                        "Сначала уберите их, потом меняйте валюту"
                    }
                )
        rate = attrs.get("client_rate")
        line = order.lines.filter(is_base=True, deleted_at__isnull=True).first()
        changed = (rate is not None and rate != order.client_rate) or (
            currency is not None and currency.pk != order.currency_id
        )
        if changed and line is not None:
            from apps.finance import periods

            request = self.context["request"]
            periods.assert_finance_writable(order.company_id)
            periods.check_system_date(
                order.company_id,
                line.date,
                periods.request_perms(request),
                periods.request_adjust_reason(request),
            )

    def _apply_contract(self, attrs, client):
        """Договор из реестра: принадлежит клиенту заказа; contract_number берётся из него.

        Перенос заказа на другого клиента снимает договор прежнего клиента. Заказы без выбранного
        договора работают как раньше: contract_number остаётся свободным текстом."""
        contract = attrs.get("contract")
        if contract is not None:
            if client is None or contract.client_id != client.pk:
                raise serializers.ValidationError(
                    {"contract": "Договор принадлежит другому клиенту"}
                )
            if "contract_number" not in attrs:
                attrs["contract_number"] = contract.number
        elif (
            "contract" not in attrs
            and self.instance is not None
            and self.instance.contract_id is not None
            and client is not None
            and self.instance.contract.client_id != client.pk
        ):
            attrs["contract"] = None

    def create(self, validated_data):
        request = self.context["request"]
        return create_order(validated_data, request.user, ip=client_ip(request))

    def update(self, instance, validated_data):
        extra = validated_data.pop("extra_managers", None)
        instance._extra_managers_diff = None
        with transaction.atomic():
            instance = super().update(instance, validated_data)
            if "client_rate" in validated_data:
                sync_base_line(instance)
                forget_totals(instance)
                from apps.finance import hooks  # только engine=new

                hooks.after_order_saved(instance, self.context["request"].user)
        if extra is not None:
            old = sorted(instance.extra_managers.values_list("pk", flat=True))
            new = sorted(u.pk for u in extra)
            if old != new:
                instance.extra_managers.set(extra)
                instance._extra_managers_diff = [old, new]
        return instance


class OrderStatusField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return HandbookValue.objects.filter(handbook__code="order_status").select_related(
            "handbook"
        )


class StatusChangeSerializer(serializers.Serializer):
    status = OrderStatusField()
    # отмена заказа с действующими счетами: сотрудник предупреждён и согласен
    confirm = serializers.BooleanField(required=False, default=False)

    def save(self, order, user, ip=None):
        removal.check_cancel(order, self.validated_data["status"], self.validated_data["confirm"])
        return change_status(order, self.validated_data["status"], user, ip=ip)
