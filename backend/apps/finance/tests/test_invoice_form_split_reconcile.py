"""Форма счёта (договор, язык, дни отсрочки, тип цены), разбивка 30/70, свой курс,
способы и курс платежа, сверка заказов."""

from datetime import date
from decimal import Decimal

import pytest

from apps.core.tenancy import tenant_context
from apps.finance.models import ExchangeRate
from apps.finance.rates import rate_on
from apps.finance.tests.helpers import add_line, cur, make_order, set_rate, vat
from apps.forwarding.models import Contract

pytestmark = pytest.mark.django_db

INV = "/api/finance/invoices/"


def body(company, order, lines, **extra):
    return {
        "direction": "out",
        "party": order.client_id,
        "order": order.pk,
        "currency": cur(company).pk,
        "vat_rate": vat(company, "16").pk,
        "items": [
            {"title": f"п{i}", "amount_net": str(a), "line": ln.pk}
            for i, (ln, a) in enumerate(lines)
        ],
        **extra,
    }


@pytest.fixture
def order(company):
    return make_order(company)


def test_form_fields_roundtrip_and_due_from_delay(admin_client, company, order):
    with tenant_context(company.id):
        contract = Contract.objects.create(client=order.client, number="Д-1", date=date(2026, 1, 5))
    line = add_line(company, order, income=1000)
    r = admin_client.post(
        INV,
        body(
            company, order, [(line, 1000)],
            contract=contract.pk, language="kk", delay_days=7, price_mode="gross",
            no_stamps=True, issue_date="2026-03-01", legal_entity=order.legal_entity_id,
        ),
        format="json",
    )  # fmt: skip
    assert r.status_code == 201, r.content
    d = r.data
    assert d["contract"]["number"] == "Д-1" and d["language"] == "kk" and d["no_stamps"] is True
    assert d["price_mode"] == "gross" and d["delay_days"] == 7
    issued = admin_client.post(f"{INV}{d['id']}/issue/", {}, format="json")
    assert issued.status_code == 200, issued.content
    got = issued.data
    assert str(got["issue_date"]) == "2026-03-01" and str(got["due_date"]) == "2026-03-08"


def test_contract_of_other_client_rejected(admin_client, company, order):
    other = make_order(company)
    with tenant_context(company.id):
        contract = Contract.objects.create(client=other.client, number="X", date=date(2026, 1, 5))
    line = add_line(company, order, income=100)
    r = admin_client.post(
        INV, body(company, order, [(line, 100)], contract=contract.pk), format="json"
    )
    assert r.status_code == 400 and r.data["code"] == "party_mismatch"


def test_manual_number_unique(admin_client, company, order):
    l1, l2 = add_line(company, order, income=100), add_line(company, order, income=100)
    ok = admin_client.post(INV, body(company, order, [(l1, 100)], number="РУЧ-1"), format="json")
    assert ok.status_code == 201
    dup = admin_client.post(INV, body(company, order, [(l2, 100)], number="РУЧ-1"), format="json")
    assert dup.status_code == 409 and dup.data["code"] == "number_taken"
    admin_client.post(f"{INV}{ok.data['id']}/issue/", {}, format="json")
    assert admin_client.get(f"{INV}{ok.data['id']}/").data["number"] == "РУЧ-1"


def test_split_30_70_makes_two_linked_drafts(admin_client, company, order):
    line = add_line(company, order, income=1000)
    r = admin_client.post(
        INV,
        body(company, order, [(line, 1000)], split="30_70", split_suffixes=["до границы", "после"]),
        format="json",
    )
    assert r.status_code == 201, r.content
    a, b = r.data["siblings"]
    assert a["split"]["part"] == 1 and b["split"]["part"] == 2
    assert a["split"]["group"] == b["split"]["group"]
    assert a["items"][0]["amount_net"] == "300.00" and b["items"][0]["amount_net"] == "700.00"
    assert a["items"][0]["title"] == "п0 (до границы)"
    # обе части выставляются: общая строка не блокирует вторую, сумма счетов = доходу
    for part in (a, b):
        issued = admin_client.post(f"{INV}{part['id']}/issue/", {}, format="json")
        assert issued.status_code == 200, issued.content
    # а вот чужой счёт на ту же строку по-прежнему нельзя
    again = admin_client.post(INV, body(company, order, [(line, 1000)]), format="json")
    assert again.status_code == 400 and again.data["code"] == "item_already_invoiced"


def test_split_rounding_keeps_total(admin_client, company, order):
    line = add_line(company, order, income=100.01)
    r = admin_client.post(
        INV, body(company, order, [(line, "100.01")], split="50_50"), format="json"
    )
    a, b = r.data["siblings"]
    assert Decimal(a["items"][0]["amount_net"]) + Decimal(b["items"][0]["amount_net"]) == Decimal(
        "100.01"
    )


def test_own_rate_overrides_official_same_day(admin_client, company):
    set_rate(company, "USD", 500, date(2026, 5, 1))
    usd = cur(company, "USD")
    r = admin_client.post(
        "/api/finance/rates/",
        {"currency": usd.pk, "date": "2026-05-01", "rate": "512.4", "is_own": True, "note": "банк"},
        format="json",
    )
    assert r.status_code == 201, r.content
    assert r.data["source"] == "own" and r.data["note"] == "банк"
    with tenant_context(company.id):
        assert rate_on(usd, date(2026, 5, 3)) == Decimal("512.400000")
        assert ExchangeRate.objects.filter(currency=usd, date=date(2026, 5, 1)).count() == 2
    dup = admin_client.post(
        "/api/finance/rates/",
        {"currency": usd.pk, "date": "2026-05-01", "rate": "1", "is_own": True},
        format="json",
    )
    assert dup.status_code == 400
    own = admin_client.get("/api/finance/rates/?source=own").data
    assert own["count"] == 1


def test_payment_offset_method_and_manual_rate(admin_client, company):
    usd_order = make_order(company, currency="USD")
    set_rate(company, "USD", 500, date(2026, 1, 1))
    set_rate(company, "USD", 520, date(2026, 2, 1))
    line = add_line(company, usd_order, income=100)
    payload = body(company, usd_order, [(line, 100)])
    payload["currency"] = cur(company, "USD").pk
    d = admin_client.post(INV, payload, format="json").data
    admin_client.post(f"{INV}{d['id']}/issue/", {}, format="json")
    r = admin_client.post(
        f"{INV}{d['id']}/payments/",
        {
            "date": "2026-02-10",
            "amount": "50",
            "method": "offset",
            "rate": "515",
            "comment": "зачёт",
        },
        format="json",
    )
    assert r.status_code == 201, r.content
    assert r.data["method"] == "offset" and r.data["rate_to_kzt"] == "515.000000"
    r2 = admin_client.post(
        f"{INV}{d['id']}/payments/",
        {"date": "2026-02-10", "amount": "10", "method": "bank", "rate_date": "2026-01-15"},
        format="json",
    )
    assert r2.status_code == 201 and r2.data["rate_to_kzt"] == "500.000000"
    assert str(r2.data["rate_date"]) == "2026-01-15"


def test_reconcile_finds_missing_invoice(admin_client, company, order):
    ok = make_order(company)
    l_ok = add_line(company, ok, income=500, expense=200)
    add_line(company, order, income=1000, expense=400)
    d = admin_client.post(INV, body(company, ok, [(l_ok, 500)]), format="json").data
    admin_client.post(f"{INV}{d['id']}/issue/", {}, format="json")
    r = admin_client.get("/api/finance/reconcile/")
    assert r.status_code == 200, r.content
    rows = {x["order"]["number"]: x for x in r.data["results"]}
    assert order.number in rows and ok.number in rows  # у ok сошёлся доход, но расход не получен
    bad = rows[order.number]
    assert bad["income"] == "1000.00" and bad["invoiced"] == "0.00"
    assert bad["income_diff"] == "1000.00" and bad["income_ok"] is False
    assert rows[ok.number]["income_ok"] is True and rows[ok.number]["expense_ok"] is False
    assert r.data["summary"]["with_diff"] == 2
    assert bad["profit"] == "600.00" and bad["margin_pct"] == "60.00"
    # без стороны перевозчиков расход не сверяется: у ok расхождения нет
    no_exp = admin_client.get("/api/finance/reconcile/?expense=0")
    assert [x["order"]["number"] for x in no_exp.data["results"]] == [order.number]
    # допустимая разница скрывает мелкое, «только расхождения» выключается
    loose = admin_client.get("/api/finance/reconcile/?tolerance=100000")
    assert loose.data["results"] == []
    everything = admin_client.get("/api/finance/reconcile/?tolerance=100000&only_diff=0")
    assert len(everything.data["results"]) == 2
    assert admin_client.get("/api/finance/reconcile/?tolerance=abc").status_code == 400


def test_reconcile_requires_view_permission(company):
    from rest_framework.test import APIClient

    assert APIClient().get("/api/finance/reconcile/").status_code in (401, 403)


def test_with_balance_filter_hides_paid_and_drafts(admin_client, company, order):
    l1, l2 = add_line(company, order, income=100), add_line(company, order, income=100)
    paid = admin_client.post(INV, body(company, order, [(l1, 100)]), format="json").data
    admin_client.post(f"{INV}{paid['id']}/issue/", {}, format="json")
    open_ = admin_client.post(INV, body(company, order, [(l2, 100)]), format="json").data
    admin_client.post(f"{INV}{open_['id']}/issue/", {}, format="json")
    r = admin_client.post(
        f"{INV}{paid['id']}/payments/",
        {"date": "2026-05-02", "amount": "116.00", "method": "offset"},
        format="json",
    )
    assert r.status_code == 201, r.content
    rows = admin_client.get(INV, {"with_balance": "1"}).data["results"]
    assert [x["id"] for x in rows] == [open_["id"]]
