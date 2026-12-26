from decimal import Decimal, InvalidOperation

from rest_framework.exceptions import ValidationError
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.pagination import StandardPagination
from apps.core.visibility import restrict
from apps.forwarding.models import Order
from apps.forwarding.orders.filters import date_param, flag_param

from .. import order_reconcile
from .serializers import jsonable


class OrderReconcileView(APIView):
    """GET /api/finance/reconcile/: заказы, где доход не сошёлся с выставленными счетами,
    а расход - с полученными. Параметры: date_from, date_to (дата заказа), tolerance
    (допустимая разница), only_diff (по умолчанию 1), expense (по умолчанию 1; 0 - расход не сверяется), page,
    page_size."""

    def get_permissions(self):
        return [ModuleRequired("finance")(), permission_required("finance.view")()]

    def get(self, request):
        p = request.query_params
        try:
            tolerance = Decimal(p.get("tolerance") or "0")
            if not tolerance.is_finite() or tolerance < 0:
                raise InvalidOperation
        except InvalidOperation:
            raise ValidationError({"tolerance": "Ожидается неотрицательное число"}) from None
        only_diff = flag_param(p, "only_diff") if "only_diff" in p else True
        result = order_reconcile.reconcile_orders(
            date_from=date_param(p, "date_from"),
            date_to=date_param(p, "date_to"),
            tolerance=tolerance,
            only_diff=only_diff,
            orders=restrict(Order.objects.all(), request.membership),
            # расход сверяется с полученными счетами перевозчиков - только у экспедитора
            check_expense=flag_param(p, "expense") if "expense" in p else True,
        )
        paginator = StandardPagination()
        page = paginator.paginate_queryset(result["rows"], request)
        response = paginator.get_paginated_response(jsonable(page))
        response.data["summary"] = result["summary"]
        return response
