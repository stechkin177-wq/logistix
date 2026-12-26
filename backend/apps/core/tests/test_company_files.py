"""Файлы компании: хранение в базе или внешнем хранилище, замена, утрата, корзина."""

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings

from apps.core.models import StoredFile
from apps.core.tenancy import tenant_context
from apps.forwarding.models import Contract
from apps.forwarding.tests.test_order_documents import URL, _order
from apps.ocr import storage as external

pytestmark = pytest.mark.django_db
DATA = b"%PDF-1.4 test"


def upload(api, company):
    f = SimpleUploadedFile("scan.pdf", DATA, content_type="application/pdf")
    body = {"order": _order(company).pk, "source": "file", "file": f}
    r = api.post(URL, body, format="multipart")
    assert r.status_code == 201, r.data
    return r.data["id"]


def test_file_lives_in_database_and_leaves_with_document(
    admin_client, company, django_capture_on_commit_callbacks
):
    from apps.core.purge import purge

    pk = upload(admin_client, company)
    with tenant_context(company.id):
        row = StoredFile.objects.get()
        assert bytes(row.data) == DATA and row.size == len(DATA) and row.key == ""
        contract = Contract.objects.get(pk=pk)
        contract.delete()
        assert StoredFile.objects.exists()  # из корзины ещё можно вернуть
        purge(contract)
        assert not StoredFile.objects.exists()


def test_lost_file_is_not_a_server_error(admin_client, company):
    pk = upload(admin_client, company)
    with tenant_context(company.id):
        StoredFile.objects.all().delete()
    assert admin_client.get(f"{URL}{pk}/file/").status_code == 404


def test_other_company_cannot_open_by_name(admin_client, company, make_company):
    pk = upload(admin_client, company)
    with tenant_context(company.id):
        field = Contract.objects.get(pk=pk).file
    with tenant_context(make_company("Другая")[0].id), pytest.raises(FileNotFoundError):
        field.storage.open(field.name)


@override_settings(
    OCR_STORAGE_URL="https://x.supabase.co", OCR_STORAGE_KEY="k", OCR_STORAGE_BUCKET="b"
)
def test_external_storage_and_fallback(
    admin_client, company, monkeypatch, django_capture_on_commit_callbacks
):
    stored = {}
    monkeypatch.setattr(external, "put", lambda key, data, ct: stored.__setitem__(key, data))
    monkeypatch.setattr(external, "get", lambda key: stored[key])
    monkeypatch.setattr(external, "delete", lambda key: stored.pop(key))
    pk = upload(admin_client, company)
    assert list(stored.values()) == [DATA]
    d = admin_client.get(f"{URL}{pk}/file/")
    assert b"".join(d.streaming_content) == DATA
    with tenant_context(company.id), django_capture_on_commit_callbacks(execute=True):
        assert bytes(StoredFile.objects.get().data) == b""
        name = Contract.objects.get(pk=pk).file.name
        Contract._meta.get_field("file").storage.delete(name)
    assert stored == {}

    def down(*args):
        raise external.StorageError("нет связи")

    monkeypatch.setattr(external, "put", down)
    upload(admin_client, company)
    with tenant_context(company.id):
        assert bytes(StoredFile.objects.get().data) == DATA
