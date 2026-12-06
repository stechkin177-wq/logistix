"""Акт сверки взаиморасчётов: контекст, шаблон и выдача через общую систему документов."""

from datetime import date

import pytest

from apps.core.tenancy import tenant_context
from apps.documents import catalog, htmlrender
from apps.documents.catalog import context_keys, placeholders
from apps.documents.models import DocumentTemplate, IssuedDocument
from apps.documents.starters import starter_content
from apps.finance.tests.helpers import (
    issue_invoice,
    make_carrier,
    make_client,
    make_order,
    pay_invoice,
)

pytestmark = pytest.mark.django_db

I = "/api/documents/issued/"  # noqa: E741
PERIOD = {"date_from": "2026-04-01", "date_to": "2026-04-30"}


def _client_with_movements(company):
    client = make_client(company, "ТОО Покупатель", bin_iin="123456789012")
    order = make_order(company, client)
    old = issue_invoice(company, order=order, amount="1000", day=date(2026, 3, 10))
    pay_invoice(company, old, "400", day=date(2026, 3, 20))
    inv = issue_invoice(company, order=order, amount="2000", day=date(2026, 4, 5))
    pay_invoice(company, inv, "500", day=date(2026, 4, 20))
    return client


def _issue(admin_client, subject_type, subject_id, **params):
    return admin_client.post(
        I,
        {
            "kind": "reconcile_act",
            "subject_type": subject_type,
            "subject_id": subject_id,
            "params": {**PERIOD, **params},
        },
        format="json",
    )


def test_context_keys_match_catalog(company, admin_client):
    client = _client_with_movements(company)
    r = _issue(admin_client, "forwarding.client", client.pk)
    assert r.status_code == 201, r.content
    with tenant_context(company.id):
        snapshot = IssuedDocument.objects.get(pk=r.json()["id"]).snapshot
    assert context_keys(snapshot) == {p["name"] for p in placeholders("reconcile_act")}


def test_client_act_values_and_download(company, admin_client):
    client = _client_with_movements(company)
    r = _issue(admin_client, "forwarding.client", client.pk)
    assert r.status_code == 201, r.content
    body = r.json()
    assert body["kind"] == "reconcile_act" and body["number"].startswith("АС-")
    assert body["subject_type"] == "forwarding.client" and body["subject_id"] == client.pk
    with tenant_context(company.id):
        ctx = IssuedDocument.objects.get(pk=body["id"]).snapshot
    rec = ctx["reconcile"]
    assert ctx["counterparty"]["name"] == "ТОО Покупатель"
    assert (rec["date_from"], rec["date_to"], rec["currency"]) == (
        "01.04.2026",
        "30.04.2026",
        "KZT",
    )
    assert rec["role"] == "Клиент"
    assert rec["opening"] == "600,00" and rec["closing"] == "2 100,00"
    assert rec["turnover_debit"] == "2 000,00" and rec["turnover_credit"] == "500,00"
    assert "в пользу" in rec["closing_note"] and ctx["company"]["name"] in rec["closing_note"]
    assert [(x["date"], x["debit"], x["credit"], x["balance"]) for x in rec["rows"]] == [
        ("05.04.2026", "2 000,00", "", "2 600,00"),
        ("20.04.2026", "", "500,00", "2 100,00"),
    ]
    assert rec["closing_words"].startswith("две тысячи сто")
    # выдача и скачивание общим механизмом
    page = admin_client.get(f"{I}{body['id']}/download/?format=html")
    assert page.status_code == 200
    html = b"".join(page.streaming_content).decode() if page.streaming else page.content.decode()
    assert "Акт сверки взаиморасчётов" in html and "ТОО Покупатель" in html
    assert "2 100,00" in html and "Счёт № " in html


def test_carrier_act_roles(company, admin_client):
    carrier = make_carrier(company, "ТОО Перевозчик")
    inv = issue_invoice(
        company, direction="in", carrier=carrier, amount="3000", day=date(2026, 4, 2)
    )
    pay_invoice(company, inv, "1000", day=date(2026, 4, 9))
    r = _issue(admin_client, "forwarding.carrier", carrier.pk)
    assert r.status_code == 201, r.content
    with tenant_context(company.id):
        ctx = IssuedDocument.objects.get(pk=r.json()["id"]).snapshot
    rec = ctx["reconcile"]
    assert rec["role"] == "Перевозчик" and rec["closing"] == "2 000,00"
    assert rec["rows"][0]["credit"] == "3 000,00" and rec["rows"][1]["debit"] == "1 000,00"
    assert f"Задолженность {ctx['company']['name']} в пользу контрагента" == rec["closing_note"]


def test_params_are_validated(company, admin_client):
    client = _client_with_movements(company)
    no_period = admin_client.post(
        I,
        {"kind": "reconcile_act", "subject_type": "forwarding.client", "subject_id": client.pk},
        format="json",
    )
    assert no_period.status_code == 400 and no_period.json()["code"] == "params_invalid"
    bad_date = _issue(admin_client, "forwarding.client", client.pk, date_to="30.04.2026")
    assert bad_date.status_code == 400 and bad_date.json()["code"] == "params_invalid"
    reversed_ = _issue(
        admin_client, "forwarding.client", client.pk, date_from="2026-05-01", date_to="2026-04-01"
    )
    assert reversed_.status_code == 400 and reversed_.json()["code"] == "reconcile_period"
    missing = _issue(admin_client, "forwarding.client", 999999)
    assert missing.status_code == 400
    with tenant_context(company.id):  # ни одной записи журнала: ошибка раньше выдачи номера
        assert IssuedDocument.objects.filter(kind="reconcile_act").count() == 0


def test_requires_subject_and_wrong_subject_kind(company, admin_client):
    client = _client_with_movements(company)
    no_subject = admin_client.post(I, {"kind": "reconcile_act", "client": client.pk}, format="json")
    assert no_subject.status_code == 400
    wrong = _issue(admin_client, "forwarding.order", 1)
    assert wrong.status_code == 400


def test_needs_finance_view_permission(company, make_company):
    from rest_framework.test import APIClient

    from apps.core.models import Membership, Role, User

    with tenant_context(company.id):
        member = Membership.objects.filter(company=company).first()
        user = User.objects.create_user(email="doc-only@fixture.kz", password="x-Pass-12345")
        role = Role.objects.create(
            company=company, name="Документы", permissions=["documents.create", "documents.view"]
        )
        Membership.objects.create(user=user, company=company, role=role, is_active=True)
        assert member is not None
    client = make_client(company)
    api = APIClient()
    api.force_authenticate(user)
    r = api.post(
        I,
        {
            "kind": "reconcile_act",
            "subject_type": "forwarding.client",
            "subject_id": client.pk,
            "params": PERIOD,
        },
        format="json",
        HTTP_X_COMPANY=str(company.id),
    )
    assert r.status_code in (403, 400, 404)


def test_starter_template_is_seeded_and_renders(company):
    with tenant_context(company.id):
        tpl = DocumentTemplate.objects.get(kind="reconcile_act", language="ru", is_active=True)
    assert tpl.current_version_id and "reconcile.rows" in tpl.body_html
    for lang in ("ru", "kk"):
        missing: set = set()
        page = htmlrender.build_page(
            starter_content("reconcile_act", lang),
            catalog.sample_context("reconcile_act", lang),
            language=lang,
            missing=missing,
        )
        assert missing == set() and "{{" not in page
    assert "company.stamp_image" in tpl.body_html and "company.signature_image" in tpl.body_html
