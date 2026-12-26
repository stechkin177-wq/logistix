"""Цепочка заказ - груз - рейс - деньги: отмены, замены и повторные назначения."""

from decimal import Decimal

import pytest

from apps.core.tenancy import tenant_context
from apps.finance import trip_expense
from apps.finance.tests.helpers import add_line, cur, first_user, issue_invoice, make_carrier
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.models import Consignment, Order, Trip
from apps.forwarding.tests.test_orders import _svc_cargo, hv, make_client, make_order
from apps.forwarding.tests.test_trips import svc_create
from apps.forwarding.trips.services import change_trip_status, reassign

pytestmark = pytest.mark.django_db
MODULES = ["logistics", "forwarding", "finance", "fleet", "drivers"]


@pytest.fixture
def co(make_company):
    company, _, api = make_company("Цепочка", modules=MODULES)
    return company, api


def ids_of(company, *orders):
    with tenant_context(company.id):
        return list(
            Consignment.objects.filter(order__in=orders).order_by("pk").values_list("pk", flat=True)
        )


def hired(company, *orders, price="400"):
    trip = svc_create(company, ids_of(company, *orders))
    carrier = make_carrier(company)
    with tenant_context(company.id):
        Trip.objects.filter(pk=trip.pk).update(
            carrier=carrier, carrier_price=Decimal(price), currency=cur(company)
        )
        return Trip.objects.get(pk=trip.pk)


def status(company, trip, code):
    with tenant_context(company.id):
        value = hv(company, "trip_status", code=code)
        return change_trip_status(trip, value, first_user(company), can_revert=True, reason="тест")


def expense(company, trip):
    with tenant_context(company.id):
        orders = Order.objects.filter(consignments__trips=trip).distinct().order_by("pk")
        shares = trip_expense.split_evenly(trip.carrier_price, len(orders))
        parts = [{"order_id": o.pk, "amount": a} for o, a in zip(orders, shares, strict=True)]
        trip_expense.create_trip_expense(trip, parts, user=first_user(company))


def lines(company, trip):
    with tenant_context(company.id):
        rows = OrderService.objects.filter(trip=trip).order_by("order_id")
        return [(r.order_id, str(r.expense)) for r in rows]


def test_cancelled_trip_takes_its_cost_and_carrier_away(co):
    company, api = co
    order = make_order(company, consignments=[_svc_cargo()])
    trip = hired(company, order)
    expense(company, trip)
    assert lines(company, trip) == [(order.pk, "400.00")]
    status(company, trip, "CANCELLED")
    assert lines(company, trip) == []
    row = api.get(f"/api/orders/{order.pk}/").json()
    assert row["carrier_names"] == [] and row["has_carrier"] is False
    # груз снова ждёт рейса, заказ - исполнителя
    assert api.get("/api/consignments/?without_trip=1").json()["count"] == 1
    assert api.get("/api/orders/?unassigned=1").json()["count"] == 1


def test_hand_made_sum_survives_cancellation(co):
    company, _ = co
    order = make_order(company, consignments=[_svc_cargo()])
    trip = hired(company, order)
    expense(company, trip)
    with tenant_context(company.id):  # срыв: вместо цены рейса осталась неустойка
        OrderService.objects.filter(trip=trip).update(expense=Decimal("50"))
    status(company, trip, "CANCELLED")
    assert lines(company, trip) == [(order.pk, "50.00")]


def test_removed_cargo_leaves_its_share_to_the_rest(co):
    company, _ = co
    first = make_order(company, consignments=[_svc_cargo()])
    second = make_order(company, consignments=[_svc_cargo()])
    trip = hired(company, first, second)
    expense(company, trip)
    assert sum(Decimal(e) for _, e in lines(company, trip)) == 400
    with tenant_context(company.id):
        reassign(trip, ids_of(company, first), first_user(company))
    assert lines(company, trip) == [(first.pk, "400.00")]


def test_returned_trip_does_not_take_cargo_from_another(co):
    company, _ = co
    order = make_order(company, consignments=[_svc_cargo()])
    old = hired(company, order)
    status(company, old, "CANCELLED")
    svc_create(company, ids_of(company, order))
    with pytest.raises(Exception, match="другим|других рейсов"):
        status(company, old, "PLANNED")


def test_party_with_an_invoice_is_not_replaced(co):
    company, api = co
    order = make_order(company, consignments=[_svc_cargo()])
    issue_invoice(company, order=order)
    other = make_client(company, "Другой клиент")
    r = api.patch(f"/api/orders/{order.pk}/", {"client": other.pk}, format="json")
    assert r.status_code == 400 and "client" in r.json()


def test_line_is_not_lowered_below_its_invoice(co):
    company, api = co
    order = make_order(company, consignments=[_svc_cargo()])
    issue_invoice(company, order=order, amount="1000")
    with tenant_context(company.id):
        line = OrderService.objects.get(order=order, income=1000)
    url = f"/api/order-lines/{line.pk}/"
    assert api.patch(url, {"income": "100"}, format="json").status_code == 409
    assert api.patch(url, {"income": "1200"}, format="json").status_code == 200


def test_weight_cannot_drop_below_shares_in_trips(co):
    company, api = co
    order = make_order(company, consignments=[_svc_cargo(weight_kg=1000)])
    cargo = ids_of(company, order)[0]
    trip = hired(company, order)
    with tenant_context(company.id):
        trip.trip_consignments.update(weight_kg=600) if hasattr(
            trip, "trip_consignments"
        ) else trip.consignments.through.objects.filter(trip=trip).update(weight_kg=600)
    url = f"/api/consignments/{cargo}/"
    assert api.patch(url, {"weight_kg": "500"}, format="json").status_code == 400
    assert api.patch(url, {"weight_kg": "900"}, format="json").status_code == 200


def test_draft_invoice_is_the_next_step(co):
    from apps.finance import invoices as svc
    from apps.finance.tests.helpers import vat

    company, api = co
    order = make_order(company, consignments=[_svc_cargo()])
    trip = hired(company, order)
    status(company, trip, "COMPLETED")
    with tenant_context(company.id):
        line = add_line(company, order, income=100)
        draft = svc.create_draft(
            direction="out", party=order.client, order=order, currency=cur(company),
            vat_rate=vat(company, "0"), user=first_user(company),
            items=[{"title": "x", "amount_net": Decimal("100"), "line": line}],
        )  # fmt: skip
    step = api.get(f"/api/orders/progress/?ids={order.pk}").json()[str(order.pk)]["next"]
    assert step["code"] == "issue_invoice" and step["invoice"] == draft.pk


def test_client_delay_sets_the_due_date(co):
    from datetime import date

    company, _ = co
    order = make_order(company, consignments=[_svc_cargo()])
    with tenant_context(company.id):
        type(order.client).objects.filter(pk=order.client_id).update(payment_delay_days=10)
        order.refresh_from_db()
    invoice = issue_invoice(company, order=order, day=date(2026, 5, 1))
    assert invoice.due_date == date(2026, 5, 11)


def test_carrier_of_another_company_driver_is_refused(co):
    from apps.drivers.models import Driver

    company, api = co
    order = make_order(company, consignments=[_svc_cargo()])
    trip = hired(company, order)
    with tenant_context(company.id):
        own = Driver.objects.create(full_name="Свой Водитель")
    r = api.patch(f"/api/trips/{trip.pk}/", {"driver": own.pk}, format="json")
    assert r.status_code == 400
