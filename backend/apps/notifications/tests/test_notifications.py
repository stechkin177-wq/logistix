"""Центр уведомлений: события рейса и отчёта, правила компании, личные настройки, изоляция."""

import pytest

from apps.core.module_services import set_company_modules
from apps.core.tenancy import tenant_context
from apps.drivers.tests.test_mobile import TRIPS, send, trip_for
from apps.forwarding.tests.test_trips import status_url, trip_status_id
from apps.notifications.models import Notification

pytestmark = pytest.mark.django_db

BASE = "/api/notifications/"


def events_of(client):
    return [n["event"] for n in client.get(BASE).json()["results"]]


def test_trip_assignment_and_status_notify_the_driver(nc):
    company, api, driver, drv_api = nc
    trip = trip_for(api, company, driver)
    assert events_of(drv_api) == ["trip.assigned"]
    first = drv_api.get(BASE).json()["results"][0]
    assert trip["number"] in first["title"] and first["read_at"] is None
    # офис меняет статус - водитель получает; сам водитель себе не пишет
    on_way = trip_status_id(company, "В пути")
    api.post(status_url(trip["id"]), {"status": on_way}, format="json")
    assert "trip.status_changed" in events_of(drv_api)
    count = len(events_of(drv_api))
    drv_api.post(f"{TRIPS}{trip['id']}/action/", {"action": "start"}, format="json")
    assert len(events_of(drv_api)) == count


def test_report_uploaded_goes_to_office_and_reviewed_back_to_driver(nc):
    company, api, driver, drv_api = nc
    trip = trip_for(api, company, driver)
    doc = send(drv_api, trip=trip["id"]).json()
    office = [n for n in api.get(BASE).json()["results"] if n["event"] == "report.uploaded"]
    assert len(office) == 1 and "Иванов" in office[0]["title"]
    assert office[0]["link"] == "/reports?tab=docs"
    assert "report.uploaded" not in events_of(drv_api)  # водитель себе не пишет
    api.post(f"/api/ocr/documents/{doc['id']}/review/", {}, format="json")
    assert "report.reviewed" in events_of(drv_api)
    api.post(f"/api/ocr/documents/{doc['id']}/review/", {}, format="json")  # повтор без дубля
    assert events_of(drv_api).count("report.reviewed") == 1
    reviewed = [n for n in drv_api.get(BASE).json()["results"] if n["event"] == "report.reviewed"]
    assert reviewed[0]["link"] == f"/driver/trips/{trip['id']}/report"  # вкладки «Отчёт» больше нет


def test_read_unread_and_isolation(nc):
    company, api, driver, drv_api = nc
    trip_for(api, company, driver)
    assert drv_api.get(f"{BASE}unread-count/").json() == {"count": 1}
    nid = drv_api.get(BASE).json()["results"][0]["id"]
    assert api.post(f"{BASE}{nid}/read/").status_code == 404  # чужое уведомление
    assert drv_api.post(f"{BASE}{nid}/read/").status_code == 200
    assert drv_api.get(f"{BASE}unread-count/").json() == {"count": 0}
    assert drv_api.get(f"{BASE}?unread=true").json()["count"] == 0
    trip_for(api, company, driver)
    assert drv_api.post(f"{BASE}read-all/").json()["updated"] == 1


def test_rules_disable_event_and_personal_preferences(nc):
    company, api, driver, drv_api = nc
    rules = api.get(f"{BASE}rules/").json()["results"]
    assert {r["event"] for r in rules} >= {"trip.assigned", "report.uploaded"}
    api.patch(f"{BASE}rules/", {"event": "trip.assigned", "enabled": False}, format="json")
    trip_for(api, company, driver)
    assert events_of(drv_api) == []
    api.patch(f"{BASE}rules/", {"event": "trip.assigned", "enabled": True}, format="json")
    assert (
        drv_api.put(
            f"{BASE}preferences/", {"channel_app": False, "channel_telegram": True}, format="json"
        ).status_code
        == 200
    )
    trip_for(api, company, driver)
    assert events_of(drv_api) == []  # личный запрет колокольчика
    bad = api.patch(f"{BASE}rules/", {"event": "nope"}, format="json")
    assert bad.status_code == 400


def test_rules_need_manage_permission_and_module(nc):
    company, api, driver, drv_api = nc
    assert drv_api.get(f"{BASE}rules/").status_code == 403  # у водителя нет notifications.manage
    set_company_modules(company, ["logistics", "drivers", "driver_app", "documents", "ocr"])
    assert api.get(BASE).status_code == 403  # модуль выключен
    trip_for(api, company, driver)  # без модуля ничего не создаётся и ничего не падает
    with tenant_context(company.id):
        assert Notification.objects.count() == 0


def test_daily_reminder_for_completed_trip_without_report(nc):
    from datetime import timedelta

    from django.utils import timezone

    from apps.forwarding.models import Trip
    from apps.notifications import services as notifications

    company, api, driver, drv_api = nc
    trip = trip_for(api, company, driver)
    done = trip_status_id(company, "Завершён")
    api.post(status_url(trip["id"]), {"status": done}, format="json")
    with tenant_context(company.id):
        assert notifications.send_report_reminders() == 0  # завершён только что: рано
        Trip.objects.filter(pk=trip["id"]).update(completed_at=timezone.now() - timedelta(hours=21))
        assert notifications.send_report_reminders() == 1  # на следующий день
        assert notifications.send_report_reminders() == 0  # одно напоминание на рейс
    assert "report.reminder" in events_of(drv_api)
    reminder = [n for n in drv_api.get(BASE).json()["results"] if n["event"] == "report.reminder"]
    assert reminder[0]["link"] == f"/driver/trips/{trip['id']}/report"
    # рейс со сданным отчётом напоминания не получает
    from apps.reports.models import TripReport

    second = trip_for(api, company, driver)
    api.post(status_url(second["id"]), {"status": done}, format="json")
    with tenant_context(company.id):
        TripReport.objects.create(trip_id=second["id"], driver=driver, status="submitted")
        Trip.objects.filter(pk=second["id"]).update(
            completed_at=timezone.now() - timedelta(hours=21)
        )
        assert notifications.send_report_reminders() == 0


def test_cron_reminders_need_secret(nc, settings):
    from rest_framework.test import APIClient

    anon = APIClient()
    settings.CRON_SECRET = ""
    assert anon.get(f"{BASE}cron/reminders/").status_code == 403
    settings.CRON_SECRET = "s3cret"
    assert anon.get(f"{BASE}cron/reminders/", HTTP_AUTHORIZATION="Bearer bad").status_code == 403
    ok = anon.get(f"{BASE}cron/reminders/", HTTP_AUTHORIZATION="Bearer s3cret")
    assert ok.status_code == 200 and "sent" in ok.json()


def test_deadline_reminders_once_per_state(nc):
    from datetime import date, timedelta

    from apps.core.models import Company, DocumentType
    from apps.drivers.models import DriverDocument
    from apps.notifications.deadlines import send_deadline_reminders

    company, api, driver, _ = nc
    with tenant_context(company.id):
        dtype = DocumentType.objects.create(
            name="Медсправка", subject=DocumentType.DRIVER, remind=True, remind_days=[30]
        )
        doc = DriverDocument.objects.create(
            driver=driver, doc_type=dtype, expires_at=date.today() + timedelta(days=10)
        )
    assert send_deadline_reminders() == 1
    assert send_deadline_reminders() == 0  # то же состояние не повторяется
    assert "deadline.driver_soon" in events_of(api)
    with tenant_context(company.id):
        DriverDocument.objects.filter(pk=doc.pk).update(expires_at=date.today() - timedelta(days=1))
    assert send_deadline_reminders() == 1  # стало просрочено: новое напоминание
    Company.objects.filter(pk=company.pk).update(auto_deadline_reminders=False)
    with tenant_context(company.id):
        DriverDocument.objects.filter(pk=doc.pk).update(expires_at=date.today() + timedelta(days=5))
    assert send_deadline_reminders() == 0  # правило выключено
