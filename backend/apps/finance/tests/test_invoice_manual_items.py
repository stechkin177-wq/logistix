"""Ручные строки счёта без услуги заказа: название, количество, единица, цена, своя ставка НДС."""

from decimal import Decimal

import pytest

from apps.core.tenancy import tenant_context
from apps.documents.context import build_context
from apps.finance.models import Invoice
from apps.finance.tests.helpers import add_line, cur, make_order, vat

pytestmark = pytest.mark.django_db

INV = "/api/finance/invoices/"
D = Decimal


@pytest.fixture
def order(company):
    return make_order(company)


def payload(company, order, items, **extra):
    return {
        "direction": "out",
        "party": order.client_id,
        "order": order.pk,
        "currency": cur(company).pk,
        "vat_rate": vat(company, "16").pk,
        "items": items,
        **extra,
    }


def manual(**kw):
    return {"title": "Погрузка вручную", "quantity": "3", "unit": "час", "unit_price": "100", **kw}


def test_manual_row_amount_is_quantity_times_price(admin_client, company, order):
    r = admin_client.post(INV, payload(company, order, [manual()]), format="json")
    assert r.status_code == 201, r.content
    item = r.data["items"][0]
    assert item["line"] is None and item["manual"] is True
    assert (item["amount_net"], item["quantity"], item["unit"], item["unit_price"]) == (
        "300.00", "3", "час", "100",
    )  # fmt: skip
    assert item["vat_rate"] is None  # ставка счёта


def test_totals_mix_service_line_and_manual_rows_with_own_vat(admin_client, company, order):
    line = add_line(company, order, income=1000)
    none = vat(company, "none")
    items = [
        {"title": "Фрахт", "amount_net": "1000", "line": line.pk},
        manual(),  # 300 по ставке счёта (16%)
        manual(title="Без НДС", quantity="2", unit_price="50", vat_rate=none.pk),  # 100 без НДС
    ]
    r = admin_client.post(INV, payload(company, order, items), format="json")
    assert r.status_code == 201, r.content
    issued = admin_client.post(f"{INV}{r.data['id']}/issue/", {}, format="json")
    assert issued.status_code == 200, issued.content
    d = issued.data
    # НДС: 16% от (1000 + 300) = 208, строка с «без НДС» не облагается
    assert (d["totals"]["net"], d["totals"]["vat"], d["totals"]["gross"]) == (
        "1400.00", "208.00", "1608.00",
    )  # fmt: skip
    assert [i["vat_rate"] and i["vat_rate"]["code"] for i in d["items"]] == [None, None, "none"]


def test_manual_rows_do_not_use_order_income(admin_client, company, order):
    """Счёт может быть больше дохода заказа, если превышение - ручные позиции."""
    line = add_line(company, order, income=1000)
    items = [{"title": "Фрахт", "amount_net": "1000", "line": line.pk}, manual(unit_price="5000")]
    r = admin_client.post(INV, payload(company, order, items), format="json")
    issued = admin_client.post(f"{INV}{r.data['id']}/issue/", {}, format="json")
    assert issued.status_code == 200, issued.content
    assert issued.data["totals"]["net"] == "16000.00"
    # а услуги заказа сверх дохода по-прежнему нельзя
    line2 = add_line(company, order, income=0)
    again = admin_client.post(
        INV, payload(company, order, [{"title": "Лишнее", "amount_net": "1", "line": line2.pk}]),
        format="json",
    )  # fmt: skip
    over = admin_client.post(f"{INV}{again.data['id']}/issue/", {}, format="json")
    assert over.status_code == 400 and over.data["code"] == "invoice_exceeds_order_income"


def test_manual_only_invoice_is_issuable_and_reconcile_ignores_it(admin_client, company, order):
    r = admin_client.post(INV, payload(company, order, [manual()]), format="json")
    assert admin_client.post(f"{INV}{r.data['id']}/issue/", {}, format="json").status_code == 200
    rec = admin_client.get("/api/finance/reconcile/?only_diff=0")
    row = next(x for x in rec.data["results"] if x["order"]["number"] == order.number)
    assert row["invoiced"] == "0.00"  # ручные позиции доход заказа не закрывают


def test_edit_and_delete_manual_rows_on_draft(admin_client, company, order):
    r = admin_client.post(
        INV, payload(company, order, [manual(), manual(title="Вторая")]), format="json"
    )
    pk = r.data["id"]
    edited = admin_client.patch(
        f"{INV}{pk}/",
        {"items": [manual(title="Единственная", quantity="1.5", unit_price="200")]},
        format="json",
    )
    assert edited.status_code == 200, edited.content
    items = edited.data["items"]
    assert len(items) == 1 and items[0]["title"] == "Единственная"
    assert items[0]["amount_net"] == "300.00" and items[0]["quantity"] == "1.5"
    # правка шапки без items сохраняет ручные позиции со всеми полями
    again = admin_client.patch(f"{INV}{pk}/", {"comment": "c"}, format="json")
    assert again.data["items"][0]["quantity"] == "1.5" and again.data["items"][0]["unit"] == "час"
    assert admin_client.delete(f"{INV}{pk}/").status_code == 204


def test_manual_row_validation(admin_client, company, order):
    for bad, field in (
        ({"title": "x", "quantity": "0", "unit_price": "1"}, "quantity"),
        ({"title": "x", "quantity": "1"}, "amount_net"),  # ни цены, ни суммы
        ({"title": "  ", "quantity": "1", "unit_price": "1"}, "title"),
        ({"title": "x", "unit_price": "-1"}, "unit_price"),
    ):
        r = admin_client.post(INV, payload(company, order, [bad]), format="json")
        assert r.status_code == 400, (bad, r.content)
        assert field in str(r.json()), (bad, r.content)


def test_split_30_70_divides_manual_rows(admin_client, company, order):
    r = admin_client.post(
        INV, payload(company, order, [manual(quantity="10", unit_price="100")], split="30_70"),
        format="json",
    )  # fmt: skip
    assert r.status_code == 201, r.content
    a, b = r.data["siblings"]
    assert (a["items"][0]["amount_net"], b["items"][0]["amount_net"]) == ("300.00", "700.00")
    assert (a["items"][0]["unit_price"], b["items"][0]["unit_price"]) == ("30", "70")
    assert a["items"][0]["quantity"] == "10" and b["items"][0]["manual"] is True
    for part in (a, b):
        assert admin_client.post(f"{INV}{part['id']}/issue/", {}, format="json").status_code == 200


def test_print_context_has_manual_rows_with_quantity_unit_price_vat(admin_client, company, order):
    line = add_line(company, order, income=1000)
    none = vat(company, "none")
    items = [
        {"title": "Фрахт", "amount_net": "1000", "line": line.pk},
        manual(vat_rate=none.pk),
    ]
    r = admin_client.post(INV, payload(company, order, items), format="json")
    admin_client.post(f"{INV}{r.data['id']}/issue/", {}, format="json")
    with tenant_context(company.id):
        invoice = Invoice.objects.get(pk=r.data["id"])
        ctx = build_context(
            "invoice_print", invoice=invoice, number=invoice.number, issue_date=invoice.issue_date,
            language="ru",
        )  # fmt: skip
    service, row = ctx["invoice"]["items"]
    assert (service["quantity"], service["unit"], service["price"], service["vat_rate"]) == (
        "1", "", "1 000,00", "16",
    )  # fmt: skip
    assert (row["title"], row["quantity"], row["unit"], row["price"], row["vat_rate"]) == (
        "Погрузка вручную", "3", "час", "100,00", "0",
    )  # fmt: skip
    assert ctx["invoice"]["net"] == "1 300,00" and ctx["invoice"]["vat"] == "160,00"
