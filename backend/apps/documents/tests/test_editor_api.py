"""API редактора HTML-шаблонов: создание, правка и версии, откат, предпросмотр, чеклист,
печати, удаление, выдача с выбором шаблона и печатей."""

import io

import pytest
from django.core.cache import cache

from apps.core.audit.models import AuditLog
from apps.core.tenancy import tenant_context
from apps.core.tests.test_rls import app_role
from apps.documents import catalog, gotenberg
from apps.documents.models import (
    DocumentTemplate,
    DocumentTemplateVersion,
    IssuedDocument,
    TemplateSeal,
)
from apps.documents.sanitize import MAX_HTML_BYTES
from apps.documents.starters import starter_content
from apps.documents.tests.test_api import sources, tid
from apps.finance.tests.helpers import make_client
from apps.forwarding.tests.test_parties import client_with_role

pytestmark = pytest.mark.django_db

T = "/api/documents/templates/"
I = "/api/documents/issued/"  # noqa: E741
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 24
FULL_KEYS = {
    "id", "kind", "name", "language", "is_active", "versions_count", "seals_count", "updated_at",
    "body_html", "header_html", "footer_html", "css", "page", "seals",
}  # fmt: skip


@pytest.fixture(autouse=True)
def _clear_cache():
    cache.clear()


def seal_file(data=PNG, name="seal.png"):
    f = io.BytesIO(data)
    f.name = name
    return f


def add_seal(api, pk, data=PNG, **fields):
    body = {"file": seal_file(data), "name": "Печать", "x_mm": "120", "y_mm": "240",
            "width_mm": "40", **fields}  # fmt: skip
    return api.post(f"{T}{pk}/seals/", body, format="multipart")


# --- карточка, создание -----------------------------------------------------------------------


def test_retrieve_has_full_content(admin_client, company):
    r = admin_client.get(f"{T}{tid(company)}/")
    assert r.status_code == 200 and set(r.data) == FULL_KEYS
    assert r.data["body_html"] == starter_content("act", "ru")["body_html"]
    assert r.data["page"] == {
        "size": "A4", "landscape": False, "margin_top_mm": 20.0, "margin_right_mm": 15.0,
        "margin_bottom_mm": 20.0, "margin_left_mm": 20.0,
    }  # fmt: skip
    assert r.data["seals"] == []


def test_create_from_starter(admin_client, company):
    r = admin_client.post(T, {"kind": "cmr", "name": "Мой CMR", "language": "kk"}, format="json")
    assert r.status_code == 201, r.content
    assert set(r.data) == FULL_KEYS and r.data["language"] == "kk"
    assert r.data["body_html"] == starter_content("cmr", "kk")["body_html"]
    assert r.data["is_active"] is True  # казахского CMR ещё не было - стал по умолчанию
    assert r.data["versions_count"] == 1
    again = admin_client.post(T, {"kind": "cmr", "name": "Второй"}, format="json")
    assert again.status_code == 201 and again.data["language"] == "ru"
    assert again.data["is_active"] is False  # русский по умолчанию уже есть
    assert admin_client.post(T, {"kind": "zzz", "name": "x"}, format="json").status_code == 400
    assert admin_client.post(T, {"kind": "cmr", "language": "en"}, format="json").status_code == 400
    named = admin_client.post(T, {"kind": "act"}, format="json")
    assert named.status_code == 201 and named.data["name"] == "Акт выполненных работ"


# --- правка, версии, откат ----------------------------------------------------------------------


def test_patch_content_creates_version_and_sanitizes(admin_client, company):
    pk = tid(company)
    r = admin_client.patch(
        f"{T}{pk}/",
        {
            "body_html": '<p onclick="x()">Акт {{doc.number}}</p><script>alert(1)</script>',
            "header_html": None,
            "css": ".a { color: red }",
            "page": {"size": "A5", "landscape": True, "margin_top_mm": 10},
        },
        format="json",
    )
    assert r.status_code == 200, r.content
    assert r.data["body_html"] == "<p>Акт {{doc.number}}</p>"
    assert r.data["header_html"] == "" and r.data["css"] == ".a { color: red }"
    assert r.data["page"]["size"] == "A5" and r.data["page"]["landscape"] is True
    assert r.data["page"]["margin_top_mm"] == 10 and r.data["page"]["margin_left_mm"] == 20
    assert r.data["versions_count"] == 2
    versions = admin_client.get(f"{T}{pk}/versions/").data
    assert [v["number"] for v in versions] == [2, 1]
    assert set(versions[0]) == {
        "id", "number", "created_at", "created_by", "is_starter", "is_current", "summary", "format"
    }  # fmt: skip
    assert versions[0]["is_current"] and not versions[1]["is_current"]
    assert versions[0]["created_by"]["id"] and "текст документа" in versions[0]["summary"]
    assert versions[1]["is_starter"] and versions[0]["format"] == "html"
    with tenant_context(company.id):
        v2 = DocumentTemplateVersion.objects.get(template_id=pk, number=2)
    assert v2.snapshot["body_html"] == "<p>Акт {{doc.number}}</p>"
    assert v2.snapshot["page"]["size"] == "A5" and len(v2.sha256) == 64
    # повтор того же содержимого - без новой версии
    same = admin_client.patch(f"{T}{pk}/", {"body_html": r.data["body_html"]}, format="json")
    assert same.data["versions_count"] == 2


def test_patch_validation_errors(admin_client, company):
    pk = tid(company)
    big = admin_client.patch(f"{T}{pk}/", {"body_html": "я" * MAX_HTML_BYTES}, format="json")
    assert big.status_code == 400 and big.data["code"] == "template_too_large"
    assert "КБ" in big.data["detail"]
    css = admin_client.patch(f"{T}{pk}/", {"css": "@import 'x.css';"}, format="json")
    assert css.status_code == 400 and css.data["code"] == "css_invalid"
    page = admin_client.patch(f"{T}{pk}/", {"page": {"size": "A3"}}, format="json")
    assert page.status_code == 400
    margin = admin_client.patch(f"{T}{pk}/", {"page": {"margin_top_mm": 500}}, format="json")
    assert margin.status_code == 400
    assert admin_client.get(f"{T}{pk}/").data["versions_count"] == 1


def test_patch_kind_and_language_move_default(admin_client, company):
    pk = tid(company, "act")
    r = admin_client.patch(f"{T}{pk}/", {"language": "kk"}, format="json")
    assert r.status_code == 200 and r.data["language"] == "kk" and r.data["is_active"]
    created = admin_client.post(T, {"kind": "act", "language": "ru"}, format="json").data
    assert created["is_active"] is True
    moved = admin_client.patch(f"{T}{created['id']}/", {"language": "kk"}, format="json")
    assert moved.data["is_active"] is False  # у казахской пары уже есть шаблон по умолчанию
    taken = admin_client.patch(
        f"{T}{created['id']}/", {"is_active": True, "kind": "cmr"}, format="json"
    )
    assert taken.status_code == 200 and taken.data["kind"] == "cmr" and taken.data["is_active"]
    with tenant_context(company.id):
        assert DocumentTemplate.objects.filter(kind="cmr", language="kk", is_active=True).count()
        assert not DocumentTemplate.objects.get(pk=tid(company, "cmr")).language == "kk"


def test_restore_version_and_reset(admin_client, company):
    pk = tid(company)
    admin_client.patch(f"{T}{pk}/", {"body_html": "<p>v2</p>", "css": ".v2{}"}, format="json")
    admin_client.patch(f"{T}{pk}/", {"body_html": "<p>v3</p>"}, format="json")
    r = admin_client.post(f"{T}{pk}/versions/2/restore/")
    assert r.status_code == 200 and r.data["body_html"] == "<p>v2</p>"
    assert r.data["css"] == ".v2{}" and r.data["versions_count"] == 4
    versions = admin_client.get(f"{T}{pk}/versions/").data
    assert versions[0]["summary"] == "Возврат к версии 2" and versions[0]["is_current"]
    assert admin_client.post(f"{T}{pk}/versions/99/restore/").status_code == 404
    r = admin_client.post(f"{T}{pk}/reset/")
    assert r.data["body_html"] == starter_content("act", "ru")["body_html"]
    assert r.data["versions_count"] == 5


def test_restore_legacy_docx_version_rejected(admin_client, company):
    from apps.documents import services
    from apps.documents.tests.test_services import docx_with_text
    from apps.finance.tests.helpers import first_user

    pk = tid(company)
    with tenant_context(company.id):
        services.upload_version(
            DocumentTemplate.objects.get(pk=pk), docx_with_text("x"), first_user(company)
        )
    versions = admin_client.get(f"{T}{pk}/versions/").data
    assert versions[0]["format"] == "docx"
    r = admin_client.post(f"{T}{pk}/versions/2/restore/")
    assert r.status_code == 400 and r.data["code"] == "version_legacy"
    assert admin_client.post(f"{T}{pk}/versions/1/restore/").status_code == 200


# --- предпросмотр и PDF шаблона ---------------------------------------------------------------


def test_preview_saved_and_unsaved(admin_client, company):
    pk = tid(company)
    r = admin_client.post(f"{T}{pk}/preview/", {}, format="json")
    assert r.status_code == 200 and set(r.data) == {"html", "missing"}
    assert r.data["html"].startswith("<!DOCTYPE html>") and r.data["missing"] == []
    assert "СЧ-2026-0100" in r.data["html"]  # тестовые данные catalog.sample_context
    body = {
        "body_html": "<p>{{client.name}} {{client.typo}}</p><script>x</script>",
        "page": {"size": "Letter"},
        "language": "kk",
    }
    r = admin_client.post(f"{T}{pk}/preview/", body, format="json")
    assert 'ЖШС "Мысал"' in r.data["html"] and "<script>x" not in r.data["html"]
    assert r.data["missing"] == ["client.typo"] and "size: Letter" in r.data["html"]
    # сохранённое не изменилось
    assert admin_client.get(f"{T}{pk}/").data["versions_count"] == 1
    # новый несохранённый шаблон: kind обязателен
    r = admin_client.post(f"{T}preview/", {"kind": "cmr", "body_html": "<p>{{trip.number}}</p>"},
                          format="json")  # fmt: skip
    assert r.status_code == 200 and "Р-2026-0017" in r.data["html"]
    assert admin_client.post(f"{T}preview/", {"body_html": "x"}, format="json").status_code == 400
    big = admin_client.post(f"{T}{pk}/preview/", {"body_html": "я" * MAX_HTML_BYTES}, format="json")
    assert big.status_code == 400


def test_template_pdf(admin_client, company, settings, monkeypatch):
    pk = tid(company)
    settings.GOTENBERG_URL = ""
    r = admin_client.post(f"{T}{pk}/pdf/", {}, format="json")
    assert r.status_code == 503 and r.data["code"] == "pdf_unavailable"
    settings.GOTENBERG_URL = "http://gotenberg:3000"
    monkeypatch.setattr(
        gotenberg, "html_to_pdf", lambda html, page: b"%PDF-" + page["size"].encode()
    )
    r = admin_client.post(f"{T}{pk}/pdf/", {"page": {"size": "A5"}}, format="json")
    assert r.status_code == 200 and r.content == b"%PDF-A5"
    assert r["Content-Type"] == "application/pdf"
    r = admin_client.post(f"{T}pdf/", {"kind": "letter"}, format="json")
    assert r.status_code == 200 and r.content == b"%PDF-A4"
    # то же через предпросмотр с ?format=pdf
    r = admin_client.post(f"{T}{pk}/preview/?format=pdf", {"page": {"size": "A5"}}, format="json")
    assert r.status_code == 200 and r.content == b"%PDF-A5"
    r = admin_client.post(f"{T}preview/?format=pdf", {"kind": "letter"}, format="json")
    assert r.status_code == 200 and r.content == b"%PDF-A4"


# --- чеклист ----------------------------------------------------------------------------------


def test_checklist_saved_and_unsaved(admin_client, company):
    r = admin_client.get(f"{T}{tid(company, 'cmr')}/checklist/")
    assert r.status_code == 200
    assert r.data["ok_count"] == r.data["total"] == len(r.data["items"]) == 4
    item = r.data["items"][0]
    assert set(item) == {"key", "title", "hint", "ok", "insert"} and item["ok"]
    r = admin_client.post(
        f"{T}checklist/",
        {"kind": "cmr", "body_html": "<p>{{carrier.name}}</p>",
         "header_html": '<table><tr data-repeat="trip.consignments"><td>{{name}}</td></tr>'
                        "</table>"},
        format="json",
    )  # fmt: skip
    assert r.status_code == 200
    ok = {i["key"]: i["ok"] for i in r.data["items"]}
    assert ok == {"sender": False, "consignee": False, "cargo": True, "carrier": True}
    sender = next(i for i in r.data["items"] if i["key"] == "sender")
    assert sender["insert"] == "{{trip.sender.name}}"
    assert r.data["ok_count"] == 2
    r = admin_client.post(f"{T}checklist/", {"kind": "act", "body_html": "<p>____ / ____</p>"},
                          format="json")  # fmt: skip
    signatures = next(i for i in r.data["items"] if i["key"] == "signatures")
    assert signatures["ok"] and signatures["insert"] is None
    assert admin_client.post(f"{T}checklist/", {"kind": "x"}, format="json").status_code == 400


# --- печати -----------------------------------------------------------------------------------


def test_seal_upload_patch_image_delete(admin_client, company):
    pk = tid(company)
    r = add_seal(admin_client, pk)
    assert r.status_code == 201, r.content
    seal = r.data
    assert set(seal) == {"id", "name", "x_mm", "y_mm", "width_mm", "enabled_default",
                         "content_type"}  # fmt: skip
    assert seal["content_type"] == "image/png" and seal["x_mm"] == 120
    assert seal["enabled_default"] is True  # по умолчанию включена
    t = admin_client.get(f"{T}{pk}/").data
    assert t["seals"] == [seal] and t["versions_count"] == 2
    img = admin_client.get(f"{T}{pk}/seals/{seal['id']}/image/")
    assert img.status_code == 200 and img.content == PNG and img["Content-Type"] == "image/png"
    p = admin_client.patch(f"{T}{pk}/seals/{seal['id']}/", {"x_mm": 10, "enabled_default": False},
                           format="json")  # fmt: skip
    assert p.status_code == 200 and p.data["x_mm"] == 10 and p.data["enabled_default"] is False
    assert admin_client.get(f"{T}{pk}/").data["versions_count"] == 3
    bad = admin_client.patch(f"{T}{pk}/seals/{seal['id']}/", {"width_mm": 0}, format="json")
    assert bad.status_code == 400
    # предпросмотр: печать выключена по умолчанию - нет; явно включена - есть
    html = admin_client.post(f"{T}{pk}/preview/", {}, format="json").data["html"]
    assert 'class="stamp"' not in html
    html = admin_client.post(f"{T}{pk}/preview/", {"seals": [seal["id"]]}, format="json").data[
        "html"
    ]
    assert 'class="stamp"' in html and "left: 10mm; top: 240mm" in html
    # удаление: на печать ссылаются версии - мягко; картинка по-прежнему доступна
    d = admin_client.delete(f"{T}{pk}/seals/{seal['id']}/")
    assert d.status_code == 204
    assert admin_client.get(f"{T}{pk}/").data["seals"] == []
    with tenant_context(company.id):
        assert TemplateSeal.objects.get(pk=seal["id"]).deleted is True
    assert admin_client.get(f"{T}{pk}/seals/{seal['id']}/image/").status_code == 200
    gone = admin_client.patch(f"{T}{pk}/seals/{seal['id']}/", {"x_mm": 1}, format="json")
    assert gone.status_code == 404
    # откат к версии с печатью возвращает печать
    r = admin_client.post(f"{T}{pk}/versions/3/restore/")
    assert [s["id"] for s in r.data["seals"]] == [seal["id"]] and r.data["seals"][0]["x_mm"] == 10


def test_seal_signature_and_size_checks(admin_client, company):
    pk = tid(company)
    assert add_seal(admin_client, pk, JPEG).data["content_type"] == "image/jpeg"
    assert add_seal(admin_client, pk, WEBP).data["content_type"] == "image/webp"
    fake = add_seal(admin_client, pk, b"<svg onload=alert(1)>", name="x.png")
    assert fake.status_code == 400 and fake.data["code"] == "seal_invalid"
    gif = add_seal(admin_client, pk, b"GIF89a" + b"\x00" * 20)
    assert gif.status_code == 400
    big = add_seal(admin_client, pk, PNG + b"\x00" * (1024 * 1024))
    assert big.status_code == 400 and big.data["code"] == "seal_too_large"
    nofile = admin_client.post(f"{T}{pk}/seals/", {"name": "x"}, format="multipart")
    assert nofile.status_code == 400
    pos = add_seal(admin_client, pk, x_mm="-5")
    assert pos.status_code == 400
    off = add_seal(admin_client, pk, enabled_default="false")
    assert off.status_code == 201 and off.data["enabled_default"] is False


def test_seal_hard_delete_when_unreferenced(admin_client, company):
    pk = tid(company)
    with tenant_context(company.id):  # печать, не попавшая ни в одну версию
        seal = TemplateSeal.objects.create(
            template_id=pk, name="Черновик", image=PNG, content_type="image/png", sha256="0" * 64
        )
    assert admin_client.delete(f"{T}{pk}/seals/{seal.pk}/").status_code == 204
    with tenant_context(company.id):
        assert not TemplateSeal.objects.filter(pk=seal.pk).exists()


def test_seal_permissions_and_isolation(admin_client, company, make_company):
    pk = tid(company)
    seal = add_seal(admin_client, pk).data
    _, viewer = client_with_role(company, "Наблюдатель")
    assert viewer.get(f"{T}{pk}/seals/{seal['id']}/image/").status_code == 200
    assert add_seal(viewer, pk).status_code == 403
    denied = viewer.patch(f"{T}{pk}/seals/{seal['id']}/", {"x_mm": 1}, format="json")
    assert denied.status_code == 403
    assert viewer.delete(f"{T}{pk}/seals/{seal['id']}/").status_code == 403
    other, _, other_api = make_company("Чужая")
    assert other_api.get(f"{T}{pk}/seals/{seal['id']}/image/").status_code == 404
    # печать другого шаблона своей компании по чужому пути - 404
    other_t = tid(company, "cmr")
    assert admin_client.get(f"{T}{other_t}/seals/{seal['id']}/image/").status_code == 404
    with tenant_context(other.id):
        assert TemplateSeal.objects.count() == 0


# --- удаление шаблона -------------------------------------------------------------------------


def test_delete_rules(admin_client, company):
    pk = tid(company, "act")
    # единственный шаблон по умолчанию пары - 409
    r = admin_client.delete(f"{T}{pk}/")
    assert r.status_code == 409 and r.data["code"] == "template_last"
    # неактивный, не использованный - удаляется физически
    spare = admin_client.post(T, {"kind": "act", "name": "Запасной"}, format="json").data
    assert admin_client.delete(f"{T}{spare['id']}/").status_code == 204
    with tenant_context(company.id):
        assert not DocumentTemplate.objects.filter(pk=spare["id"]).exists()
    # шаблон по умолчанию, по которому выдавались документы: скрывается, по умолчанию - другой
    spare = admin_client.post(T, {"kind": "act", "name": "Запасной"}, format="json").data
    s = sources(company)
    doc = admin_client.post(I, {"kind": "act", **s["act"]}, format="json").data
    assert admin_client.delete(f"{T}{pk}/").status_code == 204
    assert pk not in {t["id"] for t in admin_client.get(T).data}
    assert admin_client.get(f"{T}{pk}/").status_code == 404
    with tenant_context(company.id):
        hidden = DocumentTemplate.objects.get(pk=pk)
        assert hidden.hidden_at is not None and hidden.is_active is False
        assert DocumentTemplate.objects.get(pk=spare["id"]).is_active is True
    assert admin_client.get(f"{I}{doc['id']}/download/").status_code == 200
    again = admin_client.post(I, {"kind": "act", **s["act"]}, format="json").data
    assert again["template_name"] == "Запасной"
    with tenant_context(company.id):
        assert AuditLog.objects.filter(action="delete", object_id=str(pk)).exists()


# --- выдача с выбором шаблона и печатей ---------------------------------------------------------


def test_issue_with_seals_and_template_choice(admin_client, company):
    s = sources(company)
    pk = tid(company, "contract")
    on = add_seal(admin_client, pk, name="Печать").data
    off = add_seal(admin_client, pk, enabled_default="false", name="Подпись", x_mm="30").data
    # по умолчанию - печати с enabled_default
    doc = admin_client.post(I, {"kind": "contract", **s["contract"]}, format="json").data
    assert doc["seal_ids"] == [on["id"]] and doc["format"] == "html"
    html = admin_client.get(f"{I}{doc['id']}/download/?format=html").content.decode()
    assert html.count('class="stamp"') == 1 and "left: 120mm" in html
    # явный выбор
    doc2 = admin_client.post(
        I, {"kind": "contract", **s["contract"], "seals": [off["id"]]}, format="json"
    ).data
    html = admin_client.get(f"{I}{doc2['id']}/download/").content.decode()
    assert html.count('class="stamp"') == 1 and "left: 30mm" in html
    none = admin_client.post(I, {"kind": "contract", **s["contract"], "seals": []}, format="json")
    assert none.data["seal_ids"] == []
    bad = admin_client.post(I, {"kind": "contract", **s["contract"], "seals": [999999]},
                            format="json")  # fmt: skip
    assert bad.status_code == 400 and bad.data["code"] == "seal_invalid"
    # правка и удаление печати не меняют уже выданный документ
    admin_client.patch(f"{T}{pk}/seals/{on['id']}/", {"x_mm": 5}, format="json")
    admin_client.delete(f"{T}{pk}/seals/{on['id']}/")
    html = admin_client.get(f"{I}{doc['id']}/download/").content.decode()
    assert html.count('class="stamp"') == 1 and "left: 120mm" in html
    # выбор конкретного шаблона того же вида
    other = admin_client.post(T, {"kind": "contract", "name": "Особый"}, format="json").data
    admin_client.patch(f"{T}{other['id']}/", {"body_html": "<p>ОСОБЫЙ {{client.name}}</p>"},
                       format="json")  # fmt: skip
    chosen = admin_client.post(
        I, {"kind": "contract", **s["contract"], "template": other["id"]}, format="json"
    )
    assert chosen.status_code == 201 and chosen.data["template_name"] == "Особый"
    assert "ОСОБЫЙ" in admin_client.get(f"{I}{chosen.data['id']}/download/").content.decode()
    wrong = admin_client.post(
        I, {"kind": "act", **s["act"], "template": other["id"]}, format="json"
    )
    assert wrong.status_code == 400 and wrong.data["code"] == "template_invalid"


def test_issue_template_choice_foreign_company(admin_client, company, make_company):
    other, _, _ = make_company("Чужая")
    s = sources(company)
    r = admin_client.post(
        I, {"kind": "contract", **s["contract"], "template": tid(other, "contract")},
        format="json",
    )  # fmt: skip
    assert r.status_code == 400 and r.data["code"] == "template_invalid"


def test_issued_html_escapes_snapshot_values(admin_client, company):
    client = make_client(company, '<script>alert("x")</script>')
    doc = admin_client.post(I, {"kind": "contract", "client": client.pk}, format="json").data
    html = admin_client.get(f"{I}{doc['id']}/download/").content.decode()
    assert "<script>alert" not in html and "&lt;script&gt;alert" in html


def test_rls_role_editor_flow(admin_client, company):
    pk = tid(company)
    with app_role():
        seal = add_seal(admin_client, pk)
        assert seal.status_code == 201, seal.content
        assert admin_client.get(f"{T}{pk}/seals/{seal.data['id']}/image/").status_code == 200
        assert admin_client.post(f"{T}{pk}/versions/1/restore/").status_code == 200
        assert admin_client.get(f"{T}{pk}/checklist/").status_code == 200
        created = admin_client.post(T, {"kind": "letter"}, format="json")
        assert created.status_code == 201
        assert admin_client.delete(f"{T}{created.data['id']}/").status_code == 204


def test_issued_list_query_count(admin_client, company, django_assert_max_num_queries):
    client = make_client(company)
    for _ in range(5):
        admin_client.post(I, {"kind": "contract", "client": client.pk}, format="json")
    with django_assert_max_num_queries(12):
        r = admin_client.get(I)
    assert r.status_code == 200 and all(d["template_name"] for d in r.data["results"])
    with tenant_context(company.id):
        assert IssuedDocument.objects.count() == 5


def test_placeholders_tree_shape(admin_client):
    r = admin_client.get(f"{T}placeholders/?kind=carrier_order&language=kk")
    assert r.status_code == 200
    groups = {g["key"]: g for g in r.data["groups"]}
    assert list(groups) == ["doc", "company", "carrier", "trip"]
    assert groups["carrier"]["label"] == "Перевозчик"
    item = groups["carrier"]["items"][0]
    assert item == {
        "name": "carrier.name", "label": "Название: перевозчик", "example": 'ЖШС "Мысал"'
    }  # fmt: skip
    tables = {t["name"]: t for t in r.data["tables"]}
    assert {"trip.consignments", "trip.stops", "trip.legs", "trip.orders"} <= set(tables)
    stops = tables["trip.stops"]
    assert stops["label"] == "Точки маршрута рейса"
    assert {"name": "city", "label": "Город остановки: маршрут рейса", "example": "Алматы"} in (
        stops["fields"]
    )
    assert stops["fields"][0]["name"] == "@n"
    nested = [t for t in r.data["tables"] if t.get("parent") == "trip.consignments"]
    assert nested and nested[0]["name"] == "stops"
    assert r.data == catalog.placeholder_tree("carrier_order", "kk")


def test_mail_attachment_follows_format(admin_client, company, settings, monkeypatch):
    from apps.documents import services
    from apps.mail.services import _attachment_name

    s = sources(company)
    doc_id = admin_client.post(I, {"kind": "contract", **s["contract"]}, format="json").data["id"]
    with tenant_context(company.id):
        doc = IssuedDocument.objects.select_related("template_version").get(pk=doc_id)
        settings.GOTENBERG_URL = ""
        assert services.attachment_extension(doc) == "html"
        content, ctype, name = services.render_attachment(doc)
        assert ctype.startswith("text/html") and name.endswith(".html")
        settings.GOTENBERG_URL = "http://gotenberg:3000"
        monkeypatch.setattr(gotenberg, "html_to_pdf", lambda html, page: b"%PDF-x")
        assert services.attachment_extension(doc) == "pdf"
        content, ctype, name = services.render_attachment(doc)
        assert content == b"%PDF-x" and name.endswith(".pdf")

        def broken(html, page):
            raise gotenberg._unavailable()

        monkeypatch.setattr(gotenberg, "html_to_pdf", broken)
        assert services.render_attachment(doc)[2].endswith(".html")  # сбой PDF - уходит HTML
    assert _attachment_name("Д-1.docx", "contract-Д-1.pdf") == "Д-1.pdf"
    assert _attachment_name("", "contract-Д-1.html") == "contract-Д-1.html"


def test_list_has_seals_count(admin_client, company):
    pk = tid(company)
    listed = {t["id"]: t for t in admin_client.get(T).json()}
    assert listed[pk]["seals_count"] == 0
    assert add_seal(admin_client, pk).status_code == 201
    listed = {t["id"]: t for t in admin_client.get(T).json()}
    assert listed[pk]["seals_count"] == 1
