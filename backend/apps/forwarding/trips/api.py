from contextlib import contextmanager

from django.db import OperationalError, transaction
from django.db.models import Count, Exists, OuterRef, Prefetch, Q, Subquery
from rest_framework import status as http_status
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import SectionPermissionMixin, permission_required
from apps.core.audit.mixins import AuditedMixin
from apps.core.audit.services import client_ip
from apps.core.edits import check_unchanged, lock_row
from apps.core.labels import apply_label_filter
from apps.core.pagination import StandardPagination
from apps.core.search import search
from apps.core.visibility import missing_ids, restrict
from apps.fleet.models import Vehicle

from .. import removal
from ..exports import export_trips
from ..finance_lines.models import zone_from_name
from ..models import Consignment, Trip, TripConsignment
from ..orders.export import AnyAcceptNegotiation
from ..orders.filters import flag_param, int_param
from . import odometer
from .serializers import (
    AddConsignmentsSerializer,
    ReassignSerializer,
    TripCreateSerializer,
    TripOdometerSerializer,
    TripSerializer,
    TripStatusSerializer,
    sees_price,
)
from .services import (
    REVERT_PERMISSION,
    ConcurrentChange,
    is_concurrency_failure,
    order_levels,
    refresh_tracking,
    sync_order_statuses,
    trip_order_ids,
)


@contextmanager
def concurrency_guard():
    """Взаимоблокировка/сбой сериализации (только эти pgcode) -> 409 вместо 500."""
    try:
        yield
    except OperationalError as exc:
        if not is_concurrency_failure(exc):
            raise
        raise ConcurrentChange() from None


UPDATE_ACTIONS = ("reassign", "add_consignments", "change_status", "set_odometer")


# этапы рейса для «Сейчас» на дашборде и одноимённых вкладок списка (несколько статусов сразу)
TRIP_STAGES = {"moving": ("IN_PROGRESS", "UNLOADING"), "waiting": ("PLANNED", "ASSIGNED")}


def filter_trips(qs, params):
    """status (id), stage (active - незавершённые, moving - в пути и на выгрузке, waiting - ждут погрузки; как «Сейчас»
    на дашборде), carrier (id), driver (id водителя), vehicle (id тягача),
    order (id заказа с грузом в рейсе), consignment (id груза), only_consolidated (1),
    q (номер, перевозчик, название груза)."""
    qs = apply_label_filter(qs, params)
    if (status := int_param(params, "status")) is not None:
        qs = qs.filter(status_id=status)
    if params.get("stage") == "active":  # все незавершённые: «В рейсе» на телефоне
        qs = qs.filter(status__is_final=False)
    elif (stage := TRIP_STAGES.get(params.get("stage", ""))) is not None:
        qs = qs.filter(status__code__in=stage)
    if (carrier := int_param(params, "carrier")) is not None:
        qs = qs.filter(carrier_id=carrier)
    if (driver := int_param(params, "driver")) is not None:  # рейсы водителя (страница водителя)
        qs = qs.filter(driver_id=driver)
    if (vehicle := int_param(params, "vehicle")) is not None:
        qs = qs.filter(vehicle_id=vehicle)
    if (order := int_param(params, "order")) is not None:
        carried = TripConsignment.objects.filter(
            trip=OuterRef("pk"),
            consignment__order_id=order,
            consignment__deleted_at__isnull=True,
        )
        qs = qs.filter(Exists(carried))
    if (consignment := int_param(params, "consignment")) is not None:  # рейсы одного груза
        qs = qs.filter(
            Exists(TripConsignment.objects.filter(trip=OuterRef("pk"), consignment_id=consignment))
        )
    if flag_param(params, "only_consolidated"):
        qs = qs.filter(is_consolidated=True)
    if q := (params.get("q") or "").strip():
        # по частям слов: номер рейса, перевозчик, машина, прицеп, водитель, груз, заказ
        def extra(term):
            return Exists(
                Consignment.objects.filter(trip_links__trip=OuterRef("pk")).filter(
                    Q(name__icontains=term) | Q(order__number__icontains=term)
                )
            )

        qs = search(
            qs,
            q,
            fields=("number", "carrier__name", "driver_name", "driver__full_name"),
            plates=("vehicle_plate", "vehicle__plate", "trailer__plate"),
            extra=extra,
        )
    return qs.order_by("-created_at", "-id")


class TripViewSet(AuditedMixin, SectionPermissionMixin, viewsets.ModelViewSet):
    permission_section = "trips"
    pagination_class = StandardPagination

    def get_serializer_class(self):
        return TripCreateSerializer if self.action == "create" else TripSerializer

    def get_permissions(self):
        if self.action == "free_vehicles":
            return [
                ModuleRequired("logistics")(),
                ModuleRequired("fleet")(),
                permission_required("trips.view")(),
                permission_required("fleet.view")(),
            ]
        if self.action in ("export", "status_counts"):
            return [ModuleRequired("logistics")(), permission_required("trips.view")()]
        if self.action in UPDATE_ACTIONS:
            return [ModuleRequired("logistics")(), permission_required("trips.update")()]
        return [ModuleRequired("logistics")(), *super().get_permissions()]

    def all_rows(self):
        return Trip.objects.select_related("carrier", "status", "currency").prefetch_related(
            Prefetch(
                "consignments",
                # действующие грузы: груз и его заказ не удалены; одним запросом вместе с заказом
                queryset=Consignment.objects.filter(order__deleted_at__isnull=True)
                .select_related("order")
                .prefetch_related("points")
                .order_by("id"),
            ),
            Prefetch(
                "links",
                # участки действующих грузов, по грузам и порядку маршрута
                queryset=TripConsignment.objects.filter(
                    consignment__deleted_at__isnull=True,
                    consignment__order__deleted_at__isnull=True,
                )
                .select_related("consignment", "consignment__order", "from_stop", "to_stop")
                .order_by("consignment_id", "leg_seq", "id"),
            ),
        )

    def get_queryset(self):
        qs = restrict(self.all_rows(), self.request.membership)
        if self.action in ("list", "export"):
            qs = filter_trips(qs, self.request.query_params)
        return qs

    @action(detail=False, methods=["get"], url_path="status-counts")
    def status_counts(self, request):
        """Числа для вкладок над списком рейсов: всего, по статусам и сборные - с теми же
        фильтрами, что у списка, кроме статуса и «только сборные»."""
        from apps.core.handbooks.models import HandbookValue

        params = request.query_params.copy()
        for key in ("status", "stage", "only_consolidated", "page", "page_size"):
            params.pop(key, None)
        qs = filter_trips(restrict(Trip.objects.all(), request.membership), params).order_by()
        counts = dict(
            qs.values_list("status_id").annotate(n=Count("id")).values_list("status_id", "n")
        )
        statuses = HandbookValue.objects.filter(handbook__code="trip_status", is_active=True)
        return Response(
            {
                "total": sum(counts.values()),
                "active": sum(counts.get(v.pk, 0) for v in statuses if not v.is_final),
                "consolidated": qs.filter(is_consolidated=True).count(),
                "by_status": [
                    {
                        "status_id": v.pk,
                        "name": v.name,
                        "code": v.code,
                        "count": counts.get(v.pk, 0),
                    }
                    for v in statuses.order_by("order", "id")
                ],
            }
        )

    @action(detail=False, methods=["get"], url_path="free-vehicles")
    def free_vehicles(self, request):
        """Свободные машины: своя исправная техника (без прицепов), которой нет в незавершённых
        рейсах; рядом - водитель последнего рейса машины."""
        busy = Trip.objects.filter(vehicle=OuterRef("pk"), status__is_final=False)
        last = Trip.objects.filter(vehicle=OuterRef("pk")).order_by("-created_at", "-pk")
        vehicles = (
            Vehicle.objects.filter(status=Vehicle.ACTIVE)
            .exclude(kind="trailer")
            .filter(~Exists(busy))
            .annotate(last_driver=Subquery(last.values("driver_name")[:1]))
            .order_by("plate")
        )
        return Response(
            {
                "results": [
                    {
                        "id": v.pk,
                        "plate": v.plate,
                        "name": " ".join(x for x in (v.make, v.model) if x),
                        "driver": v.last_driver or "",
                    }
                    for v in vehicles
                ]
            }
        )

    @action(
        detail=False,
        methods=["get"],
        url_path="export",
        content_negotiation_class=AnyAcceptNegotiation,
    )
    def export(self, request):
        """Выгрузка рейсов (те же фильтры, что у списка) в .xlsx."""
        zone = zone_from_name(request.membership.company.timezone)
        return export_trips(self.get_queryset(), zone, with_price=sees_price(request))

    def perform_destroy(self, instance):
        from apps.finance import hooks, periods  # engine=new: рейс с расходом не удаляется (409)
        from apps.reports import handover

        with transaction.atomic():
            hooks.before_trip_delete(instance)
            removal.check_trip(
                instance,
                perms=periods.request_perms(self.request),
                reason=periods.request_adjust_reason(self.request),
            )
            handover.trip_dropped(instance)
            consignment_ids = list(instance.links.values_list("consignment_id", flat=True))
            levels_before = order_levels(trip_order_ids(instance))
            super().perform_destroy(instance)
            # удалён рейс: оставшиеся рейсы заказа могли дать «Завершён» (назад не откатываем)
            sync_order_statuses(
                instance, self.request.user, ip=client_ip(self.request), before=levels_before
            )
            refresh_tracking(consignment_ids)  # покрытие маршрута и местонахождение грузов
            hooks.after_trip_deleted(
                instance, self.request.user, perms=self.request.membership.role.permissions
            )

    def get_object(self):
        # правка пишет рейс целиком: параллельная смена статуса ждёт и не затирается
        if self.action in ("update", "partial_update"):
            lock_row(Trip, self.kwargs.get("pk"))
        return super().get_object()

    def perform_update(self, serializer):
        check_unchanged(self, serializer.instance)
        from apps.finance import hooks  # корректировка расхода перевозчика (только engine=new)
        from apps.reports import handover

        old_price = serializer.instance.carrier_price
        old_driver = serializer.instance.driver_id
        if "driver" in serializer.validated_data:
            handover.check_driver_change(serializer.instance, serializer.validated_data["driver"])
        levels_before = order_levels(trip_order_ids(serializer.instance))
        if "currency" in serializer.validated_data:
            hooks.trip_currency_blocker(
                serializer.instance, serializer.validated_data["currency"].pk
            )
        super().perform_update(serializer)
        handover.driver_changed(serializer.instance, old_driver)
        # перевозчика назначили/сняли, сменили «свою машину»: пересчёт уровня заказов рейса
        sync_order_statuses(
            serializer.instance, self.request.user, ip=client_ip(self.request), before=levels_before
        )

        data = request_data = self.request.data
        reason = data.get("adjust_reason") if hasattr(request_data, "get") else None
        hooks.after_trip_price_changed(
            serializer.instance,
            old_price,
            self.request.user,
            perms=self.request.membership.role.permissions,
            reason=reason,
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self._check_cargo(serializer.validated_data, "consignments")
        with concurrency_guard():
            trip = serializer.save()  # create_trip сам пишет аудит
        return Response(self._output(trip), status=http_status.HTTP_201_CREATED)

    def _check_cargo(self, data, key, trip=None):
        """Груз скрытого отделами заказа в рейс не поставить; уже стоящие в рейсе остаются."""
        ids = {*data.get(key, []), *(leg["consignment"] for leg in data.get("legs", []))}
        missing = set(missing_ids(Consignment, ids, self.request.membership))
        if trip is not None:
            missing -= set(trip.links.values_list("consignment_id", flat=True))
        if missing:
            listed = ", ".join(map(str, sorted(missing)))
            raise ValidationError({"consignments": f"Грузы не найдены или удалены: {listed}"})

    def _output(self, trip):
        fresh = self.all_rows().get(pk=trip.pk)
        return TripSerializer(fresh, context=self.get_serializer_context()).data

    @action(detail=True, methods=["post"], url_path="reassign")
    def reassign(self, request, pk=None):
        """Замена грузов рейса: тело {"consignment_ids": [id, ...], "legs": [...]} (legs -
        необязательные явные участки {consignment, from_stop, to_stop, shares})."""
        trip = self.get_object()
        serializer = ReassignSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self._check_cargo(serializer.validated_data, "consignment_ids", trip)
        with concurrency_guard():
            serializer.save(trip, request.user, ip=client_ip(request))
        return Response(self._output(trip))

    @action(detail=True, methods=["post"], url_path="add-consignments")
    def add_consignments(self, request, pk=None):
        """Добавить грузы в рейс, не трогая прежние: тело {"consignment_ids": [id, ...]}."""
        trip = self.get_object()
        serializer = AddConsignmentsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self._check_cargo(serializer.validated_data, "consignment_ids", trip)
        with concurrency_guard():
            serializer.save(trip, request.user, ip=client_ip(request))
        return Response(self._output(trip))

    @action(detail=True, methods=["post"], url_path="odometer")
    def set_odometer(self, request, pk=None):
        """Официальный пробег рейса: {"phase": "start"|"end", "vehicle_km": n, "trailer_km": n}."""
        trip = self.get_object()
        serializer = TripOdometerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        odometer.record(
            trip,
            data["phase"],
            vehicle_km=data.get("vehicle_km"),
            trailer_km=data.get("trailer_km"),
        )
        return Response(self._output(trip))

    @action(detail=True, methods=["post"], url_path="status")
    def change_status(self, request, pk=None):
        """Смена статуса: тело {"status": id значения trip_status, "reason": "..."}.

        reason обязательна при выходе из «Завершён»; для этого нужно право trips.revert_completed.
        """
        trip = self.get_object()
        serializer = TripStatusSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        can_revert = REVERT_PERMISSION in request.membership.role.permissions
        with concurrency_guard():
            serializer.save(
                trip,
                request.user,
                ip=client_ip(request),
                can_revert=can_revert,
                perms=request.membership.role.permissions,
                adjust_reason=(request.data.get("adjust_reason") or None)
                if hasattr(request.data, "get")
                else None,
            )
        return Response(self._output(trip))
