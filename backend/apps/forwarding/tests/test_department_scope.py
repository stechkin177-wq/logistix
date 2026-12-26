"""«Видеть по своим отделам» действует на всё, что связано с заказом: деньги, рейсы, документы,
комментарии, метки, поиск, корзина и сводка."""

import pytest

from apps.core.models import Membership
from apps.core.tenancy import tenant_context
from apps.finance.tests.helpers import issue_invoice, pay_invoice
from apps.forwarding.models import Order
from apps.forwarding.tests.test_parties import client_with_role
from apps.forwarding.tests.test_trips import make_cargos, svc_create

pytestmark = pytest.mark.django_db


@pytest.fixture
def scoped(admin_client, company):
    """(сотрудник отдела, его клиент API, скрытый заказ с грузом/рейсом/счётом, свой заказ)."""
    user, api = client_with_role(company, "Администратор")
    Membership.objects.filter(user=user).update(orders_scope="departments")
    hidden, hidden_cargo = make_cargos(company)
    mine, my_cargo = make_cargos(company)
    with tenant_context(company.id):
        Order.objects.filter(pk=mine.pk).update(manager=user)
    data = {}
    for name, order, cargo in (("hidden", hidden, hidden_cargo), ("mine", mine, my_cargo)):
        invoice = issue_invoice(company, order=order)
        data[name] = {
            "order": order,
            "cargo": cargo,
            "trip": svc_create(company, cargo),
            "invoice": invoice,
            "payment": pay_invoice(company, invoice, "10"),
        }
    return user, api, data


def ids(response):
    body = response.json()
    rows = body["results"] if isinstance(body, dict) else body
    return {r["id"] for r in rows}


def test_linked_records_follow_the_order(scoped):
    _, api, d = scoped
    for name, code in (("hidden", 404), ("mine", 200)):
        x = d[name]
        for url in (
            f"/api/orders/{x['order'].pk}/",
            f"/api/orders/{x['order'].pk}/finance/",
            f"/api/trips/{x['trip'].pk}/",
            f"/api/trips/{x['trip'].pk}/finance/",
            f"/api/finance/trips/{x['trip'].pk}/expense-lines/",
            f"/api/finance/invoices/{x['invoice'].pk}/",
            f"/api/finance/payments/{x['payment'].pk}/",
            f"/api/comments/order/{x['order'].pk}/",
            f"/api/comments/trip/{x['trip'].pk}/",
            f"/api/labels/subjects/order/{x['order'].pk}/",
        ):
            assert api.get(url).status_code == code, url
    mine = d["mine"]
    assert ids(api.get("/api/trips/")) == {mine["trip"].pk}
    assert ids(api.get("/api/finance/invoices/")) == {mine["invoice"].pk}
    assert ids(api.get("/api/finance/payments/")) == {mine["payment"].pk}
    lines = api.get(f"/api/order-lines/?order={d['hidden']['order'].pk}").json()
    assert (lines["results"] if isinstance(lines, dict) else lines) == []
    rows = api.get("/api/finance/reconcile/?only_diff=0").json()["results"]
    assert d["hidden"]["order"].number not in str(rows) and mine["order"].number in str(rows)
    assert api.get("/api/trips/status-counts/").json()["total"] == 1


def test_all_scope_sees_everything(scoped, admin_client):
    _, _, d = scoped
    assert ids(admin_client.get("/api/trips/")) == {d["hidden"]["trip"].pk, d["mine"]["trip"].pk}
    assert len(ids(admin_client.get("/api/finance/invoices/"))) == 2


def test_incoming_ids_are_checked(scoped, company):
    _, api, d = scoped
    hidden, mine = d["hidden"], d["mine"]
    free = make_cargos(company)[1]
    body = {"consignments": free, "vehicle_plate": "001AAA01"}
    assert api.post("/api/trips/", body, format="json").status_code == 400
    add = f"/api/trips/{mine['trip'].pk}/add-consignments/"
    assert api.post(add, {"consignment_ids": free}, format="json").status_code == 400
    # груз скрытого заказа, который уже стоит в рейсе, при правке состава остаётся
    from apps.forwarding.trips.services import add_consignments

    with tenant_context(company.id):
        add_consignments(mine["trip"], free, None)
    keep = {"consignment_ids": [*mine["cargo"], *free]}
    url = f"/api/trips/{mine['trip'].pk}/reassign/"
    assert api.post(url, keep, format="json").status_code == 200
    order = hidden["order"].pk
    assert (
        api.post(f"/api/comments/order/{order}/", {"text": "x"}, format="json").status_code == 404
    )
    issue = {"kind": "order_request", "order": order}
    assert api.post("/api/documents/issued/", issue, format="json").status_code == 400


def test_search_trash_and_summary(scoped, company):
    _, api, d = scoped
    hidden, mine = d["hidden"], d["mine"]
    found = str(api.get(f"/api/search/?q={hidden['trip'].number}").json()["groups"])
    assert f"/trips/{hidden['trip'].pk}'" not in found
    assert f"/trips/{mine['trip'].pk}'" in str(
        api.get(f"/api/search/?q={mine['trip'].number}").json()["groups"]
    )
    body = api.get("/api/dashboard/summary/").json()
    assert sum(s["count"] for s in body["orders_by_status"]) == 1 and body["month_profit"] is None
    with tenant_context(company.id):
        Order.objects.get(pk=hidden["order"].pk).delete()
    assert api.get("/api/trash/").json()["counts"]["orders"] == 0
    assert api.post(f"/api/trash/orders/{hidden['order'].pk}/restore/").status_code == 404



def test_documents_need_the_right_to_their_source(admin_client, company):
    order, cargo = make_cargos(company)
    invoice = issue_invoice(company, order=order)
    trip = svc_create(company, cargo)
    made = {}
    for kind, source in (
        ("invoice_print", {"invoice": invoice.pk}),
        ("order_request", {"order": order.pk}),
    ):
        r = admin_client.post("/api/documents/issued/", {"kind": kind, **source}, format="json")
        assert r.status_code == 201, r.content
        made[kind] = r.json()["id"]
    _, api = client_with_role(company, "Диспетчер")
    assert ids(api.get("/api/documents/issued/")) == {made["order_request"]}
    closed, opened = (f"/api/documents/issued/{made[k]}/" for k in ("invoice_print", "order_request"))
    assert api.get(closed).status_code == 404
    assert api.get(f"{closed}download/").status_code == 404
    assert api.get(f"{opened}download/").status_code == 200
    # механик рейс видит, цену перевозчика - нет; диспетчер, который ведёт рейсы, видит
    _, mechanic = client_with_role(company, "Механик")
    card = f"/api/trips/{trip.pk}/"
    assert mechanic.get(card).json()["carrier_price"] is None
    assert api.get(card).json()["carrier_price"] is not None
