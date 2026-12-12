"""API документов: шаблоны, журнал, capabilities, права, изоляция, лимиты."""

import io
from urllib.parse import quote

import pytest
from django.core.cache import cache

from apps.core.audit.models import AuditLog
from apps.core.tenancy import tenant_context
from apps.core.tests.test_rls import app_role
from apps.documents import catalog, gotenberg, pdf
from apps.documents.api.http import PdfDownloadThrottle, PreviewThrottle
from apps.documents.models import DocumentTemplate, IssuedDocument
from apps.documents.tests.test_services import (
    _trip,
    cargo,
    docx_with_text,
    make_order,
)
from apps.finance.tests.helpers import issue_invoice, make_carrier, make_client
from apps.forwarding.tests.test_parties import client_with_role

pytestmark = pytest.mark.django_db

T = "/api/documents/templates/"
I = "/api/documents/issued/"  # noqa: E741
HTML = "text/html; charset=utf-8"


@pytest.fixture(autouse=True)
def _clear_cache():
    cache.clear()


def tid(company, kind="act", language="ru"):
    with tenant_context(company.id):
        return DocumentTemplate.objects.get(kind=kind, language=language, is_active=True).pk


def upload(api, pk, data, name="t.docx"):
    f = io.BytesIO(data)
    f.name = name
    return api.post(f"{T}{pk}/versions/", {"file": f}, format="multipart")


def sources(company):
    """Источники для всех 7 видов: {kind: тело POST}."""
    client = make_client(company)
    order = make_order(company, client, consignments=[cargo()])
    invoice = issue_invoice(company, order=order)
    _, trip = _trip(company, make_carrier(company))
    return {
        "contract": {"client": client.pk},
        "order_request": {"order": order.pk},
        "carrier_order": {"trip": trip.pk},
        "act": {"invoice": invoice.pk},
        "invoice_print": {"invoice": invoice.pk},
        "cmr": {"trip": trip.pk},
        "letter": {
            "letter": {"recipient": "ТОО Ромашка", "subject": "Тема", "body": "Текст письма"},
            "order": order.pk,
        },
    }


# --- шаблоны ----------------------------------------------------------------------------------


def test_templates_list_has_starter_set(admin_client):
    r = admin_client.get(T)
    assert r.status_code == 200
    assert {t["kind"] for t in r.data} == set(catalog.KINDS)
    t = r.data[0]
    assert t["versions_count"] == 1 and t["is_active"] and t["updated_at"]
    assert set(t) == {
        "id", "kind", "name", "language", "is_active", "versions_count", "seals_count", "updated_at"
    }  # fmt: skip


def test_docx_upload_and_download_removed(admin_client, company):
    pk = tid(company)
    assert upload(admin_client, pk, docx_with_text("Акт {{ doc.number }}")).status_code == 405
    assert admin_client.get(f"{T}{pk}/download/").status_code == 404


def test_reset_returns_starter(admin_client, company):
    pk = tid(company)
    admin_client.patch(f"{T}{pk}/", {"body_html": "<p>свой</p>"}, format="json")
    r = admin_client.post(f"{T}{pk}/reset/")
    assert r.status_code == 200
    assert r.data["versions_count"] == 3 and "{{doc.number}}" in r.data["body_html"]
    versions = admin_client.get(f"{T}{pk}/versions/").data
    assert versions[0]["number"] == 3 and versions[0]["is_starter"] and versions[0]["is_current"]


def test_patch_name_and_active_rules(admin_client, company):
    pk = tid(company)
    r = admin_client.patch(f"{T}{pk}/", {"name": "Новое имя"}, format="json")
    assert r.status_code == 200 and r.data["name"] == "Новое имя"
    assert r.data["versions_count"] == 1  # метаданные версию не создают
    r = admin_client.patch(f"{T}{pk}/", {"name": "  "}, format="json")
    assert r.status_code == 400
    r = admin_client.patch(f"{T}{pk}/", {"is_active": False}, format="json")
    assert r.status_code == 200 and r.data["is_active"] is False
    with tenant_context(company.id):
        other = DocumentTemplate.objects.create(
            kind="act", language="ru", name="Второй", is_active=True
        )
    # включение «по умолчанию» снимает флаг с другого шаблона той же пары, а не падает
    r = admin_client.patch(f"{T}{pk}/", {"is_active": True}, format="json")
    assert r.status_code == 200 and r.data["is_active"] is True
    with tenant_context(company.id):
        other.refresh_from_db()
    assert other.is_active is False


def test_placeholders_endpoint(admin_client):
    r = admin_client.get(f"{T}placeholders/?kind=act")
    assert r.status_code == 200
    assert r.data == catalog.placeholder_tree("act", "ru")
    assert [g["key"] for g in r.data["groups"]] == ["doc", "company", "client", "order", "invoice"]
    assert admin_client.get(f"{T}placeholders/?kind=zzz").status_code == 400
    assert admin_client.get(f"{T}placeholders/").status_code == 400


# --- выдача -----------------------------------------------------------------------------------


def test_issue_requires_exactly_one_source(admin_client, company):
    s = sources(company)
    r = admin_client.post(I, {"kind": "act"}, format="json")
    assert r.status_code == 400
    r = admin_client.post(
        I, {"kind": "act", **s["act"], "order": s["letter"]["order"]}, format="json"
    )
    assert r.status_code == 400
    r = admin_client.post(I, {"kind": "contract", **s["act"]}, format="json")
    assert r.status_code == 400
    r = admin_client.post(I, {"kind": "nope"}, format="json")
    assert r.status_code == 400
    r = admin_client.post(I, {"kind": "letter", "client": 1, "letter": {}}, format="json")
    assert r.status_code == 400


def test_issue_each_kind_and_download_html(admin_client, company):
    for kind, body in sources(company).items():
        r = admin_client.post(I, {"kind": kind, **body}, format="json")
        assert r.status_code == 201, (kind, r.content)
        assert r.data["kind"] == kind and r.data["template_version"]["number"] == 1
        assert r.data["format"] == "html" and r.data["template_name"]
        d = admin_client.get(f"{I}{r.data['id']}/download/")
        assert d.status_code == 200 and d["Content-Type"] == HTML
        cd = d["Content-Disposition"]
        assert cd.startswith('attachment; filename="') and "filename*=UTF-8''" in cd
        assert quote(r.data["number"], safe="") in cd and ".html" in cd
        page = d.content.decode()
        assert page.startswith("<!DOCTYPE html>") and "{{" not in page
        assert "<script" not in page
        assert d["Cache-Control"] == "private, no-store"
        assert "default-src 'none'" in d["Content-Security-Policy"]
    r = admin_client.post(
        I,
        {"kind": "letter", "letter": {"recipient": "", "subject": "а", "body": "б"}},
        format="json",
    )
    assert r.status_code == 400 and r.data["code"] == "letter_invalid"


def test_issue_source_not_ready_and_template_missing(admin_client, company):
    carrier_less = _trip(company, None)[1]
    r = admin_client.post(I, {"kind": "carrier_order", "trip": carrier_less.pk}, format="json")
    assert r.status_code == 400 and r.data["code"] == "source_not_ready"
    with tenant_context(company.id):
        DocumentTemplate.objects.filter(kind="contract").update(is_active=False)
    client = make_client(company)
    r = admin_client.post(I, {"kind": "contract", "client": client.pk}, format="json")
    assert r.status_code == 400 and r.data["code"] == "template_missing"


def test_download_pdf_unavailable_is_503_but_html_ok(admin_client, company, settings):
    settings.GOTENBERG_URL = ""
    doc = admin_client.post(
        I, {"kind": "contract", "client": make_client(company).pk}, format="json"
    ).data
    r = admin_client.get(f"{I}{doc['id']}/download/?format=pdf")
    assert r.status_code == 503 and r.data["code"] == "pdf_unavailable"
    assert admin_client.get(f"{I}{doc['id']}/download/?format=html").status_code == 200
    assert admin_client.get(f"{I}{doc['id']}/download/?format=docx").status_code == 400
    assert admin_client.get(f"{I}{doc['id']}/download/?format=odt").status_code == 400


def test_download_pdf_through_gotenberg(admin_client, company, settings, monkeypatch):
    settings.GOTENBERG_URL = "http://gotenberg:3000"
    seen = {}

    def fake(html, page):
        seen.update(html=html, page=page)
        return b"%PDF-fake"

    monkeypatch.setattr(gotenberg, "html_to_pdf", fake)
    doc = admin_client.post(
        I, {"kind": "contract", "client": make_client(company).pk}, format="json"
    ).data
    r = admin_client.get(f"{I}{doc['id']}/download/?format=pdf")
    assert r.status_code == 200 and r["Content-Type"] == "application/pdf"
    assert r.content == b"%PDF-fake"
    assert seen["html"].startswith("<!DOCTYPE html>") and seen["page"]["size"] == "A4"


def test_capabilities_flag(admin_client, settings, monkeypatch):
    monkeypatch.setattr(pdf, "pdf_available", lambda: False)
    settings.GOTENBERG_URL = ""
    caps = admin_client.get("/api/documents/capabilities/").data
    assert caps == {"pdf_available": False, "docx_pdf_available": False}
    settings.GOTENBERG_URL = "http://gotenberg:3000"
    monkeypatch.setattr(pdf, "pdf_available", lambda: True)
    caps = admin_client.get("/api/documents/capabilities/").data
    assert caps == {"pdf_available": True, "docx_pdf_available": True}


def test_issued_has_no_patch_or_delete(admin_client, company):
    d = admin_client.post(
        I, {"kind": "contract", "client": make_client(company).pk}, format="json"
    ).data
    assert admin_client.patch(f"{I}{d['id']}/", {}, format="json").status_code == 405
    assert admin_client.put(f"{I}{d['id']}/", {}, format="json").status_code == 405
    assert admin_client.get(f"{I}{d['id']}/").status_code == 200
    # документ из HTML-шаблона удаляется (в корзину), как и печатная форма счёта
    assert admin_client.delete(f"{I}{d['id']}/").status_code == 204


# --- права ------------------------------------------------------------------------------------


def viewer_cannot_create(api):
    return api.post(T, {"kind": "act", "name": "x"}, format="json").status_code == 403


def test_permissions_matrix(admin_client, company):
    s = sources(company)
    _, manager = client_with_role(company, "Менеджер")
    _, viewer = client_with_role(company, "Наблюдатель")
    _, mechanic = client_with_role(company, "Механик")
    _, dispatcher = client_with_role(company, "Диспетчер")
    pk = tid(company)
    body = {"body_html": "<p>x</p>"}

    # Менеджер: читает, выдаёт и (documents.update) правит документы и шаблоны, но не удаляет;
    # Наблюдатель правки шаблонов не получает
    assert manager.get(T).status_code == 200
    assert manager.post(I, {"kind": "act", **s["act"]}, format="json").status_code == 201
    assert viewer.patch(f"{T}{pk}/", body, format="json").status_code == 403
    assert viewer.post(f"{T}{pk}/reset/").status_code == 403
    assert viewer.patch(f"{T}{pk}/", {"name": "x"}, format="json").status_code == 403
    assert manager.patch(f"{T}{pk}/", {"name": "x"}, format="json").status_code == 200
    # создание шаблона - право documents.create (по контракту), оно у менеджера есть
    assert manager.post(T, {"kind": "act", "name": "x"}, format="json").status_code == 201
    assert viewer_cannot_create(viewer)
    assert manager.delete(f"{T}{pk}/").status_code == 403
    # Наблюдатель: только чтение (включая предпросмотр, чеклист, историю)
    assert viewer.get(T).status_code == 200 and viewer.get(I).status_code == 200
    assert viewer.get("/api/documents/capabilities/").status_code == 200
    assert viewer.get(f"{T}{pk}/").status_code == 200
    assert viewer.post(f"{T}{pk}/preview/", body, format="json").status_code == 200
    assert viewer.get(f"{T}{pk}/checklist/").status_code == 200
    assert viewer.get(f"{T}{pk}/versions/").status_code == 200
    assert viewer.post(f"{T}{pk}/versions/1/restore/").status_code == 403
    assert viewer.post(I, {"kind": "act", **s["act"]}, format="json").status_code == 403
    # Механик: 403 на всё
    for call in (
        lambda: mechanic.get(T),
        lambda: mechanic.get(I),
        lambda: mechanic.get(f"{T}placeholders/?kind=act"),
        lambda: mechanic.get(f"{T}{pk}/"),
        lambda: mechanic.post(f"{T}{pk}/preview/", body, format="json"),
        lambda: mechanic.post(f"{T}preview/", {"kind": "act", **body}, format="json"),
        lambda: mechanic.get("/api/documents/capabilities/"),
        lambda: mechanic.post(I, {"kind": "contract", **s["contract"]}, format="json"),
        lambda: mechanic.patch(f"{T}{pk}/", body, format="json"),
    ):
        assert call().status_code == 403
    # Диспетчер: нет finance.view - нельзя выдать акт и печатную форму счёта
    assert dispatcher.post(I, {"kind": "act", **s["act"]}, format="json").status_code == 403
    assert (
        dispatcher.post(I, {"kind": "invoice_print", **s["act"]}, format="json").status_code == 403
    )
    assert dispatcher.post(I, {"kind": "cmr", **s["cmr"]}, format="json").status_code == 201
    # отключение шаблона - documents.delete (есть только у администратора)
    assert manager.patch(f"{T}{pk}/", {"is_active": False}, format="json").status_code == 403
    assert admin_client.patch(f"{T}{pk}/", {"is_active": False}, format="json").status_code == 200


def test_unauthenticated_is_401(api_client):
    assert api_client.get(T).status_code == 401


# --- изоляция ---------------------------------------------------------------------------------


def test_foreign_company_ids_rejected(admin_client, company, make_company):
    other, _, _ = make_company("Чужая")
    s = sources(other)
    for kind in ("contract", "order_request", "carrier_order", "act", "invoice_print", "cmr"):
        r = admin_client.post(I, {"kind": kind, **s[kind]}, format="json")
        assert r.status_code in (400, 404), (kind, r.status_code)
    r = admin_client.post(I, {"kind": "letter", **s["letter"]}, format="json")
    assert r.status_code in (400, 404)
    with tenant_context(other.id):
        assert IssuedDocument.objects.count() == 0


def test_company_isolation_list_download_template(admin_client, company, make_company):
    other, _, other_api = make_company("Чужая")
    foreign_t = tid(other)
    assert admin_client.get(f"{T}{foreign_t}/").status_code == 404
    assert admin_client.post(f"{T}{foreign_t}/reset/").status_code == 404
    assert admin_client.post(f"{T}{foreign_t}/preview/", {}, format="json").status_code == 404
    assert admin_client.get(f"{T}{foreign_t}/versions/").status_code == 404
    assert admin_client.get(f"{T}{foreign_t}/checklist/").status_code == 404
    assert admin_client.delete(f"{T}{foreign_t}/").status_code == 404
    assert admin_client.patch(f"{T}{foreign_t}/", {"name": "x"}, format="json").status_code == 404
    assert {t["id"] for t in admin_client.get(T).data}.isdisjoint(
        {t["id"] for t in other_api.get(T).data}
    )
    made = other_api.post(
        I, {"kind": "contract", "client": make_client(other).pk}, format="json"
    ).data
    assert admin_client.get(I).data["count"] == 0
    assert admin_client.get(f"{I}{made['id']}/").status_code == 404
    assert admin_client.get(f"{I}{made['id']}/download/").status_code == 404


def test_download_after_order_deleted(admin_client, company):
    order = make_order(company, consignments=[cargo()])
    d = admin_client.post(I, {"kind": "order_request", "order": order.pk}, format="json").data
    with tenant_context(company.id):
        order.delete()
    assert admin_client.get(f"{I}{d['id']}/download/").status_code == 200
    got = admin_client.get(f"{I}{d['id']}/")
    assert got.status_code == 200 and got.data["order"]["number"] == order.number


# --- список -----------------------------------------------------------------------------------


def test_filters_and_search(admin_client, company):
    s = sources(company)
    ids = {}
    for kind in ("contract", "act", "cmr"):
        ids[kind] = admin_client.post(I, {"kind": kind, **s[kind]}, format="json").data
    assert admin_client.get(I).data["count"] == 3
    assert admin_client.get(I + "?kind=act").data["count"] == 1
    assert admin_client.get(I + f"?client={s['contract']['client']}").data["count"] == 2
    assert admin_client.get(I + f"?invoice={s['act']['invoice']}").data["count"] == 1
    assert admin_client.get(I + f"?trip={s['cmr']['trip']}").data["count"] == 1
    assert admin_client.get(I + "?search=" + ids["act"]["number"][:6]).data["count"] == 1
    assert admin_client.get(I + "?date_from=2999-01-01").data["count"] == 0
    assert admin_client.get(I + "?date_to=2000-01-01").data["count"] == 0
    assert admin_client.get(I + "?date_from=2000-01-01&date_to=2999-01-01").data["count"] == 3
    assert admin_client.get(I + "?kind=zzz").status_code == 400
    assert admin_client.get(I + "?date_from=abc").status_code == 400
    assert admin_client.get(I + "?client=abc").status_code == 400
    assert admin_client.get(I + "?page_size=2").data["results"].__len__() == 2


def test_query_count_stable_for_list(admin_client, company, django_assert_max_num_queries):
    client = make_client(company)
    for _ in range(30):
        r = admin_client.post(I, {"kind": "contract", "client": client.pk}, format="json")
        assert r.status_code == 201
    with django_assert_max_num_queries(12):
        r = admin_client.get(I + "?page_size=50")
    assert r.status_code == 200 and len(r.data["results"]) == 30
    with django_assert_max_num_queries(12):
        assert len(admin_client.get(T).data) == 8


# --- аудит, RLS, лимиты -----------------------------------------------------------------------


def test_audit_written_for_issue_and_version(admin_client, company):
    pk = tid(company)
    admin_client.patch(f"{T}{pk}/", {"body_html": "<p>x {{doc.number}}</p>"}, format="json")
    d = admin_client.post(
        I, {"kind": "contract", "client": make_client(company).pk}, format="json"
    ).data
    admin_client.patch(f"{T}{pk}/", {"name": "Другое"}, format="json")
    with tenant_context(company.id):
        rows = list(AuditLog.objects.all())
    assert any(r.action == "create" and r.object_id == str(d["id"]) for r in rows)
    assert any(r.action == "update" and r.object_id == str(pk) for r in rows)
    assert sum(1 for r in rows if r.action == "update" and r.object_id == str(pk)) >= 2


def test_rls_role_flow(admin_client, company):
    pk = tid(company)
    client = make_client(company)
    with app_role():
        r = admin_client.patch(f"{T}{pk}/", {"body_html": "<p>x</p>"}, format="json")
        assert r.status_code == 200, r.content
        r = admin_client.post(T, {"kind": "act", "name": "Ещё акт"}, format="json")
        assert r.status_code == 201, r.content
        assert admin_client.post(f"{T}{pk}/preview/", {}, format="json").status_code == 200
        r = admin_client.post(I, {"kind": "contract", "client": client.pk}, format="json")
        assert r.status_code == 201, r.content
        assert admin_client.get(f"{I}{r.data['id']}/download/").status_code == 200
        assert admin_client.post(f"{T}{pk}/reset/").status_code == 200
        assert admin_client.get(I).data["count"] == 1


def test_preview_throttled_per_company(admin_client, company, make_company, monkeypatch):
    monkeypatch.setitem(PreviewThrottle.THROTTLE_RATES, "document_preview", "2/min")
    pk = tid(company)
    url = f"{T}{pk}/preview/"
    assert admin_client.post(url, {}, format="json").status_code == 200
    assert admin_client.post(url, {}, format="json").status_code == 200
    r = admin_client.post(url, {}, format="json")
    assert r.status_code == 429 and r.data["code"] == "throttled"
    other, _, other_api = make_company("Другая")
    assert other_api.post(f"{T}{tid(other)}/preview/", {}, format="json").status_code == 200


def test_pdf_download_throttled_per_company(admin_client, company, monkeypatch, settings):
    monkeypatch.setitem(PdfDownloadThrottle.THROTTLE_RATES, "document_pdf", "2/min")
    settings.GOTENBERG_URL = "http://gotenberg:3000"
    monkeypatch.setattr(gotenberg, "html_to_pdf", lambda html, page: b"%PDF")
    d = admin_client.post(
        I, {"kind": "contract", "client": make_client(company).pk}, format="json"
    ).data
    url = f"{I}{d['id']}/download/"
    assert admin_client.get(url + "?format=pdf").status_code == 200
    assert admin_client.get(url + "?format=pdf").status_code == 200
    assert admin_client.get(url + "?format=pdf").status_code == 429
    assert admin_client.get(url).status_code == 200  # html не ограничивается


@pytest.mark.parametrize("value", ["off", "no", "f", "FALSE", "0", False, "n", "False"])
def test_disable_requires_delete_for_any_falsy_spelling(company, admin_client, value):
    from apps.core.models import Role

    _, api = client_with_role(company, "Менеджер")
    with tenant_context(company.id):
        role = Role.objects.get(name="Менеджер")
        role.permissions = [*role.permissions, "documents.update"]
        role.save()
    pk = tid(company)
    assert api.patch(f"{T}{pk}/", {"is_active": value}, format="json").status_code == 403
    assert api.patch(f"{T}{pk}/", {"name": "ок"}, format="json").status_code == 200
    assert api.patch(f"{T}{pk}/", {"is_active": "maybe"}, format="json").status_code == 400
    assert admin_client.patch(f"{T}{pk}/", {"is_active": value}, format="json").status_code == 200
    # шаблон уже не по умолчанию: полный черновик редактора с is_active=false - обычная правка
    r = api.patch(f"{T}{pk}/", {"is_active": value, "body_html": "<p>x</p>"}, format="json")
    assert r.status_code == 200


@pytest.mark.parametrize("kind", [{"a": 1}, [1], 5, "zzz", None])
def test_issue_invalid_kind_is_400_not_500(admin_client, kind):
    r = admin_client.post(I, {"kind": kind}, format="json")
    assert r.status_code == 400 and r.data["code"] == "kind_invalid"
