"""Документы заказа (вкладка «Документы»): создание по шаблону и из файла, права, правка, корзина."""

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import tenant_context
from apps.documents.models import DocumentTemplate, IssuedDocument
from apps.documents.tests.test_services import cargo, make_order
from apps.forwarding.models import Contract
from apps.forwarding.tests.test_parties import client_with_role

pytestmark = pytest.mark.django_db

URL = "/api/order-documents/"


def _template(company, kind="order_request"):
    with tenant_context(company.id):
        return DocumentTemplate.objects.get(kind=kind, language="ru", is_active=True)


def _order(company):
    return make_order(company, consignments=[cargo()])


def _create(api, order, template, **extra):
    body = {"order": order.pk, "source": "template", "template": template.pk, **extra}
    return api.post(URL, body, format="json")


def test_create_from_template_lists_with_issued_document(admin_client, company):
    order = _order(company)
    r = _create(admin_client, order, _template(company), comment="проверка")
    assert r.status_code == 201, r.data
    assert r.data["order"] == order.pk
    assert r.data["document_kind"] == "order_request"
    assert r.data["editable"] is True and r.data["regenerable"] is True
    assert r.data["title"] == "Заявка клиента"  # по умолчанию - название шаблона
    assert r.data["comment"] == "проверка"
    with tenant_context(company.id):
        doc = IssuedDocument.objects.get(pk=r.data["document"])
        assert doc.order_id == order.pk and doc.kind == "order_request"
        assert Contract.objects.filter(order=order).count() == 1
    lst = admin_client.get(URL, {"order": order.pk})
    assert lst.status_code == 200 and lst.data["count"] == 1
    assert lst.data["results"][0]["id"] == r.data["id"]


def test_number_date_status_and_title_from_dialog(admin_client, company):
    order = _order(company)
    with tenant_context(company.id):
        signed = HandbookValue.objects.get(handbook__code="document_status", name="Подписан")
    r = _create(
        admin_client, order, _template(company, "contract"),
        number="Д-77", date="2026-05-01", status=signed.pk, title="Рамочный", valid_until="2026-12-31",
    )  # fmt: skip
    assert r.status_code == 201, r.data
    assert (r.data["number"], r.data["date"], r.data["title"]) == ("Д-77", "2026-05-01", "Рамочный")
    assert r.data["status_name"] == "Подписан" and r.data["valid_until"] == "2026-12-31"
    with tenant_context(company.id):
        doc = IssuedDocument.objects.get(pk=r.data["document"])
        assert doc.number == "Д-77" and str(doc.issue_date) == "2026-05-01"
        assert doc.snapshot["doc"]["number"] == "Д-77"


def test_default_status_is_draft_and_default_flag_replaces_previous(admin_client, company):
    order = _order(company)
    a = _create(admin_client, order, _template(company), is_default=True)
    assert a.data["status_name"] == "Черновик" and a.data["is_default"] is True
    b = _create(admin_client, order, _template(company), is_default=True)
    assert b.status_code == 201, b.data
    assert b.data["is_default"] is True
    ids = {
        x["id"]: x["is_default"] for x in admin_client.get(URL, {"order": order.pk}).data["results"]
    }
    assert ids[a.data["id"]] is False and ids[b.data["id"]] is True


def test_create_from_file_and_download(admin_client, company):
    order = _order(company)
    f = SimpleUploadedFile("scan.pdf", b"%PDF-1.4 test", content_type="application/pdf")
    r = admin_client.post(URL, {"order": order.pk, "source": "file", "file": f, "number": "С-1"})
    assert r.status_code == 201, r.data
    assert r.data["has_file"] is True and r.data["file_name"] == "scan.pdf"
    assert r.data["document"] is None and r.data["number"] == "С-1"
    d = admin_client.get(f"{URL}{r.data['id']}/file/")
    assert d.status_code == 200 and b"".join(d.streaming_content) == b"%PDF-1.4 test"


def test_file_required_and_type_checked(admin_client, company):
    order = _order(company)
    assert admin_client.post(URL, {"order": order.pk, "source": "file"}).status_code == 400
    bad = SimpleUploadedFile("x.exe", b"MZ")
    assert (
        admin_client.post(URL, {"order": order.pk, "source": "file", "file": bad}).status_code
        == 400
    )


def test_template_required_and_unknown_source(admin_client, company):
    order = _order(company)
    assert (
        admin_client.post(URL, {"order": order.pk, "source": "template"}, format="json").status_code
        == 400
    )
    assert admin_client.post(URL, {"order": order.pk}, format="json").status_code == 400


def test_trip_template_needs_trip(admin_client, company):
    order = _order(company)
    r = _create(admin_client, order, _template(company, "carrier_order"))
    assert r.status_code == 400  # у заказа нет рейса


def test_blank_numbers_do_not_collide(admin_client, company):
    order = _order(company)
    f1 = SimpleUploadedFile("a.pdf", b"1")
    f2 = SimpleUploadedFile("b.pdf", b"2")
    assert (
        admin_client.post(URL, {"order": order.pk, "source": "file", "file": f1}).status_code == 201
    )
    assert (
        admin_client.post(URL, {"order": order.pk, "source": "file", "file": f2}).status_code == 201
    )


def test_duplicate_number_for_client_rejected(admin_client, company):
    order = _order(company)
    f1 = SimpleUploadedFile("a.pdf", b"1")
    f2 = SimpleUploadedFile("b.pdf", b"2")
    admin_client.post(URL, {"order": order.pk, "source": "file", "file": f1, "number": "N1"})
    r = admin_client.post(URL, {"order": order.pk, "source": "file", "file": f2, "number": "N1"})
    assert r.status_code == 400 and "number" in r.data


def test_update_attributes_syncs_issued_document(admin_client, company):
    order = _order(company)
    created = _create(admin_client, order, _template(company)).data
    r = admin_client.patch(
        f"{URL}{created['id']}/",
        {"title": "Новое имя", "comment": "c", "date": "2026-04-01"},
        format="json",
    )
    assert r.status_code == 200, r.data
    assert r.data["title"] == "Новое имя" and r.data["date"] == "2026-04-01"
    with tenant_context(company.id):
        doc = IssuedDocument.objects.get(pk=created["document"])
        assert doc.title == "Новое имя" and str(doc.issue_date) == "2026-04-01"


def test_regenerate_resets_manual_edit(admin_client, company):
    order = _order(company)
    created = _create(admin_client, order, _template(company)).data
    did = created["document"]
    content = admin_client.get(f"/api/documents/issued/{did}/content/")
    assert content.status_code == 200, content.data
    put = admin_client.put(
        f"/api/documents/issued/{did}/content/", {"body_html": "<p>руками</p>"}, format="json"
    )
    assert put.status_code == 200 and put.data["manual_edited"] is True
    r = admin_client.post(f"{URL}{created['id']}/regenerate/")
    assert r.status_code == 200, r.data
    again = admin_client.get(f"/api/documents/issued/{did}/content/")
    assert again.data["manual_edited"] is False and "руками" not in again.data["body_html"]


def test_edit_title_in_editor_updates_row(admin_client, company):
    order = _order(company)
    created = _create(admin_client, order, _template(company)).data
    did = created["document"]
    r = admin_client.put(
        f"/api/documents/issued/{did}/content/",
        {"title": "Из редактора", "number": "R-5"},
        format="json",
    )
    assert r.status_code == 200, r.data
    row = admin_client.get(URL, {"order": order.pk}).data["results"][0]
    assert row["title"] == "Из редактора" and row["number"] == "R-5"


def test_delete_goes_to_trash_with_issued_document_and_restores(admin_client, company):
    order = _order(company)
    created = _create(admin_client, order, _template(company)).data
    assert admin_client.delete(f"{URL}{created['id']}/").status_code == 204
    assert admin_client.get(URL, {"order": order.pk}).data["count"] == 0
    with tenant_context(company.id):
        assert not IssuedDocument.objects.filter(pk=created["document"]).exists()
        contract = Contract.all_objects.get(pk=created["id"])
        contract.restore()
        assert IssuedDocument.objects.filter(pk=created["document"]).exists()
    assert admin_client.get(URL, {"order": order.pk}).data["count"] == 1


def test_legacy_issue_gets_row_and_is_hidden_from_party_contracts(admin_client, company):
    order = _order(company)
    r = admin_client.post(
        "/api/documents/issued/", {"kind": "order_request", "order": order.pk}, format="json"
    )
    assert r.status_code == 201, r.data
    rows = admin_client.get(URL, {"order": order.pk}).data["results"]
    assert len(rows) == 1 and rows[0]["document"] == r.data["id"]
    parties = admin_client.get("/api/contracts/", {"client": order.client_id})
    assert parties.status_code == 200 and parties.data["count"] == 0


def test_permissions_by_documents_rights(company):
    order = _order(company)
    _, manager = client_with_role(company, "Менеджер")  # view + create + update, без delete
    t = _template(company)
    ok = _create(manager, order, t)
    assert ok.status_code == 201, ok.data
    assert manager.get(URL, {"order": order.pk}).status_code == 200
    assert (
        manager.patch(f"{URL}{ok.data['id']}/", {"comment": "x"}, format="json").status_code == 200
    )
    assert manager.post(f"{URL}{ok.data['id']}/regenerate/").status_code == 200
    assert manager.delete(f"{URL}{ok.data['id']}/").status_code == 403
    _, viewer = client_with_role(company, "Наблюдатель")  # только documents.view
    assert (
        viewer.patch(f"{URL}{ok.data['id']}/", {"comment": "x"}, format="json").status_code == 403
    )
    assert viewer.post(f"{URL}{ok.data['id']}/regenerate/").status_code == 403
    _, mechanic = client_with_role(company, "Механик")  # без documents.*
    assert mechanic.get(URL, {"order": order.pk}).status_code == 403
    assert _create(mechanic, order, t).status_code == 403


# --- валюта документа ---------------------------------------------------------------------------


def _accounts(company, order):
    from apps.forwarding.models import BankAccount
    from apps.forwarding.requisites import save_account

    with tenant_context(company.id):
        entity = order.legal_entity
        save_account(BankAccount(legal_entity=entity, bank="KZT-банк", iban="KZ1", currency="KZT"))
        save_account(BankAccount(legal_entity=entity, bank="USD-банк", iban="US1", currency="USD"))


def _snapshot(company, doc_id):
    with tenant_context(company.id):
        return IssuedDocument.objects.get(pk=doc_id).snapshot


def test_document_currency_picks_company_account_in_that_currency(admin_client, company):
    order = _order(company)
    _accounts(company, order)
    t = _template(company, "contract")
    usd = _create(admin_client, order, t, currency="USD")
    assert usd.status_code == 201, usd.data
    snap = _snapshot(company, usd.data["document"])
    assert (snap["company"]["bank"], snap["company"]["iban"]) == ("USD-банк", "US1")
    plain = _create(admin_client, order, t)  # валюта не выбрана - счёт по умолчанию, как раньше
    assert _snapshot(company, plain.data["document"])["company"]["bank"] == "KZT-банк"
    eur = _create(admin_client, order, t, currency="EUR")  # счёта в EUR нет - без реквизитов
    snap = _snapshot(company, eur.data["document"])
    assert snap["company"]["bank"] == "" and snap["company"]["iban"] == ""
    assert snap["client"]["bank"] == "" and snap["client"]["iban"] == ""


def test_changing_currency_rebuilds_document(admin_client, company):
    order = _order(company)
    _accounts(company, order)
    r = _create(admin_client, order, _template(company, "contract"))
    assert _snapshot(company, r.data["document"])["company"]["bank"] == "KZT-банк"
    upd = admin_client.patch(f"{URL}{r.data['id']}/", {"currency": "USD"}, format="json")
    assert upd.status_code == 200, upd.data
    assert _snapshot(company, r.data["document"])["company"]["bank"] == "USD-банк"
    # ручная правка не затрагивается, если валюта не менялась
    same = admin_client.patch(
        f"{URL}{r.data['id']}/", {"currency": "USD", "comment": "x"}, format="json"
    )
    assert same.status_code == 200
    regen = admin_client.post(f"{URL}{r.data['id']}/regenerate/")  # валюта строки сохраняется
    assert regen.status_code == 200
    assert _snapshot(company, r.data["document"])["company"]["bank"] == "USD-банк"


def test_currency_check_lists_parties_without_account(admin_client, company):
    order = _order(company)
    _accounts(company, order)
    ok = admin_client.get(f"{URL}currency-check/", {"order": order.pk, "currency": "USD"})
    assert ok.status_code == 200
    # у нашего юрлица счёт в USD есть, у клиента нет
    assert [m["role"] for m in ok.data["missing"]] == ["client"]
    eur = admin_client.get(f"{URL}currency-check/", {"order": order.pk, "currency": "EUR"})
    assert [m["role"] for m in eur.data["missing"]] == ["company", "client"]
    empty = admin_client.get(f"{URL}currency-check/", {"order": order.pk, "currency": ""})
    assert empty.data["missing"] == []


def test_document_currency_converts_order_amounts_by_rate(admin_client, company):
    from apps.finance.tests.p2_helpers import rate

    order = make_order(company, client_rate="450000.00", consignments=[cargo()])
    t = _template(company)  # order_request: блок order.rate / order.currency
    plain = _create(admin_client, order, t)
    assert _snapshot(company, plain.data["document"])["order"]["currency"] == "KZT"
    # курса USD нет: суммы остаются в валюте заказа (ничего не придумываем)
    no_rate = _create(admin_client, order, t, currency="USD")
    snap = _snapshot(company, no_rate.data["document"])["order"]
    assert snap["currency"] == "KZT" and snap["rate"] == "450 000,00"
    check = admin_client.get(f"{URL}currency-check/", {"order": order.pk, "currency": "USD"})
    assert check.data["rate_missing"] is True
    rate(company, "USD", 450)  # 1 USD = 450 KZT
    usd = _create(admin_client, order, t, currency="USD")
    snap = _snapshot(company, usd.data["document"])["order"]
    assert snap["currency"] == "USD" and snap["rate"] == "1 000,00"
    check = admin_client.get(f"{URL}currency-check/", {"order": order.pk, "currency": "USD"})
    assert check.data["rate_missing"] is False


def test_issued_list_can_hide_order_documents_for_party_card(admin_client, company):
    order = _order(company)
    r = _create(admin_client, order, _template(company))
    assert r.status_code == 201, r.data
    client_id = order.client_id
    shown = admin_client.get("/api/documents/issued/", {"client": client_id})
    assert shown.status_code == 200 and shown.data["count"] == 1
    params = {"client": client_id, "without_order_docs": "1"}
    hidden = admin_client.get("/api/documents/issued/", params)
    assert hidden.status_code == 200 and hidden.data["count"] == 0
    # в самом заказе документ по-прежнему виден
    assert admin_client.get(URL, {"order": order.pk}).data["count"] == 1
