from decimal import Decimal

from django.db.models import Count, Sum
from rest_framework import status, viewsets
from rest_framework.response import Response

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.pagination import StandardPagination
from apps.core.visibility import restrict

from .. import debts_base, periods
from .. import payments as pay
from ..engine import use_new_engine
from ..models import Payment
from .filters import filter_payments
from .serializers import jsonable, payment_data

ZERO = Decimal("0.00")


class PaymentViewSet(viewsets.GenericViewSet):
    """Журнал оплат: /api/finance/payments/ (создание - через счёт)."""

    pagination_class = StandardPagination

    def get_permissions(self):
        code = "finance.delete" if self.action == "destroy" else "finance.view"
        return [ModuleRequired("finance")(), permission_required(code)()]

    def get_queryset(self):
        qs = Payment.objects.select_related(
            "invoice", "invoice__currency", "invoice__client", "invoice__carrier", "invoice__order"
        ).order_by("-date", "-id")
        qs = restrict(qs, self.request.membership)
        if self.action == "list":
            qs = filter_payments(qs, self.request.query_params)
        return qs

    def base(self, request):
        """Базовая валюта компании при engine=new, иначе None (формат ответа не меняется)."""
        cid = request.membership.company_id
        return debts_base.base_info(cid) if use_new_engine(cid) else None

    def list(self, request):
        base = self.base(request)
        qs = self.get_queryset()
        page = self.paginate_queryset(qs)
        paid = {
            row["invoice_id"]: row["s"]
            for row in Payment.objects.filter(invoice_id__in={p.invoice_id for p in page})
            .values("invoice_id")
            .annotate(s=Sum("amount"))
        }
        response = self.get_paginated_response(
            [payment_data(p, base, paid.get(p.invoice_id, ZERO)) for p in page]
        )
        # итог за период по всем оплатам фильтра: по валютам счетов и направлению
        by_currency: dict[str, dict] = {}
        for row in (
            qs.order_by()
            .values("invoice__currency__code", "invoice__direction")
            .annotate(s=Sum("amount"), n=Count("id"))
        ):
            cur = by_currency.setdefault(row["invoice__currency__code"] or "", {"out": ZERO, "in": ZERO})
            cur[row["invoice__direction"]] = row["s"]
        response.data["totals"] = jsonable(
            {
                "count": qs.count(),
                "by_currency": [{"currency": c, **v} for c, v in sorted(by_currency.items())],
            }
        )
        if base is not None:
            # реализованная курсовая разница по ВСЕМ оплатам фильтра, отдельным полем (не в доходах)
            summary = debts_base.realized_summary(debts_base.realized_rows(qs, base["id"]))
            response.data["summary"] = jsonable({"base_currency": base["code"], **summary})
        return response

    def retrieve(self, request, pk=None):
        return Response(payment_data(self.get_object(), self.base(request)))

    def destroy(self, request, pk=None):
        pay.delete_payment(
            self.get_object(),
            user=request.user,
            perms=periods.request_perms(request),
            adjust_reason=periods.request_adjust_reason(request),
        )
        return Response(status=status.HTTP_204_NO_CONTENT)
