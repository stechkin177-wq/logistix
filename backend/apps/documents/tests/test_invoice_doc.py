"""Печатная форма счёта как редактируемый документ: правка, ревизии, расхождение."""

from datetime import date

import pytest
from django.core.cache import cache

from apps.core.tenancy import tenant_context
from apps.documents import invoice_doc
from apps.documents.models import IssuedDocument
from apps.documents.tests.test_api import sources
from apps.documents.tests.test_services import cargo, make_order
from apps.finance.models import Invoice
from apps.finance.tests.helpers import issue_invoice, make_client
from apps.forwarding.models import Contract
from apps.forwarding.tests.test_parties import client_with_role

pytestmark = pytest.mark.django_db

I = "/api/documents/issued/"  # noqa: E741


@pytest.fixture(autouse=True)
def _clear_cache():
    cache.clear()


def _invoice(company):
    client = make_client(company)
    order = make_order(company, client, consignments=[cargo()])
    return issue_invoice(company, order=order)


def _open(api, invoice):
    r = api.post(f"{I}for-invoice/", {"invoice": invoice.pk}, format="json")
    assert r.status_code in (200, 201), r.data
    return r


def test_for_invoice_creates_once_and_reuses(admin_client, company):
    inv = _invoice(company)
    first = _open(admin_client, inv)
    assert first.status_code == 201 and first.data["created"] is True
    again = _open(admin_client, inv)
    assert again.status_code == 200 and again.data["id"] == first.data["id"]
    assert again.data["created"] is False
    with tenant_context(company.id):
        assert IssuedDocument.objects.filter(kind="invoice_print", invoice_id=inv.pk).count() == 1


def test_content_has_rendered_text_and_first_revision(admin_client, company):
    inv = _invoice(company)
    doc_id = _open(admin_client, inv).data["id"]
    r = admin_client.get(f"{I}{doc_id}/content/")
    assert r.status_code == 200
    assert inv.number in r.data["body_html"] and "{{" not in r.data["body_html"]
    assert r.data["manual_edited"] is False and r.data["stale"] is False
    assert r.data["title"].startswith("Счёт №")
    revs = admin_client.get(f"{I}{doc_id}/revisions/")
    assert [x["kind"] for x in revs.data] == ["created"]


def test_edit_marks_manual_and_writes_revision(admin_client, company):
    inv = _invoice(company)
    doc_id = _open(admin_client, inv).data["id"]
    body = admin_client.get(f"{I}{doc_id}/content/").data["body_html"]
    r = admin_client.put(
        f"{I}{doc_id}/content/",
        {
            "title": "Мой счёт",
            "body_html": body + "<p>Особые условия</p>",
            "css": "p { color: red }",
        },
        format="json",
    )
    assert r.status_code == 200, r.data
    assert r.data["manual_edited"] is True and r.data["title"] == "Мой счёт"
    assert "Особые условия" in r.data["body_html"] and r.data["css"] == "p { color: red }"
    revs = admin_client.get(f"{I}{doc_id}/revisions/").data
    assert [x["kind"] for x in revs] == ["edited", "created"]
    # файл собирается из правленого текста
    html = admin_client.get(f"{I}{doc_id}/download/?format=html")
    assert "Особые условия" in html.content.decode() and "color: red" in html.content.decode()


def test_empty_title_and_script_rejected(admin_client, company):
    doc_id = _open(admin_client, _invoice(company)).data["id"]
    assert (
        admin_client.put(f"{I}{doc_id}/content/", {"title": " "}, format="json").status_code == 400
    )
    r = admin_client.put(
        f"{I}{doc_id}/content/", {"body_html": "<p>x</p><script>alert(1)</script>"}, format="json"
    )
    assert r.status_code == 200 and "script" not in r.data["body_html"]


def test_unedited_document_follows_invoice_edited_one_does_not(admin_client, company):
    inv = _invoice(company)
    doc_id = _open(admin_client, inv).data["id"]
    with tenant_context(company.id):
        Invoice.objects.filter(pk=inv.pk).update(comment="Новая оговорка", total_gross=1)
    # нетронутый документ пересобирается при следующем открытии
    again = _open(admin_client, inv)
    assert again.data["id"] == doc_id and again.data["stale"] is False
    revs = admin_client.get(f"{I}{doc_id}/revisions/").data
    assert revs[0]["kind"] == "regenerated"
    # правленый руками - не пересобирается, но помечен как расходящийся
    admin_client.put(f"{I}{doc_id}/content/", {"body_html": "<p>Вручную</p>"}, format="json")
    with tenant_context(company.id):
        Invoice.objects.filter(pk=inv.pk).update(comment="Ещё одна правка счёта")
    state = _open(admin_client, inv)
    assert state.data["manual_edited"] is True and state.data["stale"] is True
    content = admin_client.get(f"{I}{doc_id}/content/").data
    assert "Вручную" in content["body_html"] and content["stale"] is True
    # «Из счёта»: текст пересобран, прежний остаётся в истории и возвращается
    back = admin_client.post(f"{I}{doc_id}/reset/", format="json")
    assert back.status_code == 200 and back.data["manual_edited"] is False
    assert back.data["stale"] is False and "Вручную" not in back.data["body_html"]
    revs = admin_client.get(f"{I}{doc_id}/revisions/").data
    manual = next(r for r in revs if "Вручную" in r["body_html"])
    restored = admin_client.post(
        f"{I}{doc_id}/revisions/{manual['number']}/restore/", format="json"
    )
    assert restored.status_code == 200 and "Вручную" in restored.data["body_html"]
    assert restored.data["manual_edited"] is True


def test_document_follows_party_requisites(admin_client, company):
    inv = _invoice(company)
    doc_id = _open(admin_client, inv).data["id"]
    with tenant_context(company.id):
        inv.client.name = "ТОО Новое имя"
        inv.client.save()
    again = _open(admin_client, inv)
    assert again.data["id"] == doc_id and again.data["stale"] is False
    body = admin_client.get(f"{I}{doc_id}/content/").data["body_html"]
    assert "Новое имя" in body
    before = len(admin_client.get(f"{I}{doc_id}/revisions/").data)
    _open(admin_client, inv)  # ничего не менялось: лишней версии нет
    assert len(admin_client.get(f"{I}{doc_id}/revisions/").data) == before


def test_preview_uses_draft_without_saving(admin_client, company):
    doc_id = _open(admin_client, _invoice(company)).data["id"]
    r = admin_client.post(f"{I}{doc_id}/preview/", {"body_html": "<p>Черновик</p>"}, format="json")
    assert r.status_code == 200 and "Черновик" in r.data["html"]
    assert "Черновик" not in admin_client.get(f"{I}{doc_id}/content/").data["body_html"]


def test_delete_goes_to_trash_and_next_open_creates_new(admin_client, company):
    inv = _invoice(company)
    doc_id = _open(admin_client, inv).data["id"]
    assert admin_client.delete(f"{I}{doc_id}/").status_code == 204
    assert admin_client.get(f"{I}{doc_id}/").status_code == 404
    trash = admin_client.get("/api/trash/?code=documents")
    assert trash.status_code == 200 and trash.data["counts"]["documents"] == 1
    fresh = _open(admin_client, inv)
    assert fresh.data["created"] is True and fresh.data["id"] != doc_id
    restored = admin_client.post(f"/api/trash/documents/{doc_id}/restore/")
    assert restored.status_code == 200


def test_other_html_kinds_are_editable_too(admin_client, company):
    """Документы заказа из любого HTML-шаблона правятся и удаляются так же, как печатная форма счёта."""
    inv = _invoice(company)
    r = admin_client.post(I, {"kind": "act", "invoice": inv.pk}, format="json")
    assert r.status_code == 201
    put = admin_client.put(f"{I}{r.data['id']}/content/", {"title": "x"}, format="json")
    assert put.status_code == 200 and put.data["title"] == "x"
    assert admin_client.delete(f"{I}{r.data['id']}/").status_code == 204


def test_permissions(admin_client, company):
    inv = _invoice(company)
    doc_id = _open(admin_client, inv).data["id"]
    _, manager = client_with_role(company, "Менеджер")  # есть documents.create, нет finance.update
    _, dispatcher = client_with_role(company, "Диспетчер")  # нет finance.view
    assert manager.get(f"{I}{doc_id}/content/").status_code == 200
    assert (
        manager.put(f"{I}{doc_id}/content/", {"title": "Правка"}, format="json").status_code == 200
    )
    assert manager.delete(f"{I}{doc_id}/").status_code == 403  # удаление - documents.delete
    assert dispatcher.get(f"{I}{doc_id}/content/").status_code == 404  # счёт не его: не виден
    assert (
        dispatcher.post(f"{I}for-invoice/", {"invoice": inv.pk}, format="json").status_code == 403
    )


def test_status_of_legacy_document_uses_updated_at(admin_client, company):
    inv = _invoice(company)
    with tenant_context(company.id):
        from apps.documents.services import issue_document

        doc = issue_document("invoice_print", user=None, invoice=inv)
        assert doc.source_fingerprint == ""
        assert (
            invoice_doc.status_of(IssuedDocument.objects.get(pk=doc.pk))["manual_edited"] is False
        )


def test_legacy_docx_document_goes_to_trash_too(admin_client, company):
    r = admin_client.post(I, {"kind": "contract", "client": make_client(company).pk}, format="json")
    doc_id = r.data["id"]
    assert r.data["party"] == r.data["client"]["name"]
    with tenant_context(company.pk):
        version = IssuedDocument.objects.get(pk=doc_id).template_version
        type(version).objects.filter(pk=version.pk).update(format="docx", content=b"x")
    assert admin_client.delete(f"{I}{doc_id}/").status_code == 204
    entry = admin_client.get("/api/trash/?code=documents").data["results"][0]
    assert entry["label"].startswith("Договор")
    assert admin_client.post(f"/api/trash/documents/{doc_id}/restore/").status_code == 200
    assert admin_client.get(f"{I}{doc_id}/").status_code == 200


def test_party_contract_survives_trashed_print_form(admin_client, company):
    """Документ договора в корзине: сам договор остаётся, но печатной формы у него нет."""
    client = make_client(company)
    doc_id = admin_client.post(I, {"kind": "contract", "client": client.pk}, format="json").data[
        "id"
    ]
    with tenant_context(company.pk):
        contract, _ = Contract.objects.get_or_create(
            document_id=doc_id,
            defaults={"client": client, "number": "Т-1", "date": date(2026, 11, 2)},
        )
    url = f"/api/contracts/{contract.pk}/"
    assert admin_client.get(url).data["document"] == doc_id
    assert admin_client.delete(f"{I}{doc_id}/").status_code == 204
    data = admin_client.get(url).data
    assert data["document"] is None and data["editable"] is False
    admin_client.post(f"/api/trash/documents/{doc_id}/restore/")
    assert admin_client.get(url).data["document"] == doc_id


def test_restore_brings_back_order_document_row(admin_client, company):
    client = make_client(company)
    order = make_order(company, client)
    doc_id = admin_client.post(I, {"kind": "contract", "client": client.pk}, format="json").data[
        "id"
    ]
    with tenant_context(company.pk):
        row = Contract.objects.create(
            client=client, order=order, document_id=doc_id, number="З-9", date=date(2026, 11, 2)
        )
    admin_client.delete(f"{I}{doc_id}/")
    with tenant_context(company.pk):
        assert not Contract.objects.filter(pk=row.pk).exists()
    admin_client.post(f"/api/trash/documents/{doc_id}/restore/")
    with tenant_context(company.pk):
        assert Contract.objects.filter(pk=row.pk).exists()


def test_party_of_trip_documents(admin_client, company):
    """Журнал показывает вторую сторону: у CMR - клиенты заказов рейса, у письма - адресата."""
    s = sources(company)
    r = admin_client.post(I, {"kind": "cmr", **s["cmr"]}, format="json")
    assert r.status_code == 201, r.data
    letter = {"recipient": "ТОО Адресат", "subject": "Т", "body": "Текст"}
    admin_client.post(I, {"kind": "letter", "letter": letter}, format="json")
    parties = {d["kind"]: d["party"] for d in admin_client.get(I).data["results"]}
    assert parties == {"cmr": "ТОО Клиент", "letter": "ТОО Адресат"}
