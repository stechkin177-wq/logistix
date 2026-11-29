"""Центр уведомлений: события рейса и отчёта, правила компании, личные настройки, изоляция."""

import pytest

from apps.billing.models import Plan
from apps.core.module_services import set_company_modules
from apps.core.tenancy import tenant_context
from apps.drivers.tests.test_mobile import (  # noqa: F401 - fake_ocr используется как фикстура
    TRIPS,
    fake_ocr,
    report_company,
    send,
    trip_for,
)
from apps.forwarding.tests.test_trips import status_url, trip_status_id
from apps.notifications.models import Notification

pytestmark = pytest.mark.django_db

BASE = "/api/notifications/"


@pytest.fixture
def nc(make_company, fake_ocr):  # noqa: F811
    """Компания с включёнными уведомлениями: (company, офис-клиент, водитель, клиент водителя)."""
    company, api, driver, drv_api = report_company(make_company, "Notify")
    plan = Plan.objects.get(code="start")
    Plan.objects.filter(code="start").update(modules=[*plan.modules, "notifications"])
    set_company_modules(
        company, ["logistics", "drivers", "driver_app", "documents", "ocr", "notifications"]
    )
    return company, api, driver, drv_api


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
    assert len(office) == 1 and "Иванов" in office[0]["title"] and office[0]["link"] == "/ocr"
    assert "report.uploaded" not in events_of(drv_api)  # водитель себе не пишет
    api.post(f"/api/ocr/documents/{doc['id']}/review/", {}, format="json")
    assert "report.reviewed" in events_of(drv_api)
    api.post(f"/api/ocr/documents/{doc['id']}/review/", {}, format="json")  # повтор без дубля
    assert events_of(drv_api).count("report.reviewed") == 1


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
