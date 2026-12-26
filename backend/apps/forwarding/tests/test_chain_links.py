"""Связь клиент - перевозчик - заказ - груз - рейс: удаление, одновременная правка, доставка."""

from datetime import date
from decimal import Decimal as D

import pytest
from django.utils import timezone

from apps.core.models import Company
from apps.core.tenancy import tenant_context
from apps.drivers.models import Driver
from apps.finance import periods
from apps.finance.tests.helpers import cur, first_user, issue_invoice, make_carrier
from apps.fleet.models import Vehicle
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.models import Order, Trip
from apps.forwarding.tests.test_orders import ORDERS, hv
from apps.forwarding.tests.test_trips import (
    make_cargos,
    new_trip,
    svc_create,
    trip_status_id,
    trip_url,
)
from apps.forwarding.trips.services import undelivered_cargo

pytestmark = pytest.mark.django_db
MODULES = ["logistics", "forwarding", "finance", "fleet", "drivers", "documents"]


@pytest.fixture
def firm(make_company):
    company, _, api = make_company("Связи", modules=MODULES)
    return company, api


def order_url(order, tail=""):
    return f"{ORDERS}{order.pk}/{tail}"


def refused(r, *words):
    assert r.status_code == 409, r.content
    assert all(w in r.data["detail"] for w in words), r.data
    return r.data["code"]


def put(company, model, pk, **values):
    with tenant_context(company.id):
        model.objects.filter(pk=pk).update(**values)


# --- удаление ---


def test_party_and_vehicle_in_work_are_kept(firm):
    company, admin_client = firm
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = svc_create(company, ids, carrier=carrier)
    with tenant_context(company.id):
        truck = Vehicle.objects.create(plate="A1")
        trailer = Vehicle.objects.create(plate="T1", kind="trailer")
        driver = Driver.objects.create(full_name="Иванов И. И.")
    put(company, Trip, trip.pk, vehicle=truck, trailer=trailer, driver=driver)
    urls = [
        f"/api/clients/{order.client_id}/", f"/api/carriers/{carrier.pk}/",
        f"/api/vehicles/{truck.pk}/", f"/api/vehicles/{trailer.pk}/", f"/api/drivers/{driver.pk}/",
    ]  # fmt: skip
    for url in urls:
        name = order.number if "clients" in url else trip.number
        assert refused(admin_client.delete(url), name) == "in_use"
    # рейс и заказ завершены: мешать больше нечему
    put(company, Trip, trip.pk, status=hv(company, "trip_status", "Завершён"))
    put(company, Order, order.pk, status=hv(company, "order_status", code="completed"))
    for url in urls:
        assert admin_client.delete(url).status_code == 204, url


def test_client_with_debt_is_kept(admin_client, company):
    invoice = issue_invoice(company)
    put(company, Order, invoice.order_id, status=hv(company, "order_status", code="completed"))
    assert refused(admin_client.delete(f"/api/clients/{invoice.client_id}/"), invoice.number)


def test_order_with_invoice_is_kept_and_cancel_asks(admin_client, company):
    invoice = issue_invoice(company)
    with tenant_context(company.id):
        order = Order.objects.get(pk=invoice.order_id)
    assert refused(admin_client.delete(order_url(order)), invoice.number) == "in_use"
    cancelled = hv(company, "order_status", code="cancelled").pk
    r = admin_client.post(order_url(order, "status/"), {"status": cancelled}, format="json")
    assert refused(r, invoice.number) == "order_has_invoices"
    body = {"status": cancelled, "confirm": True}
    r = admin_client.post(order_url(order, "status/"), body, format="json")
    assert r.status_code == 200 and r.data["status"] == cancelled


def test_trip_with_money_in_orders_is_kept(admin_client, company):
    order, ids = make_cargos(company)
    trip = svc_create(company, ids)
    with tenant_context(company.id):
        line = OrderService.objects.create(order=order, title="Перевозка", expense=100, trip=trip)
    assert refused(admin_client.delete(trip_url(trip.pk)), order.number) == "in_use"
    with tenant_context(company.id):
        line.delete()
    assert admin_client.delete(trip_url(trip.pk)).status_code == 204


def test_closed_month_keeps_order(admin_client, company):
    order, _ = make_cargos(company, client_rate=D("1000"))
    with tenant_context(company.id):
        OrderService.objects.filter(order=order).update(date=date(2026, 5, 10))
    periods.close_period(company, 2026, 5, first_user(company))
    r = admin_client.delete(order_url(order))
    assert r.status_code in (400, 403, 409), r.content
    with tenant_context(company.id):
        assert Order.objects.filter(pk=order.pk).exists()


# --- одновременная правка ---


def test_order_edit_does_not_overwrite_colleague(admin_client, company):
    order, _ = make_cargos(company)
    opened = admin_client.get(order_url(order)).data
    admin_client.patch(order_url(order), {"comment": "от первого"}, format="json")
    r = admin_client.patch(
        order_url(order), {"comment": "от второго", "was": {"comment": opened["comment"]}},
        format="json",
    )  # fmt: skip
    assert refused(r) == "edit_conflict"
    # другое поле никто не менял: правка проходит, чужая остаётся
    r = admin_client.patch(
        order_url(order), {"client_ref": "R-1", "was": {"client_ref": opened["client_ref"]}},
        format="json",
    )  # fmt: skip
    assert r.status_code == 200, r.content
    assert (r.data["comment"], r.data["client_ref"]) == ("от первого", "R-1")


def test_trip_price_conflict_and_cargo_conflict(admin_client, company):
    _, ids = make_cargos(company, 2)
    trip = new_trip(admin_client, ids[:1])
    url = trip_url(trip["id"])
    was = {"carrier_price": trip["carrier_price"]}
    ok = admin_client.patch(url, {"carrier_price": "500", "was": was}, format="json")
    assert ok.status_code == 200, ok.content
    late = admin_client.patch(url, {"carrier_price": "700", "was": was}, format="json")
    assert refused(late) == "edit_conflict"
    cargo = trip_url(trip["id"], "reassign/")
    body = {"consignment_ids": ids, "was_ids": ids[:1]}
    assert admin_client.post(cargo, body, format="json").status_code == 200
    body = {"consignment_ids": ids[1:], "was_ids": ids[:1]}
    assert refused(admin_client.post(cargo, body, format="json")) == "edit_conflict"


# --- доставка и техника ---


def test_order_done_only_when_every_cargo_is_delivered(admin_client, company):
    order, ids = make_cargos(company, 2)
    trip = new_trip(admin_client, ids[:1])
    done = {"status": trip_status_id(company, "Завершён")}
    assert (
        admin_client.post(trip_url(trip["id"], "status/"), done, format="json").status_code == 200
    )
    with tenant_context(company.id):
        assert undelivered_cargo([order.pk]) == {order.pk}
        assert Order.objects.get(pk=order.pk).status.code != "completed"
    rest = new_trip(admin_client, ids[1:])
    admin_client.post(trip_url(rest["id"], "status/"), done, format="json")
    with tenant_context(company.id):
        assert not undelivered_cargo([order.pk])
        assert Order.objects.get(pk=order.pk).status.code == "completed"


def test_swapped_vehicle_and_driver_update_texts(firm):
    company, admin_client = firm
    _, ids = make_cargos(company)
    with tenant_context(company.id):
        cars = [Vehicle.objects.create(plate=p) for p in ("OLD1", "NEW1")]
        men = [
            Driver.objects.create(full_name=n, phone=p)
            for n, p in (("Иванов И. И.", "+77010000011"), ("Петров П. П.", "+77010000012"))
        ]
    trip = new_trip(admin_client, ids, vehicle=cars[0].pk, driver=men[0].pk)
    url = trip_url(trip["id"])
    r = admin_client.patch(url, {"vehicle": cars[1].pk, "driver": men[1].pk}, format="json")
    assert r.status_code == 200, r.content
    assert (r.data["vehicle_plate"], r.data["driver_name"], r.data["driver_phone"]) == (
        "NEW1", "Петров П. П.", "+77010000012",
    )  # fmt: skip


def test_trip_price_moves_order_expense(admin_client, company):
    order, ids = make_cargos(company, client_rate=D("1000"))
    trip = svc_create(company, ids, carrier=make_carrier(company), data={"carrier_price": D(300)})
    body = {"allocations": [{"order_id": order.pk, "amount": "300.00"}]}
    url = f"/api/finance/trips/{trip.pk}/expense-lines/"
    assert admin_client.post(url, body, format="json").status_code == 201
    r = admin_client.patch(trip_url(trip.pk), {"carrier_price": "450"}, format="json")
    assert r.status_code == 200, r.content
    with tenant_context(company.id):
        assert OrderService.objects.get(trip=trip).expense == D(450)
    usd = cur(company, "USD").pk
    r = admin_client.patch(trip_url(trip.pk), {"currency": usd}, format="json")
    assert refused(r) == "trip_currency_locked"


def test_order_currency_with_invoice_is_kept(admin_client, company):
    invoice = issue_invoice(company)
    r = admin_client.patch(
        f"{ORDERS}{invoice.order_id}/", {"currency": cur(company, "USD").pk}, format="json"
    )
    assert r.status_code in (400, 409), r.content
    with tenant_context(company.id):
        assert Order.objects.get(pk=invoice.order_id).currency_id == cur(company).pk


def test_completed_order_waits_for_trip_in_profit(firm):
    company, admin_client = firm
    Company.objects.filter(pk=company.pk).update(full_profit_from=date(2026, 1, 1))
    order, ids = make_cargos(company)
    trip = new_trip(admin_client, ids)
    now = timezone.now()
    put(
        company,
        Order,
        order.pk,
        status=hv(company, "order_status", code="completed"),
        completed_at=now,
    )
    day = timezone.localtime(now).date()
    query = f"/api/dashboard/profit/?profit_from={day.replace(day=1)}&profit_to={day}"
    data = admin_client.get(query).json()
    assert data["waiting"] == {"count": 1, "orders": [{"id": order.pk, "number": order.number}]}
    done = {"status": trip_status_id(company, "Завершён")}
    admin_client.post(trip_url(trip["id"], "status/"), done, format="json")
    assert admin_client.get(query).json()["waiting"]["count"] == 0
