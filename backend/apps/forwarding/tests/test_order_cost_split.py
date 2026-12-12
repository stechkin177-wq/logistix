"""Сводка заказа: «Сумма по рейсам» (цены рейсов) и «Доп. расходы» (прочие расходы заказа)."""

from decimal import Decimal as D

import pytest

from apps.core.tenancy import tenant_context
from apps.finance.tests.helpers import make_carrier
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.finance_lines.services import order_cost_split
from apps.forwarding.tests.test_parties import client_with_role
from apps.forwarding.tests.test_trips import make_cargos, svc_create

pytestmark = pytest.mark.django_db


def _trip(company, n=2, price="1000.00"):
    carrier = make_carrier(company)
    ids, orders = [], []
    for _ in range(n):
        order, cids = make_cargos(company, 1)
        orders.append(order)
        ids += cids
    trip = svc_create(company, ids, carrier=carrier, data={"carrier_price": D(price)})
    return trip, orders


def test_trips_cost_is_share_of_trip_price_and_extra_is_manual_expense(admin_client, company):
    trip, orders = _trip(company, 2, "1000.00")
    first = orders[0]
    with tenant_context(company.id):
        OrderService.objects.create(order=first, title="Страховка", expense=D("70.00"))
        data = order_cost_split(first)
        other = order_cost_split(orders[1])
    assert data["trips_cost"] == D("500.00") and data["extra_cost"] == D("70.00")
    assert data["trips_partial"] is False
    assert other["trips_cost"] == D("500.00") and other["extra_cost"] == D("0.00")
    api = admin_client.get(f"/api/orders/{first.pk}/")
    assert api.status_code == 200
    assert (api.data["trips_cost"], api.data["extra_cost"]) == ("500.00", "70.00")
    assert api.data["trips_cost_partial"] is False


def test_cost_split_hidden_without_finance_rights(company):
    _, orders = _trip(company, 1, "300.00")
    _, dispatcher = client_with_role(company, "Диспетчер")  # без finance.view
    r = dispatcher.get(f"/api/orders/{orders[0].pk}/")
    assert r.status_code == 200
    assert r.data["trips_cost"] is None and r.data["extra_cost"] is None


def test_new_engine_uses_carrier_expense_shares_and_other_expenses(company):
    from apps.finance import expenses as ex
    from apps.finance.tests.p2_helpers import enable_new
    from apps.finance.tests.test_expenses import carrier_expense, manual

    enable_new(company)
    trip, orders = _trip(company, 2, "1000.00")
    carrier_expense(company, trip)  # расход перевозчику, поровну на заказы
    manual(company, amount=D("90"), allocations=[{"order": orders[0], "amount": "90"}])
    with tenant_context(company.id):
        data = order_cost_split(orders[0])
        assert ex.Expense.objects.filter(kind="carrier_transport").count() == 1
    assert data["trips_cost"] == D("500.00") and data["extra_cost"] == D("90.00")
