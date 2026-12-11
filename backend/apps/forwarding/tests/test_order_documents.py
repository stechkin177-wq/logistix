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
    ids = {x["id"]: x["is_default"] for x in admin_client.get(URL, {"order": order.pk}).data["results"]}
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
    assert admin_client.post(URL, {"order": order.pk, "source": "file", "file": bad}).status_code == 400


def test_template_required_and_unknown_source(admin_client, company):
    order = _order(company)
    assert admin_client.post(URL, {"order": order.pk, "source": "template"}, format="json").status_code == 400
    assert admin_client.post(URL, {"order": order.pk}, format="json").status_code == 400


def test_trip_template_needs_trip(admin_client, company):
    order = _order(company)
    r = _create(admin_client, order, _template(company, "carrier_order"))
    assert r.status_code == 400  # у заказа нет рейса


def test_blank_numbers_do_not_collide(admin_client, company):
    order = _order(company)
    f1 = SimpleUploadedFile("a.pdf", b"1")
    f2 = SimpleUploadedFile("b.pdf", b"2")
    assert admin_client.post(URL, {"order": order.pk, "source": "file", "file": f1}).status_code == 201
    assert admin_client.post(URL, {"order": order.pk, "source": "file", "file": f2}).status_code == 201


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
        f"{URL}{created['id']}/", {"title": "Новое имя", "comment": "c", "date": "2026-04-01"}, format="json"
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
        f"/api/documents/issued/{did}/content/", {"title": "Из редактора", "number": "R-5"}, format="json"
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
    _, manager = client_with_role(company, "Менеджер")  # documents.view + create, без update/delete
    t = _template(company)
    ok = _create(manager, order, t)
    assert ok.status_code == 201, ok.data
    assert manager.get(URL, {"order": order.pk}).status_code == 200
    assert manager.patch(f"{URL}{ok.data['id']}/", {"comment": "x"}, format="json").status_code == 403
    assert manager.delete(f"{URL}{ok.data['id']}/").status_code == 403
    assert manager.post(f"{URL}{ok.data['id']}/regenerate/").status_code == 403
    _, mechanic = client_with_role(company, "Механик")  # без documents.*
    assert mechanic.get(URL, {"order": order.pk}).status_code == 403
    assert _create(mechanic, order, t).status_code == 403
