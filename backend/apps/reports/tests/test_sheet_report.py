"""Единый отчёт водителя: строки из отчётного листа, правки водителя, автосверки."""

import pytest

from apps.reports.models import ReportLine, TripReport
from apps.reports.tests.test_reports import EXPENSE, rc, url  # noqa: F401

pytestmark = pytest.mark.django_db


def test_new_fields_defaults(rc):  # noqa: F811
    company, _, _, drv, trip = rc
    assert drv.put(url(trip), {"lines": [EXPENSE]}, format="json").status_code == 200
    from apps.core.tenancy import tenant_context

    with tenant_context(company.pk):
        report = TripReport.objects.get(trip_id=trip["id"])
        line = ReportLine.objects.get(report=report)
        assert line.source == ReportLine.MANUAL == "manual"
        assert line.read_value == {} and line.flags == [] and line.driver_edited is False
        assert report.checks == [] and report.sheet_header == {}


SHEET = {
    "page_type": "main",
    "raw": {
        "header": {"driver": "Иванов", "end_odometer_km": 512300, "start_odometer_km": ""},
        "cash_received": {"KZT": 200000},
        "fuel_tractor": [
            {
                "date": "18.11", "liters": "120", "price": "311.29", "amount": "37355",
                "currency": "KZT",
            }  # fmt: skip
        ],
        "expenses": {"KZT": [{"description": "Платная дорога", "amount": "2500"}]},
    },
    "flags": {"fuel_tractor[0].liters": ["цифра нечёткая"]},
}


def make_sheet(company, trip_id, sheet=SHEET):
    from apps.ocr.models import ScannedDocument

    return ScannedDocument.objects.create(
        doc_type="report_sheet", status="done", sheet=sheet, trip_id=trip_id, source="driver_app"
    )



def stored_checks(response):
    """Замечания сданного отчёта: водителю сервер их не отдаёт."""
    assert response.status_code == 200
    return TripReport.all_objects.get(pk=response.json()["id"]).checks


@pytest.fixture
def ctx(rc):  # noqa: F811
    from apps.core.tenancy import tenant_context

    company, api, driver, drv, trip = rc
    drv.get(url(trip))  # создаёт отчёт
    with tenant_context(company.pk):
        yield company, TripReport.objects.get(trip_id=trip["id"]), trip


def test_attach_sheet_builds_lines_with_flags(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    doc = make_sheet(company, trip["id"])
    attach_sheet(report, doc)
    doc.refresh_from_db()
    assert doc.trip_report_id == report.pk
    fuel, road = report.lines.order_by("position")
    assert fuel.source == "sheet" and fuel.kind == "fuel" and fuel.liters == 120
    assert fuel.source_doc_id == doc.pk and fuel.source_path == "fuel_tractor[0]"
    assert fuel.flags == ["цифра нечёткая"] and fuel.read_value["amount"] == "37355.00"
    assert road.category.code == "ROAD" and road.amount == 2500 and road.flags == []


def test_attach_twice_is_idempotent(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    doc = make_sheet(company, trip["id"])
    attach_sheet(report, doc)
    attach_sheet(report, doc)
    assert report.lines.count() == 2


def test_header_merged(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"]))
    report.refresh_from_db()
    assert report.sheet_header == {"end_odometer_km": 512300, "cash_received": {"KZT": 200000}}


def test_empty_sheet_no_lines(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"], {"raw": {}}))
    report.refresh_from_db()
    assert report.lines.count() == 0 and report.sheet_header == {}


def test_detach_keeps_manual_lines(ctx):
    from apps.core.handbooks.models import HandbookValue
    from apps.reports.sheet import attach_sheet, detach_doc

    company, report, trip = ctx
    doc = make_sheet(company, trip["id"])
    attach_sheet(report, doc)
    kzt = HandbookValue.objects.get(handbook__code="currency", code="KZT")
    road = HandbookValue.objects.get(handbook__code="expense_category", code="ROAD")
    ReportLine.objects.create(
        report=report, category=road, amount=100, currency=kzt, spent_on="2026-11-20"
    )
    detach_doc(report, doc)
    report.refresh_from_db()
    doc.refresh_from_db()
    assert [line.source for line in report.lines.all()] == ["manual"]
    assert doc.trip_report_id == report.pk and doc.removed_from_report_at is not None
    assert report.sheet_header == {}


# --- API водителя: фото в отчёте ---


@pytest.fixture
def rco(rc, monkeypatch):  # noqa: F811
    """Отчётность + распознавание; чтение листа подменено фиксированным результатом."""
    from apps.billing.models import Plan
    from apps.core.module_services import set_company_modules
    from apps.ocr import services as ocr_services

    company = rc[0]
    plan = Plan.objects.get(code="start")
    Plan.objects.filter(code="start").update(
        modules=[*{*plan.modules, "finance", "documents", "ocr"}]
    )
    set_company_modules(
        company, ["logistics", "drivers", "driver_app", "finance", "documents", "ocr"]
    )

    def read(doc, data, content_type):
        doc.status, doc.engine, doc.sheet = "done", "gemini", SHEET

    monkeypatch.setattr(ocr_services, "_read_sheet", read)
    return rc


def upload(drv, trip, doc_type="report_sheet", **extra):
    from django.core.files.uploadedfile import SimpleUploadedFile

    data = {"file": SimpleUploadedFile("s.jpg", b"\xff\xd8\xff\xe0jpg", "image/jpeg"),
            "doc_type": doc_type, **extra}  # fmt: skip
    return drv.post(url(trip, "documents/"), data, format="multipart")


def test_driver_uploads_sheet_lines_appear(rco):
    _, api, _, drv, trip = rco
    r = upload(drv, trip)
    assert r.status_code == 201, r.content
    body = r.json()
    assert [d["doc_type"] for d in body["documents"]] == ["report_sheet"]
    assert body["documents"][0]["flags_count"] == 1
    assert [x["source"] for x in body["lines"]] == ["sheet", "sheet"]
    fuel = body["lines"][0]
    assert fuel["flags"] == ["цифра нечёткая"] and fuel["read_value"]["amount"] == "37355.00"
    assert body["sheet_header"]["end_odometer_km"] == 512300
    # офис видит документ в «Распознавании», с привязкой к отчёту
    docs = api.get("/api/ocr/documents/").json()["results"]
    assert docs[0]["trip_report"] == body["id"]


def test_same_client_id_no_duplicates(rco):
    _, _, _, drv, trip = rco
    assert upload(drv, trip, client_id="abc").status_code == 201
    again = upload(drv, trip, client_id="abc")
    assert again.status_code == 200 and len(again.json()["lines"]) == 2
    assert len(again.json()["documents"]) == 1


def test_driver_edit_keeps_read_value(rco):
    _, _, _, drv, trip = rco
    lines = upload(drv, trip).json()["lines"]
    lines[0]["amount"] = "38000"
    saved = drv.put(url(trip), {"lines": lines}, format="json").json()["lines"]
    assert saved[0]["id"] == lines[0]["id"] and saved[0]["amount"] == "38000.00"
    assert saved[0]["read_value"]["amount"] == "37355.00" and saved[0]["driver_edited"] is True
    assert saved[0]["source"] == "sheet" and saved[0]["flags"] == ["цифра нечёткая"]
    saved[0]["amount"] = "37355"
    back = drv.put(url(trip), {"lines": saved}, format="json").json()["lines"]
    assert back[0]["driver_edited"] is False
    # водитель убрал строку - её нет; новая без id - ручная
    only = drv.put(url(trip), {"lines": [back[0], EXPENSE]}, format="json").json()["lines"]
    assert [x["source"] for x in only] == ["sheet", "manual"]


def test_delete_sheet_keeps_manual(rco):
    _, api, _, drv, trip = rco
    body = upload(drv, trip).json()
    drv.put(url(trip), {"lines": [*body["lines"], EXPENSE]}, format="json")
    doc_id = body["documents"][0]["id"]
    r = drv.delete(url(trip, f"documents/{doc_id}/"))
    assert r.status_code == 200, r.content
    assert [x["source"] for x in r.json()["lines"]] == ["manual"] and r.json()["documents"] == []
    assert api.get("/api/ocr/documents/").json()["count"] == 1  # офис документ сохраняет


def test_upload_after_submit_rejected(rco):
    _, _, _, drv, trip = rco
    body = upload(drv, trip).json()
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    assert sent.status_code == 200
    assert upload(drv, trip).status_code == 400
    doc_id = body["documents"][0]["id"]
    assert drv.delete(url(trip, f"documents/{doc_id}/")).status_code == 400
    assert drv.put(url(trip), {"lines": []}, format="json").status_code == 400


def test_foreign_trip_and_doc_404(rco):
    from apps.drivers.tests.test_mobile import driver_with_login

    company, _, _, drv, trip = rco
    _, other = driver_with_login(company, "Петров Пётр", "+77002223344")
    assert upload(other, trip).status_code == 404  # чужой рейс
    doc_id = upload(drv, trip).json()["documents"][0]["id"]
    assert other.delete(url(trip, f"documents/{doc_id}/")).status_code == 404
    assert drv.delete(url(trip, "documents/999999/")).status_code == 404


# --- автосверки ---


def _hb(handbook, code):
    from apps.core.handbooks.models import HandbookValue

    return HandbookValue.objects.get(handbook__code=handbook, code=code)


def _codes(report):
    from apps.reports.checks import run

    return {c["code"]: c for c in run(report)}


def test_no_data_no_checks(ctx):
    _, report, _ = ctx
    assert _codes(report) == {}


def test_check_odometer(ctx):
    from django.utils import timezone

    from apps.fleet.models import MileageReading, Vehicle

    company, report, trip = ctx
    report.sheet_header = {"end_odometer_km": 512300}
    vehicle = Vehicle.objects.create(plate="111AAA01", make="Volvo", model="FH", year=2020)
    MileageReading.objects.create(
        vehicle=vehicle, trip=report.trip, recorded_at=timezone.now(),
        odometer_km=512400, source=MileageReading.TRIP_END,
    )  # fmt: skip
    check = _codes(report)["odometer"]
    assert check["level"] == "warning"
    assert "512300" in check["message"] and "512400" in check["message"]
    MileageReading.objects.filter(trip=report.trip).update(odometer_km=512303)
    assert "odometer" not in _codes(report)  # до 5 км - не замечание


def test_check_cash_received_and_remaining(ctx):
    from apps.reports.models import DriverAdvance

    company, report, trip = ctx
    report.sheet_header = {"cash_received": {"KZT": 200000}, "cash_remaining": {"KZT": 150000}}
    DriverAdvance.objects.create(
        driver=report.driver, trip=report.trip, amount=180000, currency=_hb("currency", "KZT"),
        given_on="2026-11-18",
    )  # fmt: skip
    ReportLine.objects.create(
        report=report, category=_hb("expense_category", "ROAD"), amount=40000,
        currency=_hb("currency", "KZT"), spent_on="2026-11-20",
    )  # fmt: skip
    codes = _codes(report)
    assert "cash_received" not in codes  # авансы с полученными наличными не сверяются
    assert codes["cash_remaining"]["level"] == "warning"  # 200000 - 40000 = 160000, а не 150000
    report.sheet_header["cash_remaining"] = {"KZT": 160000}
    assert {"cash_received", "cash_remaining"}.isdisjoint(_codes(report))


def test_check_fuel_price_flagged_edited(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"]))
    codes = _codes(report)
    assert "fuel_price" not in codes  # 120 x 311.29 = 37354.8 ~ 37355
    assert codes["flagged"]["level"] == "info" and codes["flagged"]["path"] == "fuel_tractor[0]"
    fuel = report.lines.get(kind="fuel")
    fuel.amount, fuel.driver_edited = 45000, True
    fuel.save()
    codes = _codes(report)
    assert codes["fuel_price"]["level"] == "warning"
    assert "37355" in codes["edited"]["message"] and "45000" in codes["edited"]["message"]


def test_check_duplicate_manual_line(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"]))
    ReportLine.objects.create(
        report=report, category=_hb("expense_category", "ROAD"), amount=2500,
        currency=_hb("currency", "KZT"), spent_on=report.lines.get(kind="expense").spent_on,
    )  # fmt: skip
    assert _codes(report)["duplicate"]["level"] == "warning"


def test_submit_stores_checks_and_office_sees_fresh(rco):
    _, api, _, drv, trip = rco
    upload(drv, trip)
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    assert "flagged" in {c["code"] for c in stored_checks(sent)}
    office = api.get(f"/api/trip-reports/{sent.json()['id']}/").json()
    assert "flagged" in {c["code"] for c in office["checks"]}


def test_sheet_in_report_cannot_transfer_from_ocr(rco):
    _, api, _, drv, trip = rco
    body = upload(drv, trip).json()
    doc_id = body["documents"][0]["id"]
    lines = api.get(f"/api/ocr/documents/{doc_id}/expense-lines/").json()
    assert lines["lines"] == [] and lines["report_id"] == body["id"]
    line = {"key": "fuel_tractor[0]", "title": "x", "category": "FUEL", "amount": "1",
            "currency": "KZT", "date": "2026-11-18"}  # fmt: skip
    r = api.post(f"/api/ocr/documents/{doc_id}/to-expenses/", {"lines": [line]}, format="json")
    assert r.status_code == 400 and "отчёт" in r.json()["detail"]


# --- замечания проверки ветки ---


def test_reshoot_does_not_reopen_ocr_transfer(rco):
    _, api, _, drv, trip = rco
    body = upload(drv, trip)
    doc_id = body.json()["documents"][0]["id"]
    drv.delete(url(trip, f"documents/{doc_id}/"))
    assert api.get(f"/api/ocr/documents/{doc_id}/expense-lines/").json()["lines"] == []
    line = {"key": "fuel_tractor[0]", "title": "x", "category": "FUEL", "amount": "1",
            "currency": "KZT", "date": "2026-11-18"}  # fmt: skip
    r = api.post(f"/api/ocr/documents/{doc_id}/to-expenses/", {"lines": [line]}, format="json")
    assert r.status_code == 400


def test_replay_after_reshoot_does_not_restore_sheet(rco):
    _, _, _, drv, trip = rco
    doc_id = upload(drv, trip, client_id="q1").json()["documents"][0]["id"]
    drv.delete(url(trip, f"documents/{doc_id}/"))
    again = upload(drv, trip, client_id="q1")
    assert again.status_code == 200 and again.json()["lines"] == []


def test_same_page_twice_flagged_duplicate(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"]))
    attach_sheet(report, make_sheet(company, trip["id"]))
    assert _codes(report)["duplicate"]["level"] == "warning"


def test_removed_sheet_line_flagged(rco):
    _, _, _, drv, trip = rco
    lines = upload(drv, trip).json()["lines"]
    saved = drv.put(url(trip), {"lines": lines[1:]}, format="json").json()
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    removed = [c for c in stored_checks(sent) if c["code"] == "removed"]
    assert removed and removed[0]["level"] == "warning" and "37355" in removed[0]["message"]
    assert len(saved["lines"]) == 1


@pytest.mark.parametrize(
    "raw",
    [
        {"cash_received": 200000, "header": {"end_odometer_km": 5}},
        {"expenses": [{"description": "x", "amount": "5"}]},
        {"fuel_tractor": ["мусор", {"amount": "1" + "0" * 13, "liters": "9999999"}]},
        {"main_expenses": {"a": 1}, "header": "нечитаемо"},
    ],
)
def test_garbage_sheet_does_not_crash(ctx, raw):
    from apps.reports.checks import run
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"], {"raw": raw}))
    assert all(line.amount <= 999999999 for line in report.lines.all())
    run(report)


# --- этап 2: статус отчёта на рейсе, несданные, «Верно» ---


def _finish(company, trip):
    from django.utils import timezone

    from apps.core.handbooks.models import HandbookValue
    from apps.core.tenancy import tenant_context
    from apps.forwarding.models import Trip

    with tenant_context(company.id):
        done = HandbookValue.objects.get(handbook__code="trip_status", code="COMPLETED")
        Trip.objects.filter(pk=trip["id"]).update(status=done, completed_at=timezone.now())


def _card(drv, trip, scope):
    return next(t for t in drv.get(f"/api/driver/trips/?scope={scope}").json()["results"]
                if t["id"] == trip["id"])  # fmt: skip


def test_trip_card_report_status(rc):  # noqa: F811
    company, _, _, drv, trip = rc
    _finish(company, trip)
    assert _card(drv, trip, "history")["report_status"] == "none"
    drv.get(url(trip))
    assert _card(drv, trip, "history")["report_status"] == "draft"
    drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    assert _card(drv, trip, "history")["report_status"] == "submitted"
    assert drv.get(f"/api/driver/trips/{trip['id']}/").json()["report_status"] == "submitted"


def test_pending_reports_count(rc):  # noqa: F811
    company, _, _, drv, trip = rc
    assert drv.get("/api/driver/reports/pending/").json()["count"] == 0
    _finish(company, trip)
    pending = drv.get("/api/driver/reports/pending/").json()
    assert pending["count"] == 1 and pending["trip_id"] == trip["id"] and pending["overdue"] == 0
    drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    assert drv.get("/api/driver/reports/pending/").json()["count"] == 0


def test_driver_confirms_flag(rco):
    _, _, _, drv, trip = rco
    lines = upload(drv, trip).json()["lines"]
    lines[0]["confirmed"] = True
    saved = drv.put(url(trip), {"lines": lines}, format="json").json()["lines"]
    assert saved[0]["driver_confirmed"] is True and saved[0]["flags"] == ["цифра нечёткая"]
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    codes = {c["code"]: c for c in stored_checks(sent)}
    assert "flagged" not in codes  # водитель сверил - но офис видит, что значение было сомнительным
    assert codes["confirmed"]["level"] == "info"
    assert "цифра нечёткая" in codes["confirmed"]["message"]


def test_manual_line_cannot_be_confirmed(rc):  # noqa: F811
    _, _, _, drv, trip = rc
    lines = drv.put(url(trip), {"lines": [{**EXPENSE, "confirmed": True}]}, format="json").json()
    assert lines["lines"][0]["driver_confirmed"] is False


def test_draft_without_unknown_sheet_keeps_its_lines(rco):
    """Черновик, собранный до фото (офлайн-очередь), не стирает строки листа, которого не видел."""
    _, _, _, drv, trip = rco
    body = upload(drv, trip).json()
    stale = drv.put(url(trip), {"lines": [EXPENSE], "known_docs": []}, format="json").json()
    assert sorted(x["source"] for x in stale["lines"]) == ["manual", "sheet", "sheet"]
    # клиент, видевший лист, убрать его строку может
    doc_id = body["documents"][0]["id"]
    seen = drv.put(url(trip), {"lines": [EXPENSE], "known_docs": [doc_id]}, format="json").json()
    assert [x["source"] for x in seen["lines"]] == ["manual"]


# --- этап 3: офис ---


LEFT = {"target": "cash", "key": "cash_remaining", "currency": "KZT", "value": "160145"}


def test_accept_with_transfer_creates_expenses_once(rco):
    _, api, _, drv, trip = rco
    lines = upload(drv, trip).json()["lines"]
    lines[0]["liters"] = ""  # литры не прочитаны
    drv.put(url(trip), {"lines": lines}, format="json")
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    rid = sent.json()["id"]
    listed = api.get("/api/trip-reports/?status=submitted").json()["results"][0]
    # на листе есть «получено», но нет остатка - офис должен его указать
    assert listed["warnings"] == 1 and listed["notes"] >= 1
    # без ответа об остатке отчёт не принять
    review = f"/api/trip-reports/{rid}/review/"
    assert api.post(review, {"decision": "accept"}, format="json").status_code == 400
    api.post(f"/api/trip-reports/{rid}/fix/", {"set": LEFT}, format="json")
    r = api.post(f"/api/trip-reports/{rid}/review/", {"decision": "accept", "transfer": True},
                 format="json")  # fmt: skip
    assert r.status_code == 200, r.content
    assert r.json()["status"] == "accepted" and len(r.json()["created"]) == 2
    titles = [e["title"] for e in api.get("/api/finance/expenses/").json()["results"]]
    assert not any("None" in x for x in titles)
    assert api.post(f"/api/trip-reports/{rid}/to-expenses/").json()["created"] == []


def test_accept_without_transfer_keeps_old_behaviour(rco):
    _, api, _, drv, trip = rco
    upload(drv, trip)
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    rid = sent.json()["id"]
    api.post(f"/api/trip-reports/{rid}/fix/", {"set": LEFT}, format="json")
    r = api.post(f"/api/trip-reports/{rid}/review/", {"decision": "accept"}, format="json")
    assert r.json()["status"] == "accepted" and r.json()["created"] == []


# --- этап 4: автоприёмка ---


def _settings(company, **values):
    from apps.core.tenancy import tenant_context
    from apps.reports.models import ReportingSettings

    with tenant_context(company.id):
        cfg, _ = ReportingSettings.objects.get_or_create()
        for k, v in values.items():
            setattr(cfg, k, v)
        cfg.save()


def test_auto_accept_clean_report_transfers(rco):
    company, api, _, drv, trip = rco
    _settings(company, auto_accept=True)
    drv.put(url(trip), {"lines": [EXPENSE]}, format="json")  # без листа - сверке нечего сказать
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json").json()
    assert sent["status"] == "accepted" and sent["checks"] == []
    assert len(api.get("/api/finance/expenses/").json()["results"]) == 1


def test_auto_accept_skips_report_with_checks(rco):
    company, api, _, drv, trip = rco
    _settings(company, auto_accept=True)
    upload(drv, trip)  # лист с сомнением и наличными без авансов
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json").json()
    assert sent["status"] == "submitted"


def test_auto_accept_off_by_default(rco):
    _, _, _, drv, trip = rco
    drv.put(url(trip), {"lines": [EXPENSE]}, format="json")
    sent = drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json").json()
    assert sent["status"] == "submitted"


def test_reporting_settings_toggles(rc):  # noqa: F811
    _, api, _, _, _ = rc
    s = api.get("/api/driver-rating/").json()["settings"]
    assert s["auto_accept"] is False and s["remind_driver"] is True
    assert s["notify_office_overdue"] is True and s["block_departure"] is False
    r = api.put("/api/driver-rating/settings/", {"auto_accept": True, "block_departure": True},
                format="json")  # fmt: skip
    assert r.status_code == 200, r.content
    s = api.get("/api/driver-rating/").json()["settings"]
    assert s["auto_accept"] is True and s["block_departure"] is True


# --- этап 5: напоминания и запрет выезда ---


def _complete_days_ago(company, trip, days):
    from datetime import timedelta

    from django.utils import timezone

    from apps.core.handbooks.models import HandbookValue
    from apps.core.tenancy import tenant_context
    from apps.forwarding.models import Trip

    with tenant_context(company.id):
        done = HandbookValue.objects.get(handbook__code="trip_status", code="COMPLETED")
        Trip.objects.filter(pk=trip["id"]).update(
            status=done, completed_at=timezone.now() - timedelta(days=days)
        )


def _with_notifications(company):
    from apps.billing.models import Plan
    from apps.core.module_services import set_company_modules

    plan = Plan.objects.get(code="start")
    Plan.objects.filter(code="start").update(modules=[*{*plan.modules, "notifications"}])
    modules = ["logistics", "drivers", "driver_app", "finance", "notifications"]
    set_company_modules(company, modules)


def _events(company):
    from apps.core.tenancy import tenant_context
    from apps.notifications.models import Notification

    with tenant_context(company.id):
        return list(Notification.objects.values_list("event", flat=True))


def test_reminders_driver_next_day_due_and_office_overdue(rc):  # noqa: F811
    from apps.notifications.services import send_report_reminders

    company, api, _, drv, trip = rc
    _with_notifications(company)
    _complete_days_ago(company, trip, 1)
    assert send_report_reminders() >= 1
    _complete_days_ago(company, trip, 2.5)  # срок 3 дня: остался день
    send_report_reminders()
    _complete_days_ago(company, trip, 4)  # срок вышел - офису
    send_report_reminders()
    send_report_reminders()  # повтор ничего не шлёт
    events = _events(company)
    assert events.count("report.reminder") == 1
    assert events.count("report.due_soon") == 1
    assert events.count("trip_report.overdue") >= 1


def test_reminders_respect_settings_and_submitted(rc):  # noqa: F811
    from apps.notifications.services import send_report_reminders

    company, _, _, drv, trip = rc
    _with_notifications(company)
    _settings(company, remind_driver=False, notify_office_overdue=False)
    _complete_days_ago(company, trip, 4)
    send_report_reminders()
    assert not {"report.reminder", "trip_report.overdue"} & set(_events(company))
    # отчёт сдан - не напоминаем, даже со включёнными напоминаниями
    _settings(company, remind_driver=True, notify_office_overdue=True)
    drv.post(url(trip, "submit/"), {"values": {"cargo_intact": True}}, format="json")
    send_report_reminders()
    assert not {"report.reminder", "trip_report.overdue"} & set(_events(company))


def test_departure_warning_and_block(rc):  # noqa: F811
    from apps.drivers.tests.test_mobile import trip_for

    company, api, driver, drv, trip = rc
    _complete_days_ago(company, trip, 4)  # отчёт просрочен
    pending = drv.get("/api/driver/reports/pending/").json()
    assert pending["overdue"] == 1 and pending["blocked"] is False
    # по умолчанию выезд разрешён (на телефоне - предупреждение); запрет включает компания
    third = trip_for(api, company, driver)
    _settings(company, block_departure=True)
    assert drv.get("/api/driver/reports/pending/").json()["blocked"] is True
    r = drv.post(f"/api/driver/trips/{third['id']}/action/", {"action": "start"}, format="json")
    assert r.status_code == 400 and "отчёт" in str(r.json()).lower()
    # офис снял запрет водителю
    assert api.patch(f"/api/drivers/{driver.id}/", {"report_block_off": True},
                     format="json").status_code == 200  # fmt: skip
    ok = drv.post(f"/api/driver/trips/{third['id']}/action/", {"action": "start"}, format="json")
    assert ok.status_code == 200
