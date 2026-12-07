from datetime import date, timedelta

import pytest

from apps.core.audit.models import AuditLog
from apps.core.models import Role
from apps.core.tenancy import tenant_context
from apps.core.tests.test_rls import app_role
from apps.finance.tests.helpers import add_line, cur, make_carrier, make_client, make_order, vat
from apps.forwarding.tests.test_parties import client_with_role

pytestmark = pytest.mark.django_db

INV = "/api/finance/invoices/"


def url(pk, suffix=""):
    return f"{INV}{pk}/{suffix}"


def payload(company, order, lines, *, percent="16", **extra):
    return {
        "direction": "out",
        "party": order.client_id,
        "order": order.pk,
        "currency": cur(company).pk,
        "vat_rate": vat(company, percent).pk,
        "items": [
            {"title": f"п{i}", "amount_net": str(a), "line": ln.pk}
            for i, (ln, a) in enumerate(lines)
        ],
        **extra,
    }


def create(api, company, order, lines, **kw):
    r = api.post(INV, payload(company, order, lines, **kw), format="json")
    assert r.status_code == 201, r.content
    return r.data


@pytest.fixture
def order(company):
    return make_order(company)


def test_create_issue_flow(admin_client, company, order):
    line = add_line(company, order, income=1000)
    d = create(admin_client, company, order, [(line, 1000)])
    assert d["status"] == "draft" and d["display_status"] == "draft" and d["number"] == ""
    r = admin_client.post(url(d["id"], "issue/"), {}, format="json")
    assert r.status_code == 200, r.content
    got = admin_client.get(url(d["id"])).data
    assert got["display_status"] == "issued" and got["number"].startswith("СЧ-")
    assert got["totals"] == {"net": "1000.00", "vat": "160.00", "gross": "1160.00"}
    assert got["paid"] == "0.00" and got["balance"] == "1160.00"
    assert got["client"]["name"] and got["order"]["number"] == order.number
    assert got["currency"]["code"] == "KZT" and len(got["items"]) == 1


def test_patch_issued_forbidden_but_light_fields_ok(admin_client, company, order):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)])
    admin_client.post(url(d["id"], "issue/"), {}, format="json")
    r = admin_client.patch(
        url(d["id"]), {"comment": "новый", "due_date": "2027-01-01"}, format="json"
    )
    assert r.status_code == 200 and r.data["comment"] == "новый"
    r = admin_client.patch(url(d["id"]), {"number": "СЧ-1"}, format="json")  # номер не правится
    assert r.status_code == 400 and r.data["code"] == "invoice_not_editable"
    r = admin_client.delete(url(d["id"]))
    assert r.status_code == 400 and r.data["code"] == "invoice_not_editable"


def test_edit_issued_recalculates_and_audits(admin_client, company, order):
    l1 = add_line(company, order, income=100)
    l2 = add_line(company, order, income=50)
    d = create(admin_client, company, order, [(l1, 100)], percent="0")
    number = admin_client.post(url(d["id"], "issue/"), {}, format="json").data["number"]
    r = admin_client.patch(
        url(d["id"]),
        {
            "vat_rate": vat(company, "12").pk,
            "items": [
                {"title": "исправлено", "amount_net": "100", "line": l1.pk},
                {"title": "добавлено", "amount_net": "50", "line": l2.pk},
            ],
        },
        format="json",
    )
    assert r.status_code == 200, r.content
    assert r.data["number"] == number and r.data["status"] == "issued"
    assert r.data["totals"] == {"net": "150.00", "vat": "18.00", "gross": "168.00"}
    assert r.data["balance"] == "168.00"
    with tenant_context(company.id):
        log = AuditLog.objects.filter(
            object_type="finance.invoice", object_id=str(d["id"])
        ).latest("id")
    assert "items" in log.changes and "total_gross" in log.changes


def test_edit_issued_with_payments_only_titles(admin_client, company, order):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)], percent="0")
    admin_client.post(url(d["id"], "issue/"), {}, format="json")
    admin_client.post(
        url(d["id"], "payments/"), {"date": "2026-10-01", "amount": "10", "method": "bank"},
        format="json",
    )
    ok = admin_client.patch(
        url(d["id"]),
        {"items": [{"title": "опечатка исправлена", "amount_net": "100", "line": line.pk}]},
        format="json",
    )
    assert ok.status_code == 200 and ok.data["items"][0]["title"] == "опечатка исправлена"
    bad = admin_client.patch(
        url(d["id"]),
        {"items": [{"title": "x", "amount_net": "90", "line": line.pk}]},
        format="json",
    )
    assert bad.status_code == 400 and bad.data["code"] == "invoice_has_payments"
    assert admin_client.patch(
        url(d["id"]), {"vat_rate": vat(company, "12").pk}, format="json"
    ).data["code"] == "invoice_has_payments"


def test_edit_issued_checks_order_income_cap(admin_client, company, order):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)], percent="0")
    admin_client.post(url(d["id"], "issue/"), {}, format="json")
    r = admin_client.patch(
        url(d["id"]),
        {"items": [{"title": "много", "amount_net": "500", "line": line.pk}]},
        format="json",
    )
    assert r.status_code == 400 and r.data["code"] == "invoice_exceeds_order_income"


def test_draft_edit_and_delete(admin_client, company, order):
    l1 = add_line(company, order, income=100)
    l2 = add_line(company, order, income=50)
    d = create(admin_client, company, order, [(l1, 100)])
    r = admin_client.patch(
        url(d["id"]),
        {"items": [{"title": "новая", "amount_net": "50", "line": l2.pk}]},
        format="json",
    )
    assert r.status_code == 200 and [i["title"] for i in r.data["items"]] == ["новая"]
    assert admin_client.delete(url(d["id"])).status_code == 204
    assert admin_client.get(url(d["id"])).status_code == 404


def test_permissions_matrix(company, order, admin_client):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)])
    admin_client.post(url(d["id"], "issue/"), {}, format="json")
    _, manager = client_with_role(company, "Менеджер")
    _, accountant = client_with_role(company, "Бухгалтер")
    _, observer = client_with_role(company, "Наблюдатель")
    for api in (manager, accountant, observer):
        assert api.get(INV).status_code == 200
    l2 = add_line(company, order, income=5)
    assert manager.post(INV, payload(company, order, [(l2, 5)]), format="json").status_code == 403
    assert observer.post(url(d["id"], "cancel/")).status_code == 403
    assert manager.post(url(d["id"], "cancel/")).status_code == 403
    assert accountant.post(url(d["id"], "cancel/")).status_code == 200


def test_override_requires_right(company, admin_client):
    client = make_client(company, "Лимит", credit_limit=100)
    order = make_order(company, client=client)
    line = add_line(company, order, income=500)
    d = create(admin_client, company, order, [(line, 500)], percent="0")
    r = admin_client.post(url(d["id"], "issue/"), {}, format="json")
    assert r.status_code == 400 and r.data["code"] == "credit_limit_exceeded"
    with tenant_context(company.id):
        Role.objects.create(
            name="Без обхода", permissions=["finance.view", "finance.create", "finance.update"]
        )
    user, api = client_with_role(company, "Без обхода")
    r = api.post(url(d["id"], "issue/"), {"override_reason": "нужно"}, format="json")
    assert r.status_code == 403
    r = admin_client.post(url(d["id"], "issue/"), {"override_reason": "согласовано"}, format="json")
    assert r.status_code == 200


def test_company_isolation(make_company, order, company, admin_client):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)])
    _, _, other = make_company("Other Co")
    assert other.get(INV).data["results"] == []
    for method, suffix in (
        ("get", ""),
        ("post", "issue/"),
        ("post", "cancel/"),
        ("get", "payments/"),
    ):
        assert getattr(other, method)(url(d["id"], suffix)).status_code == 404


def test_amount_overflow_returns_400(admin_client, company, order):
    line = add_line(company, order, income=100)
    body = payload(company, order, [(line, "99999999999999.99")])
    body["items"][0]["amount_net"] = "123456789012345.00"  # 15 знаков: больше max_digits=14
    r = admin_client.post(INV, body, format="json")
    assert r.status_code == 400


def test_filters(admin_client, company):
    order = make_order(company)
    l1, l2, l3 = (add_line(company, order, income=100) for _ in range(3))
    a = create(
        admin_client, company, order, [(l1, 100)], due_date=str(date.today() - timedelta(days=3))
    )
    b = create(admin_client, company, order, [(l2, 100)])
    admin_client.post(url(a["id"], "issue/"), {}, format="json")
    ids = lambda q: {x["id"] for x in admin_client.get(INV + q).data["results"]}  # noqa: E731
    assert ids("?status=overdue") == {a["id"]}
    assert ids("?overdue=true") == {a["id"]}
    assert ids("?status=draft") == {b["id"]}
    assert ids("?direction=in") == set()
    assert ids(f"?client={order.client_id}") == {a["id"], b["id"]}
    assert ids("?date_from=2999-01-01") == set()
    assert admin_client.get(INV + "?status=bogus").status_code == 400
    assert admin_client.get(INV + "?date_from=junk").status_code == 400


def test_payments_endpoint_and_delete(admin_client, company, order):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)], percent="0")
    admin_client.post(url(d["id"], "issue/"), {}, format="json")
    r = admin_client.post(
        url(d["id"], "payments/"),
        {"date": "2026-10-01", "amount": "40", "method": "bank", "payment_ref": "П-1"},
        format="json",
    )
    assert r.status_code == 201, r.content
    pid = r.data["id"]
    assert admin_client.get(url(d["id"])).data["display_status"] in ("partial", "overdue")
    assert admin_client.get(url(d["id"])).data["balance"] == "60.00"
    r = admin_client.post(
        url(d["id"], "payments/"),
        {"date": "2026-10-01", "amount": "61", "method": "bank"},
        format="json",
    )
    assert r.status_code == 400 and r.data["code"] == "payment_exceeds_balance"
    assert len(admin_client.get(url(d["id"], "payments/")).data["results"]) == 1
    assert len(admin_client.get("/api/finance/payments/").data["results"]) == 1
    assert admin_client.delete(f"/api/finance/payments/{pid}/").status_code == 204
    assert admin_client.get(url(d["id"])).data["balance"] == "100.00"


def test_payments_journal_party_order_balance_filters_totals(admin_client, company, order):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)], percent="0")
    admin_client.post(url(d["id"], "issue/"), {}, format="json")
    for day, amount, method in (("2026-10-01", "40", "bank"), ("2026-11-05", "10", "cash")):
        r = admin_client.post(
            url(d["id"], "payments/"),
            {"date": day, "amount": amount, "method": method},
            format="json",
        )
        assert r.status_code == 201, r.content
    jr = "/api/finance/payments/"
    data = admin_client.get(jr).data
    row = data["results"][0]["invoice"]
    assert row["currency"] == "KZT" and row["balance"] == "50.00"
    assert row["party"]["id"] == order.client_id and row["order"]["number"] == order.number
    assert data["totals"]["count"] == 2
    assert data["totals"]["by_currency"] == [{"currency": "KZT", "out": "50.00", "in": "0.00"}]
    only = admin_client.get(jr + "?method=cash&date_from=2026-11-01").data
    assert [p["amount"] for p in only["results"]] == ["10.00"]
    assert only["totals"]["by_currency"][0]["out"] == "10.00"
    assert admin_client.get(jr + "?date_to=2026-10-31").data["totals"]["count"] == 1
    assert len(admin_client.get(jr + "?search=" + order.number).data["results"]) == 2
    assert admin_client.get(jr + "?search=нетТакого").data["results"] == []
    assert admin_client.get(jr + "?method=bogus").status_code == 400


def test_incoming_invoice_requires_forwarding_module(admin_client, company, order, monkeypatch):
    from apps.finance.api import invoices as api

    monkeypatch.setattr(api, "effective_modules", lambda request: {"finance", "logistics"})
    body = payload(company, order, [], percent="0")
    body["direction"] = "in"
    body["party"] = make_carrier(company).pk
    r = admin_client.post(INV, body, format="json")
    assert r.status_code == 400 and r.data.get("code") == "forwarding_required", r.data


def test_audit_written_for_create_issue(admin_client, company, order):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)])
    admin_client.post(url(d["id"], "issue/"), {}, format="json")
    with tenant_context(company.id):
        actions = list(
            AuditLog.objects.filter(object_type__icontains="invoice").values_list(
                "action", flat=True
            )
        )
    assert "create" in actions and "update" in actions


def test_deleting_invoiced_order_line_is_400_not_500(admin_client, company, order):
    line = add_line(company, order, income=100)
    create(admin_client, company, order, [(line, 100)])
    r = admin_client.delete(f"/api/order-lines/{line.pk}/")
    assert r.status_code == 400 and r.data["code"] == "line_invoiced"


def test_query_count_stable(admin_client, company, order, django_assert_max_num_queries):
    for _ in range(12):
        line = add_line(company, order, income=1)
        create(admin_client, company, order, [(line, 1)])
    with django_assert_max_num_queries(14):
        r = admin_client.get(INV + "?page_size=50")
    assert r.status_code == 200 and len(r.data["results"]) == 12


def test_rls_role_flow(admin_client, company, order):
    line = add_line(company, order, income=100)
    d = create(admin_client, company, order, [(line, 100)], percent="0")
    with app_role():
        r = admin_client.post(url(d["id"], "issue/"), {}, format="json")
        assert r.status_code == 200, r.content
        r = admin_client.post(
            url(d["id"], "payments/"),
            {"date": "2026-10-01", "amount": "10", "method": "cash"},
            format="json",
        )
        assert r.status_code == 201, r.content
        assert admin_client.get(INV).data["count"] == 1


def test_search_by_counterparty_invoice_or_order_number(admin_client, company):
    order = make_order(company)
    line = add_line(company, order, income=100)
    a = create(admin_client, company, order, [(line, 100)])
    admin_client.post(url(a["id"], "issue/"), {}, format="json")
    ids = lambda q: {x["id"] for x in admin_client.get(INV + "?search=" + q).data["results"]}  # noqa: E731
    name = order.client.name
    assert ids(name[:3].lower()) == {a["id"]}  # контрагент, по части названия
    assert ids(order.number) == {a["id"]}  # номер заказа
    assert ids("СЧ-") == {a["id"]}  # номер счёта
    assert ids("нет-такого-zzz") == set()
