"""Изображения юрлица (печать, подпись, логотип): загрузка, ограничения, права, документы."""

import base64
from datetime import date

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.core.models import LegalEntity, LegalEntityImage
from apps.core.tenancy import tenant_context
from apps.documents import catalog
from apps.documents.context import build_context
from apps.documents.htmlrender import build_page
from apps.forwarding.tests.test_parties import client_with_role

pytestmark = pytest.mark.django_db

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=="
)


def _entity(company):
    with tenant_context(company.id):
        return LegalEntity.objects.get(is_default=True)


def url(entity, kind):
    return f"/api/company/legal-entities/{entity.pk}/images/{kind}/"


def upload(client, entity, kind, data=PNG, name="s.png"):
    file = SimpleUploadedFile(name, data, content_type="image/png")
    return client.post(url(entity, kind), {"file": file}, format="multipart")


def test_upload_get_replace_delete(admin_client, company):
    entity = _entity(company)
    assert admin_client.get(url(entity, "stamp")).status_code == 404
    r = upload(admin_client, entity, "stamp")
    assert r.status_code == 200 and r.json()["images"] == ["stamp"]
    upload(admin_client, entity, "logo")
    got = admin_client.get(url(entity, "stamp"))
    assert got.status_code == 200 and got["Content-Type"] == "image/png"
    assert got.content == PNG
    assert upload(admin_client, entity, "stamp").status_code == 200  # замена, не дубль
    with tenant_context(company.id):
        assert LegalEntityImage.objects.filter(legal_entity=entity).count() == 2
    r = admin_client.delete(url(entity, "stamp"))
    assert r.status_code == 200 and r.json()["images"] == ["logo"]
    assert admin_client.get(url(entity, "stamp")).status_code == 404


def test_rejects_wrong_type_size_and_kind(admin_client, company):
    entity = _entity(company)
    assert upload(admin_client, entity, "stamp", b"GIF89a....", "a.gif").status_code == 400
    assert upload(admin_client, entity, "stamp", b"<svg></svg>", "a.svg").status_code == 400
    big = PNG + b"\0" * (LegalEntityImage.MAX_BYTES + 1)
    assert upload(admin_client, entity, "stamp", big).status_code == 400
    assert upload(admin_client, entity, "banner").status_code == 404
    assert admin_client.post(url(entity, "stamp"), {}, format="multipart").status_code == 400


def test_permissions(admin_client, company):
    entity = _entity(company)
    upload(admin_client, entity, "stamp")
    _, observer = client_with_role(company, "Наблюдатель")  # company.view без company.update
    assert observer.get(url(entity, "stamp")).status_code == 200
    assert upload(observer, entity, "stamp").status_code == 403
    assert observer.delete(url(entity, "stamp")).status_code == 403


def test_images_isolated_between_companies(admin_client, company, make_company):
    other, _, other_client = make_company("Other Co")
    entity = _entity(company)
    upload(admin_client, entity, "stamp")
    assert other_client.get(url(entity, "stamp")).status_code == 404


def test_context_and_render(admin_client, company):
    entity = _entity(company)
    upload(admin_client, entity, "stamp")
    upload(admin_client, entity, "logo")
    with tenant_context(company.id):
        ctx = build_context(
            "letter",
            letter={"recipient": "A", "subject": "B", "body": "C"},
            number="П-1",
            issue_date=date(2026, 3, 15),
            language="ru",
        )
    comp = ctx["company"]
    assert comp["stamp_image"].startswith("data:image/png;base64,")
    assert comp["logo_image"] and comp["signature_image"] == ""
    content = {"body_html": "<p>{{company.stamp_image}}</p><p>{{company.signature_image}}</p>"}
    html = build_page(content, ctx)
    assert html.count('class="doc-image"') == 1
    # только data-URI картинки: обычный текст с меткой *_image не превращается в тег
    html = build_page(content, {"company": {"stamp_image": '"><script>x</script>'}})
    assert "<script>" not in html and 'class="doc-image"' not in html


def test_catalog_has_image_keys():
    for kind in catalog.KINDS:
        names = {p["name"] for p in catalog.placeholders(kind)}
        assert {"company.stamp_image", "company.signature_image", "company.logo_image"} <= names
    tree = catalog.placeholder_tree("contract")
    items = next(g for g in tree["groups"] if g["key"] == "company")["items"]
    assert all(i["example"] == "(картинка)" for i in items if i["name"].endswith("_image"))
