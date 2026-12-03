"""Фото к осмотрам и ремонтам: копия в базе без хранилища, внешнее хранилище, права и лимиты."""

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings

from apps.core.tenancy import tenant_context
from apps.fleet import photos
from apps.fleet.models import Inspection, Photo, PhotoBlob, ServiceRecord
from apps.fleet.tests.test_inspections import FORM, answers, ctx  # noqa: F401
from apps.ocr import storage

pytestmark = pytest.mark.django_db

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 100
PHOTOS = "/api/fleet/photos/"
DRIVER_PHOTOS = "/api/driver/inspection/photos/"


def jpeg(name="a.jpg", data=JPEG):
    return SimpleUploadedFile(name, data, content_type="image/jpeg")


def submitted(ctx):  # noqa: F811
    company, api, driver, drv, vehicle, trip = ctx
    form = drv.get(f"{FORM}?trip={trip['id']}").json()
    body = {"trip": trip["id"], "results": answers(form, bad="Тормоза")}
    return drv.post(FORM, body, format="json").json()


def test_driver_photo_goes_to_database_without_storage(ctx):  # noqa: F811
    company, api, driver, drv, vehicle, trip = ctx
    insp = submitted(ctx)
    r = drv.post(DRIVER_PHOTOS, {"inspection": insp["id"], "file": jpeg()}, format="multipart")
    assert r.status_code == 201, r.content
    pid = r.json()["id"]
    detail = api.get(f"/api/inspections/{insp['id']}/").json()
    assert [p["id"] for p in detail["photos"]] == [pid]
    got = api.get(f"{PHOTOS}{pid}/")
    assert got.status_code == 200 and got["Content-Type"] == "image/jpeg"
    assert got.content == JPEG
    with tenant_context(company.id):
        assert PhotoBlob.objects.filter(photo_id=pid).exists()


def test_rejects_non_image_oversize_and_foreign_inspection(ctx):  # noqa: F811
    company, api, driver, drv, vehicle, trip = ctx
    insp = submitted(ctx)
    bad = drv.post(
        DRIVER_PHOTOS,
        {"inspection": insp["id"], "file": jpeg("x.jpg", b"%PDF-1.4 hi")},
        format="multipart",
    )
    assert bad.status_code == 400
    big = jpeg("b.jpg", JPEG + b"0" * photos.MAX_BYTES)
    assert (
        drv.post(
            DRIVER_PHOTOS, {"inspection": insp["id"], "file": big}, format="multipart"
        ).status_code
        == 400
    )
    assert (
        drv.post(
            DRIVER_PHOTOS, {"inspection": 999999, "file": jpeg()}, format="multipart"
        ).status_code
        == 404
    )


def test_limit_per_target(ctx):  # noqa: F811
    company, api, driver, drv, vehicle, trip = ctx
    insp = submitted(ctx)
    for _ in range(photos.MAX_PER_TARGET):
        r = drv.post(DRIVER_PHOTOS, {"inspection": insp["id"], "file": jpeg()}, format="multipart")
        assert r.status_code == 201
    over = drv.post(DRIVER_PHOTOS, {"inspection": insp["id"], "file": jpeg()}, format="multipart")
    assert over.status_code == 400


def test_office_repair_photo_and_delete(ctx):  # noqa: F811
    company, api, driver, drv, vehicle, trip = ctx
    with tenant_context(company.id):
        repair = ServiceRecord.objects.create(
            vehicle=vehicle, kind=ServiceRecord.REPAIR, title="Акт", status="planned"
        )
    r = api.post(PHOTOS, {"repair": repair.pk, "file": jpeg()}, format="multipart")
    assert r.status_code == 201, r.content
    assert api.get(f"{PHOTOS}?repair={repair.pk}").json()["results"][0]["id"] == r.json()["id"]
    assert api.get(f"/api/maintenance/repairs/{repair.pk}/").json()["photos"]
    assert api.delete(f"{PHOTOS}{r.json()['id']}/").status_code == 204
    with tenant_context(company.id):
        assert not Photo.objects.exists() and not PhotoBlob.objects.exists()
    assert api.post(PHOTOS, {"file": jpeg()}, format="multipart").status_code == 400


def test_external_storage_used_and_cleaned(ctx, monkeypatch):  # noqa: F811
    company, api, driver, drv, vehicle, trip = ctx
    stored, removed = {}, []
    monkeypatch.setattr(storage, "put", lambda key, data, ct: stored.__setitem__(key, data))
    monkeypatch.setattr(storage, "delete", removed.append)
    monkeypatch.setattr(storage, "signed_url", lambda key, expires=300: f"https://s/{key}?t=1")
    insp = submitted(ctx)
    with override_settings(
        OCR_STORAGE_URL="https://x.supabase.co", OCR_STORAGE_KEY="k", OCR_STORAGE_BUCKET="b"
    ):
        r = drv.post(DRIVER_PHOTOS, {"inspection": insp["id"], "file": jpeg()}, format="multipart")
        assert r.status_code == 201
        with tenant_context(company.id):
            photo = Photo.objects.get(pk=r.json()["id"])
            assert photo.file_key.startswith(f"fleet/{company.id}/")
            assert not PhotoBlob.objects.exists()
        assert stored[photo.file_key] == JPEG
        got = api.get(f"{PHOTOS}{photo.pk}/")
        assert got.status_code == 302 and got["Location"].startswith("https://s/fleet/")
        assert api.get("/api/fleet/settings/").json()["photo_storage"] == "external"
        assert api.delete(f"{PHOTOS}{photo.pk}/").status_code == 204
        assert removed == [photo.file_key]


def test_storage_failure_falls_back_to_database(ctx, monkeypatch):  # noqa: F811
    company, api, driver, drv, vehicle, trip = ctx

    def boom(*a, **k):
        raise storage.StorageError("down")

    monkeypatch.setattr(storage, "put", boom)
    insp = submitted(ctx)
    with override_settings(
        OCR_STORAGE_URL="https://x.supabase.co", OCR_STORAGE_KEY="k", OCR_STORAGE_BUCKET="b"
    ):
        r = drv.post(DRIVER_PHOTOS, {"inspection": insp["id"], "file": jpeg()}, format="multipart")
        assert r.status_code == 201
    with tenant_context(company.id):
        assert PhotoBlob.objects.filter(photo_id=r.json()["id"]).exists()
        assert Inspection.objects.get(pk=insp["id"]).photos.count() == 1


def test_storage_auth_headers_for_old_and_new_keys():
    with override_settings(OCR_STORAGE_KEY="a.b.c"):
        assert storage._auth() == {"apikey": "a.b.c", "Authorization": "Bearer a.b.c"}
    with override_settings(OCR_STORAGE_KEY="sb_secret_xyz"):
        assert storage._auth() == {"apikey": "sb_secret_xyz"}
