"""Исполнитель заказа: своя машина считается так же, как перевозчик; быстрые вкладки по статусам."""

import pytest

from apps.core.tenancy import tenant_context
from apps.fleet.models import Vehicle
from apps.forwarding.models import Consignment, Trip
from apps.forwarding.tests.test_orders import _svc_cargo, make_order
from apps.forwarding.tests.test_trips import svc_create

pytestmark = pytest.mark.django_db


def order_in_trip(company, **trip):
    order = make_order(company, consignments=[_svc_cargo()])
    with tenant_context(company.id):
        ids = list(Consignment.objects.filter(order=order).values_list("pk", flat=True))
    t = svc_create(company, ids)
    with tenant_context(company.id):
        Trip.objects.filter(pk=t.pk).update(carrier=None, **trip)
    return order


def test_own_vehicle_counts_as_executor(make_company):
    company, _, api = make_company("Свой парк", modules=["logistics", "fleet", "forwarding"])
    with tenant_context(company.id):
        truck = Vehicle.objects.create(plate="111DEM01")
    own = order_in_trip(company, vehicle=truck)
    nobody = order_in_trip(company)
    rows = {r["id"]: r for r in api.get("/api/orders/").json()["results"]}
    assert rows[own.pk]["has_carrier"] is True and rows[own.pk]["own_vehicles"] == ["111DEM01"]
    assert rows[nobody.pk]["has_carrier"] is False and rows[nobody.pk]["own_vehicles"] == []
    unassigned = api.get("/api/orders/?unassigned=1").json()["results"]
    assert [r["id"] for r in unassigned] == [nobody.pk]
    board = api.get("/api/orders/board/").json()
    cards = {c["id"]: c for col in board for c in col["orders"]}
    assert cards[own.pk]["own_vehicles"] == ["111DEM01"] and cards[own.pk]["has_carrier"] is True


def test_status_counts_follow_filters_but_not_status(make_company):
    company, _, api = make_company("Вкладки")
    make_order(company, consignments=[_svc_cargo()])
    make_order(company, consignments=[_svc_cargo()])
    data = api.get("/api/orders/status-counts/").json()
    assert data["total"] == 2 and data["unassigned"] == 2
    new = next(s for s in data["by_status"] if s["count"])
    assert new["count"] == 2
    # выбранный статус не сужает числа вкладок, поиск - сужает
    assert api.get(f"/api/orders/status-counts/?status={new['status_id']}").json()["total"] == 2
    assert api.get("/api/orders/status-counts/?q=нет-такого").json()["total"] == 0


def test_status_counts_need_only_orders_view(make_company):
    from rest_framework.test import APIClient

    from apps.core.api.auth import issue_tokens
    from apps.core.models import Membership, Role, User

    company, _, _ = make_company("Права")
    user = User.objects.create_user(email="viewer@orders.kz", password="Str0ng-pass-91")
    with tenant_context(company.id):
        role = Role.objects.create(name="Только заказы", permissions=["orders.view"])
    Membership.objects.create(user=user, company=company, role=role)
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.id)['access']}")
    assert api.get("/api/orders/status-counts/").status_code == 200
