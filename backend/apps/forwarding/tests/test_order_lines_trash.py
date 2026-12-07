"""Строки услуг заказа в корзине: мягкое удаление, пересчёт итогов, восстановление, список."""

import pytest

from apps.core.tenancy import tenant_context
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.tests.test_order_lines import LINES, post_line, url
from apps.forwarding.tests.test_orders import ORDERS, make_client, new_order

pytestmark = pytest.mark.django_db


def order_totals(api, order_id):
    data = api.get(f"{ORDERS}{order_id}/").data
    return data["revenue"], data["cost"]


def make_line(api, company):
    d = new_order(api, make_client(company), client_rate="100")
    line = post_line(api, d["id"], title="Страховка", income="50", expense="20").data
    return d, line


def test_deleted_line_goes_to_trash_and_totals_drop(admin_client, company):
    d, line = make_line(admin_client, company)
    assert order_totals(admin_client, d["id"]) == ("150.00", "20.00")
    assert admin_client.delete(url(line["id"])).status_code == 204
    assert order_totals(admin_client, d["id"]) == ("100.00", "0.00")
    rows = admin_client.get("/api/trash/?code=order_services").data["results"]
    row = next(r for r in rows if r["id"] == line["id"])
    assert row["label"] == "Страховка"
    assert row["subtitle"].endswith(d["number"]) and "+50" in row["subtitle"]
    assert row["restore_blocker"] == ""


def test_restore_returns_line_and_totals(admin_client, company):
    d, line = make_line(admin_client, company)
    admin_client.delete(url(line["id"]))
    r = admin_client.post(f"/api/trash/order_services/{line['id']}/restore/")
    assert r.status_code == 200, r.content
    assert order_totals(admin_client, d["id"]) == ("150.00", "20.00")
    assert admin_client.get(f"{LINES}?order={d['id']}").data["count"] == 2


def test_restore_blocked_while_order_deleted(admin_client, company):
    d, line = make_line(admin_client, company)
    admin_client.delete(url(line["id"]))
    assert admin_client.delete(f"{ORDERS}{d['id']}/").status_code == 204
    rows = admin_client.get("/api/trash/?code=order_services").data["results"]
    row = next(r for r in rows if r["id"] == line["id"])
    assert "заказ" in row["restore_blocker"]
    r = admin_client.post(f"/api/trash/order_services/{line['id']}/restore/")
    assert r.status_code == 409
    with tenant_context(company.id):
        assert OrderService.trash.filter(pk=line["id"]).exists()


def test_trash_search_and_counts(admin_client, company):
    d, line = make_line(admin_client, company)
    admin_client.delete(url(line["id"]))
    data = admin_client.get("/api/trash/").data
    assert data["counts"]["order_services"] == 1
    assert admin_client.get("/api/trash/?q=страхов").data["count"] == 1
    found = admin_client.get(f"/api/trash/?q={d['number']}").data  # поиск и по второй строке
    assert [r["id"] for r in found["results"]] == [line["id"]]
    none = admin_client.get("/api/trash/?q=нет-такого").data
    assert none["count"] == 0 and none["counts"]["order_services"] == 0


def test_deleted_contract_visible_only_with_side_permission(admin_client, company):
    """Договор в корзине виден при документах И праве на его сторону (клиент/перевозчик)."""
    from apps.core.models import Role
    from apps.forwarding.models import Contract
    from apps.forwarding.tests.test_parties import client_with_role

    cl = make_client(company)
    with tenant_context(company.id):
        contract = Contract.objects.create(client=cl, number="Д-1", date="2026-01-01")
        contract.delete()
        role = Role.objects.create(
            name="Только документы",
            permissions=["trash.view", "trash.update", "documents.view"],
        )
    _, api = client_with_role(company, role.name)
    rows = api.get("/api/trash/?code=contracts").data["results"]
    assert contract.pk not in [r["id"] for r in rows]
    assert api.post(f"/api/trash/contracts/{contract.pk}/restore/").status_code == 404
    # админ (есть оба права) видит и восстанавливает
    rows = admin_client.get("/api/trash/?code=contracts").data["results"]
    assert contract.pk in [r["id"] for r in rows]
