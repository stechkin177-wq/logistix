from django.db import transaction
from django.db.models import Count, Exists, Prefetch
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import SectionPermissionMixin, permission_required
from apps.core.audit.mixins import AuditedMixin
from apps.core.audit.services import client_ip
from apps.core.edits import check_unchanged, lock_row
from apps.core.pagination import StandardPagination
from apps.core.visibility import restrict_orders

from .. import removal
from ..finance_lines.models import zone_from_name
from ..finance_lines.services import add_full, annotate_order_totals, attach_totals
from ..models import Order, OrderStatusHistory
from .board import build_board, limit_param
from .export import AnyAcceptNegotiation, export_orders
from .filters import filter_orders
from .serializers import OrderSerializer, StatusChangeSerializer, consignments_prefetch
from .services import carried_with_carrier, ensure_order_not_in_trips


class OrderViewSet(AuditedMixin, SectionPermissionMixin, viewsets.ModelViewSet):
    permission_section = "orders"
    serializer_class = OrderSerializer
    pagination_class = StandardPagination

    def get_permissions(self):
        if self.action == "change_status":
            return [ModuleRequired("logistics")(), permission_required("orders.update")()]
        if self.action in (
            "board",
            "export",
            "status_counts",
            "progress",
            "money",
        ):  # читают то же, что и список
            return [ModuleRequired("logistics")(), permission_required("orders.view")()]
        return [ModuleRequired("logistics")(), *super().get_permissions()]

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["with_history"] = self.action != "list"
        context["cargo_details"] = self.action != "list"  # места и атрибуты грузов - не в списке
        context["with_finance"] = self.with_finance()
        return context

    def with_finance(self) -> bool:
        """Выручка, расходы и прибыль видны только с finance.view (иначе поля равны null)."""
        return "finance.view" in self.request.membership.role.permissions

    def get_queryset(self):
        qs = (
            Order.objects.select_related("client", "status", "manager", "company")
            .prefetch_related("extra_managers", consignments_prefetch(self.action != "list"))
            .annotate(has_carrier=Exists(carried_with_carrier()))
        )
        # «Видеть по своим отделам»: чужие заказы недоступны ни в списке, ни по прямой ссылке
        qs = restrict_orders(qs, self.request.membership)
        if self.with_finance():  # без права подзапросы итогов не нужны
            qs = annotate_order_totals(qs)
        if self.action != "list":
            qs = qs.prefetch_related(
                Prefetch(
                    "history",
                    queryset=OrderStatusHistory.objects.select_related("from_status", "to_status"),
                )
            )
        else:
            qs = filter_orders(qs, self.request.query_params, self.company_zone())
        return qs

    def paginate_queryset(self, queryset):
        page = super().paginate_queryset(queryset)
        if page and self.with_finance():
            add_full(page)  # расходы рейсов и зарплата - одним набором запросов на страницу
        return page

    @action(detail=True, methods=["get"], url_path="money")
    def money(self, request, pk=None):
        """Деньги заказа по статьям и рейсам (полная прибыль): GET /api/orders/<id>/money/."""
        if not self.with_finance():
            raise PermissionDenied()
        from apps.reports.profit import order_money

        order = self.get_object()
        attach_totals(order)
        return Response(order_money(order.company, order))

    def company_zone(self):
        # компания уже загружена вместе с членством: без лишнего запроса
        return zone_from_name(self.request.membership.company.timezone)

    @action(detail=False, methods=["get"], url_path="board")
    def board(self, request):
        """Канбан: колонки по справочнику order_status с карточками; те же фильтры, что у списка."""
        params = request.query_params
        limit = limit_param(params)
        return Response(build_board(params, self.company_zone(), limit, request.membership))

    @action(detail=False, methods=["get"], url_path="progress")
    def progress(self, request):
        """Этапы и следующий шаг заказов: ?ids=1,2,3 (до 200) - {id: {steps, done, next}}."""
        from .progress import progress_for_request

        return Response(progress_for_request(request, request.query_params.get("ids", "")))

    @action(detail=False, methods=["get"], url_path="status-counts")
    def status_counts(self, request):
        """Числа для быстрых вкладок над списком: всего, по каждому статусу и без исполнителя -
        с теми же фильтрами, что у списка, кроме самого статуса и «без исполнителя»."""
        from apps.core.handbooks.models import HandbookValue
        from apps.core.labels import apply_label_filter

        from .filters import apply_filters

        params = request.query_params.copy()
        for key in ("status", "unassigned", "page", "page_size", "ordering"):
            params.pop(key, None)
        qs = restrict_orders(Order.objects.all(), request.membership)
        qs = apply_label_filter(apply_filters(qs, params, self.company_zone()), params)
        counts = dict(
            qs.order_by()
            .values_list("status_id")
            .annotate(n=Count("id"))
            .values_list("status_id", "n")
        )
        unassigned = qs.filter(~Exists(carried_with_carrier()), status__is_final=False).count()
        statuses = HandbookValue.objects.filter(
            handbook__code="order_status", is_active=True
        ).order_by("order", "id")
        return Response(
            {
                "total": sum(counts.values()),
                "unassigned": unassigned,
                "by_status": [
                    {
                        "status_id": s.pk,
                        "name": s.name,
                        "code": s.code,
                        "is_final": s.is_final,
                        "count": counts.get(s.pk, 0),
                    }
                    for s in statuses
                ],
            }
        )

    @action(
        detail=False,
        methods=["get"],
        url_path="export",
        content_negotiation_class=AnyAcceptNegotiation,
    )
    def export(self, request):
        """Выгрузка заказов (те же фильтры, что у списка) в .xlsx."""
        with_finance = "finance.view" in request.membership.role.permissions
        return export_orders(
            request.query_params,
            self.company_zone(),
            with_finance=with_finance,
            membership=request.membership,
        )

    def perform_destroy(self, instance):
        from apps.finance import (  # engine=new: блокировка при деньгах, void плановых доходов
            hooks,
            periods,
        )

        with transaction.atomic():
            hooks.before_order_delete(instance, self.request.user)  # деньги: 409 раньше рейсов
            removal.check_order(
                instance,
                perms=periods.request_perms(self.request),
                reason=periods.request_adjust_reason(self.request),
            )
            ensure_order_not_in_trips(instance)  # грузы заказа в рейсах: сначала убрать из рейсов
            super().perform_destroy(instance)

    def get_object(self):
        # правка пишет заказ целиком: параллельная смена статуса ждёт и не затирается
        if self.action in ("update", "partial_update"):
            lock_row(Order, self.kwargs.get("pk"))
        return super().get_object()

    def perform_update(self, serializer):
        check_unchanged(self, serializer.instance)
        super().perform_update(serializer)

    def perform_create(self, serializer):
        serializer.save()  # create_order сам пишет аудит заказа и его грузов

    def audit_extra_changes(self, instance):
        diff = getattr(instance, "_extra_managers_diff", None)
        return {"extra_managers": diff} if diff else {}

    @action(detail=True, methods=["post"], url_path="status")
    def change_status(self, request, pk=None):
        """Смена статуса: тело {"status": id значения order_status}."""
        order = self.get_object()
        serializer = StatusChangeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save(order, request.user, ip=client_ip(request))
        fresh = self.get_queryset().get(pk=order.pk)
        return Response(self.get_serializer(fresh).data)
