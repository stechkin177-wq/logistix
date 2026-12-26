from django.db.models import Count, Exists, OuterRef, Prefetch, Q
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import SectionPermissionMixin, permission_required
from apps.core.audit.mixins import AuditedMixin
from apps.core.audit.services import client_ip
from apps.core.pagination import StandardPagination
from apps.core.search import search
from apps.core.visibility import restrict_orders

from ..exports import export_consignments
from ..finance_lines.models import zone_from_name
from ..models import Consignment, ConsignmentPoint, TripConsignment
from ..orders.export import AnyAcceptNegotiation
from ..orders.filters import flag_param, int_param
from ..orders.services import ensure_consignment_not_in_trip
from ..tracking.api import ConsignmentTrackingMixin, consignment_permissions
from . import services
from .serializers import BoxesInputSerializer, BoxSerializer, ConsignmentSerializer


class ConsignmentViewSet(
    ConsignmentTrackingMixin, AuditedMixin, SectionPermissionMixin, viewsets.ModelViewSet
):
    permission_section = "consignments"
    serializer_class = ConsignmentSerializer
    pagination_class = StandardPagination

    def get_permissions(self):
        if self.action == "export":
            return [ModuleRequired("logistics")(), permission_required("consignments.view")()]
        if self.action == "boxes":  # чтение - consignments.view, замена строк - consignments.update
            code = "view" if self.request.method == "GET" else "update"
            return [ModuleRequired("logistics")(), permission_required(f"consignments.{code}")()]
        if self.action in ("events", "transfers"):
            return [
                ModuleRequired("logistics")(),
                *consignment_permissions(self.request, self.action),
            ]
        return [ModuleRequired("logistics")(), *super().get_permissions()]

    def get_serializer_context(self):
        context = super().get_serializer_context()
        # места и атрибуты грузов - в карточке, не в списке (в списке они не предзагружены)
        context["cargo_details"] = self.action not in ("list", "export")
        return context

    def get_queryset(self):
        qs = (
            Consignment.objects.filter(order__deleted_at__isnull=True)  # груз скрыт с заказом
            .select_related("order", "order__client", "status", "packaging")
            .annotate(
                # рейсы, а не участки: груз может ехать несколькими участками одного рейса
                trips_count=Count(
                    "trip_links__trip",
                    filter=Q(trip_links__trip__deleted_at__isnull=True),
                    distinct=True,
                )
            )
            .prefetch_related(
                Prefetch(
                    "points",
                    queryset=ConsignmentPoint.objects.select_related("country", "method"),
                ),
                Prefetch(
                    "trip_links",
                    queryset=TripConsignment.objects.select_related(
                        "trip", "from_stop", "to_stop"
                    ).order_by("leg_seq", "id"),
                ),
                *(() if self.action in ("list", "export") else ("boxes", "attributes")),
            )
        )
        qs = restrict_orders(qs, self.request.membership, "order__")  # видимость заказов по отделам
        if self.action in ("list", "export"):
            params = self.request.query_params
            if (order := int_param(params, "order")) is not None:
                qs = qs.filter(order_id=order)
            if (client := int_param(params, "client")) is not None:
                qs = qs.filter(order__client_id=client)
            if flag_param(params, "without_trip"):  # очередь распределения по рейсам
                in_trip = TripConsignment.objects.filter(
                    consignment=OuterRef("pk"), trip__deleted_at__isnull=True
                ).exclude(trip__status__code="CANCELLED")
                qs = qs.filter(~Exists(in_trip))
            if flag_param(params, "not_delivered"):  # подбор груза в рейс: довезённые не предлагаем
                qs = qs.exclude(location_status="delivered").filter(order__status__is_final=False)
            if flag_param(params, "in_trip"):  # грузы, которые уже едут в рейсах
                in_trip = TripConsignment.objects.filter(
                    consignment=OuterRef("pk"), trip__deleted_at__isnull=True
                ).exclude(trip__status__code="CANCELLED")
                qs = qs.filter(Exists(in_trip))
            if flag_param(params, "only_consolidated"):  # грузы в рейсе нескольких заказов
                in_consolidated = TripConsignment.objects.filter(
                    consignment=OuterRef("pk"),
                    trip__deleted_at__isnull=True,
                    trip__is_consolidated=True,
                ).exclude(trip__status__code="CANCELLED")
                qs = qs.filter(Exists(in_consolidated))
            if (location := (params.get("location_status") or "").strip()) in dict(
                Consignment.LOCATION_STATUSES
            ):
                qs = qs.filter(location_status=location)
            if q := (params.get("q") or "").strip():
                qs = search(
                    qs,
                    q,
                    fields=("name", "waybill", "order__number", "order__client__name"),
                    extra=lambda term: Exists(
                        ConsignmentPoint.objects.filter(
                            consignment=OuterRef("pk"), city__icontains=term
                        )
                    ),
                )
            qs = qs.order_by("id")
        return qs

    def perform_destroy(self, instance):
        ensure_consignment_not_in_trip(instance)  # груз в рейсе не удаляется
        order_id = instance.order_id
        super().perform_destroy(instance)
        from ..trips.services import sync_orders_after_consignment_removed

        sync_orders_after_consignment_removed(
            order_id, self.request.user, ip=client_ip(self.request)
        )

    @action(
        detail=False,
        methods=["get"],
        url_path="export",
        content_negotiation_class=AnyAcceptNegotiation,
    )
    def export(self, request):
        """Выгрузка грузов (те же фильтры, что у списка) в .xlsx."""
        zone = zone_from_name(request.membership.company.timezone)
        return export_consignments(self.get_queryset(), zone)

    @action(detail=True, methods=["get", "put"], url_path="boxes")
    def boxes(self, request, pk=None):
        """Параметры груза: GET - строки с итогом, PUT {"boxes": [...]} - заменить список строк."""
        consignment = self.get_object()
        if request.method == "PUT":
            payload = BoxesInputSerializer(data=request.data)
            payload.is_valid(raise_exception=True)
            services.replace_boxes(
                consignment,
                payload.validated_data["boxes"],
                request.user,
                ip=client_ip(request),
            )
        rows = list(consignment.boxes.select_related("package_type"))
        return Response(
            {
                "boxes": BoxSerializer(rows, many=True).data,
                "summary": services.boxes_summary(rows),
            }
        )

    def audit_extra_changes(self, instance):
        if not getattr(instance, "_points_changed", False):
            return {}
        extra = {"points": "changed"}
        if getattr(instance, "_stops_changed", False):
            extra["stops"] = "changed"
        return extra
