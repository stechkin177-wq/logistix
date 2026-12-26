"""Доска свободного транспорта Д-1."""

from datetime import timedelta

import pytest
from django.utils import timezone

from apps.board.models import BoardSettings, ContactView, FleetListing
from apps.core.permissions_catalog import SYSTEM_ROLES

pytestmark = pytest.mark.django_db

BODY = {
    "city": "Алматы", "region": "Алматинская обл.", "body_type": "тент", "capacity_kg": 20000,
    "volume_m3": "82", "available_from": (timezone.now() + timedelta(days=1)).date().isoformat(),
    "directions": "Астана, Шымкент", "comment": "рейс обратно", "consent": True,
}  # fmt: skip
MODS = ["logistics", "forwarding", "fleet"]


@pytest.fixture
def carrier(make_company):
    company, admin, client = make_company("ИП Перевозчик", MODS)
    admin.phone = "+77001112233"
    admin.save()
    return company, admin, client


@pytest.fixture
def forwarder(make_company):
    return make_company("ТОО Экспедитор", MODS)


def test_publish_needs_consent_and_phone(carrier):
    _, admin, client = carrier
    assert (
        client.post("/api/board/mine/", {**BODY, "consent": False}, format="json").status_code
        == 400
    )
    admin.phone = None
    admin.save()
    assert client.post("/api/board/mine/", BODY, format="json").status_code == 400
    assert FleetListing.objects.count() == 0


def test_public_list_hides_contact_and_own_company(carrier, forwarder):
    _, _, cclient = carrier
    resp = cclient.post("/api/board/mine/", BODY, format="json")
    assert resp.status_code == 201, resp.content
    _, _, fclient = forwarder
    rows = fclient.get("/api/board/listings/").json()["results"]
    assert len(rows) == 1
    row = rows[0]
    assert row["company_name"] == "ИП Перевозчик" and row["city"] == "Алматы"
    assert "contact_phone" not in row and "phone" not in row and "+7700" not in str(row)
    # свои публикации на витрине не показываются
    assert cclient.get("/api/board/listings/").json()["results"] == []


def test_contact_by_button_is_logged(carrier, forwarder):
    _, _, cclient = carrier
    lid = cclient.post("/api/board/mine/", BODY, format="json").json()["id"]
    _, fadmin, fclient = forwarder
    out = fclient.post(f"/api/board/listings/{lid}/contact/")
    assert out.status_code == 200 and out.json()["phone"] == "+77001112233"
    assert ContactView.objects.filter(listing_id=lid, viewer=fadmin).count() == 1
    assert fclient.get("/api/board/listings/").json()["results"][0]["contact_opened"] is True
    assert cclient.get("/api/board/mine/").json()["results"][0]["views_count"] == 1


def test_contact_daily_limit_counts_distinct_listings(carrier, forwarder):
    _, _, cclient = carrier
    BoardSettings.objects.all().delete()
    BoardSettings.objects.create(contact_views_per_day=1, max_active_per_company=5)
    a = cclient.post("/api/board/mine/", BODY, format="json").json()["id"]
    b = cclient.post("/api/board/mine/", BODY, format="json").json()["id"]
    _, _, fclient = forwarder
    assert fclient.post(f"/api/board/listings/{a}/contact/").status_code == 200
    assert fclient.post(f"/api/board/listings/{a}/contact/").status_code == 200  # то же - не в счёт
    assert fclient.post(f"/api/board/listings/{b}/contact/").status_code == 429


def test_expired_and_withdrawn_not_shown(carrier, forwarder):
    _, _, cclient = carrier
    a = cclient.post("/api/board/mine/", BODY, format="json").json()["id"]
    b = cclient.post("/api/board/mine/", BODY, format="json").json()["id"]
    _, _, fclient = forwarder
    assert len(fclient.get("/api/board/listings/").json()["results"]) == 2
    FleetListing.objects.filter(pk=a).update(expires_at=timezone.now() - timedelta(minutes=1))
    assert [r["id"] for r in fclient.get("/api/board/listings/").json()["results"]] == [b]
    assert cclient.post(f"/api/board/mine/{b}/withdraw/").status_code == 200
    assert fclient.get("/api/board/listings/").json()["results"] == []
    assert fclient.post(f"/api/board/listings/{b}/contact/").status_code == 404
    # продление: снова живая
    FleetListing.objects.filter(pk=a).update(withdrawn_at=None)
    assert cclient.post(f"/api/board/mine/{a}/extend/").json()["active"] is True


def test_extend_sets_full_ttl(carrier):
    _, _, cclient = carrier
    a = cclient.post("/api/board/mine/", BODY, format="json").json()["id"]
    FleetListing.objects.filter(pk=a).update(expires_at=timezone.now() + timedelta(minutes=5))
    cclient.post(f"/api/board/mine/{a}/extend/")
    left = FleetListing.objects.get(pk=a).expires_at - timezone.now()
    assert timedelta(hours=47) < left <= timedelta(hours=48)


def test_company_limit_and_foreign_listing_untouchable(carrier, forwarder):
    _, _, cclient = carrier
    BoardSettings.objects.all().delete()
    BoardSettings.objects.create(max_active_per_company=1)
    a = cclient.post("/api/board/mine/", BODY, format="json").json()["id"]
    assert cclient.post("/api/board/mine/", BODY, format="json").status_code == 400
    _, _, fclient = forwarder
    assert fclient.post(f"/api/board/mine/{a}/withdraw/").status_code == 404


def test_disabled_board(carrier, forwarder):
    _, _, cclient = carrier
    BoardSettings.objects.all().delete()
    BoardSettings.objects.create(enabled=False)
    assert cclient.post("/api/board/mine/", BODY, format="json").status_code == 403
    assert forwarder[2].get("/api/board/listings/").status_code == 403


def test_module_and_permission_gates(make_company, carrier):
    # без модуля forwarding витрина закрыта; без fleet - публикация
    _, _, noforward = make_company("Без экспедирования", ["logistics", "fleet"])
    assert noforward.get("/api/board/listings/").status_code == 403
    _, _, nofleet = make_company("Без парка", ["logistics", "forwarding"])
    assert nofleet.post("/api/board/mine/", BODY, format="json").status_code == 403


def test_filters(carrier, forwarder):
    _, _, cclient = carrier
    cclient.post("/api/board/mine/", BODY, format="json")
    cclient.post(
        "/api/board/mine/",
        {**BODY, "city": "Астана", "body_type": "реф", "capacity_kg": 10000},
        format="json",
    )
    _, _, f = forwarder
    get = lambda q: f.get(f"/api/board/listings/?{q}").json()["results"]  # noqa: E731
    assert len(get("city=алма")) == 1  # регистр не важен только для латиницы/ASCII в PG icontains
    assert len(get("body_type=реф")) == 1
    assert len(get("min_capacity_kg=15000")) == 1
    assert len(get(f"date={BODY['available_from']}")) == 2
    assert f.get("/api/board/listings/?min_capacity_kg=abc").status_code == 400


def test_roles_catalog():
    assert "board.view" in SYSTEM_ROLES["Менеджер"] and "board.view" in SYSTEM_ROLES["Диспетчер"]
    assert "board.publish" in SYSTEM_ROLES["Администратор"]
    assert "board.view" not in SYSTEM_ROLES["Наблюдатель"]
    assert "board.publish" not in SYSTEM_ROLES["Менеджер"]


def test_platform_settings(platform_api, admin_client):
    assert platform_api.get("/api/platform/board/").json()["ttl_hours"] == 48
    out = platform_api.patch(
        "/api/platform/board/", {"ttl_hours": 24, "enabled": False}, format="json"
    )
    assert out.json()["ttl_hours"] == 24 and out.json()["enabled"] is False
    assert (
        platform_api.patch("/api/platform/board/", {"ttl_hours": 0}, format="json").status_code
        == 400
    )
    assert admin_client.get("/api/platform/board/").status_code in (401, 403)


def test_yesterday_ok_but_older_rejected(carrier):
    _, _, client = carrier
    day = lambda n: (timezone.localdate() - timedelta(days=n)).isoformat()  # noqa: E731
    assert (
        client.post(
            "/api/board/mine/", {**BODY, "available_from": day(1)}, format="json"
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/board/mine/", {**BODY, "available_from": day(3)}, format="json"
        ).status_code
        == 400
    )


# --- Д-2.1: справочник городов и радиус -----------------------------------------------------------


def _publish(client, **over):
    resp = client.post("/api/board/mine/", {**BODY, **over}, format="json")
    assert resp.status_code == 201, resp.content
    return resp.json()


def test_city_seeded_and_listing_gets_coordinates(carrier):
    from apps.board.models import City

    assert City.objects.count() >= 90
    _, _, client = carrier
    _publish(client, city="алматы", region="")
    row = FleetListing.objects.get()
    assert row.city == "Алматы" and row.region == "Алматы" and row.lat and row.lon


def test_unknown_city_still_publishes_without_coordinates(carrier):
    _, _, client = carrier
    _publish(client, city="Село Дальнее")
    row = FleetListing.objects.get()
    assert row.city == "Село Дальнее" and row.lat is None


def test_radius_search(carrier, forwarder):
    _, _, cclient = carrier
    _publish(cclient, city="Талгар")  # ~25 км от Алматы
    _publish(cclient, city="Шымкент")  # далеко
    _publish(cclient, city="Село Дальнее")  # без координат
    _, _, fclient = forwarder
    rows = fclient.get("/api/board/listings/?city=Алматы&radius_km=100").json()["results"]
    assert [r["city"] for r in rows] == ["Талгар"]
    assert 10 <= rows[0]["distance_km"] <= 60
    wide = fclient.get("/api/board/listings/?city=Алматы&radius_km=1000").json()["results"]
    assert {r["city"] for r in wide} == {"Талгар", "Шымкент"}  # ближний первым
    assert wide[0]["city"] == "Талгар"
    assert fclient.get("/api/board/listings/?city=Неизвестно&radius_km=50").status_code == 400
    assert fclient.get("/api/board/listings/?city=Алматы&radius_km=-5").status_code == 400


def test_cities_suggest_and_platform_crud(carrier, platform_api):
    _, _, client = carrier
    rows = client.get("/api/board/cities/?q=шымк").json()["results"]
    assert rows and rows[0]["name"] == "Шымкент"
    pc = platform_api
    made = pc.post(
        "/api/platform/board/cities/",
        {"name": "Новый город", "region": "Тест", "lat": 50, "lon": 70},
        format="json",
    )
    assert made.status_code == 201, made.content
    cid = made.json()["id"]
    assert (
        pc.post(
            "/api/platform/board/cities/",
            {"name": "новый город", "lat": 1, "lon": 1},
            format="json",
        ).status_code
        == 400
    )
    assert (
        pc.patch(f"/api/platform/board/cities/{cid}/", {"lat": 51}, format="json").json()["lat"]
        == 51
    )
    assert (
        pc.patch(f"/api/platform/board/cities/{cid}/", {"lat": 999}, format="json").status_code
        == 400
    )
    assert pc.delete(f"/api/platform/board/cities/{cid}/").status_code == 204
    assert client.post("/api/platform/board/cities/", {}, format="json").status_code in (401, 403)


# --- Д-2.2: автозаполнение из рейса и машины ------------------------------------------------------


def test_suggest_from_trip_and_vehicle(carrier):
    from apps.core.tenancy import tenant_context
    from apps.fleet.models import Vehicle
    from apps.forwarding.consignments.models import ConsignmentPoint
    from apps.forwarding.tests.test_trips import make_cargos, new_trip

    company, _, client = carrier
    empty = client.get("/api/board/suggest/").json()
    assert empty["source"] == "none" and empty["vehicle"] is None

    with tenant_context(company.id):
        Vehicle.objects.create(
            plate="123ABC01", body_type="тент", capacity_kg=20000, volume_m3="82"
        )
    one = client.get("/api/board/suggest/").json()
    assert one["source"] == "vehicle" and one["vehicle"]["capacity_kg"] == 20000

    _, ids = make_cargos(company, 1)
    trip = new_trip(client, ids)
    with tenant_context(company.id):
        last = ConsignmentPoint.objects.filter(consignment_id=ids[0]).order_by("seq").last()
        last.city = "Шымкент"
        last.save()
    got = client.get("/api/board/suggest/").json()
    assert got["source"] == "trip" and got["city"] == "Шымкент"
    assert got["trip_number"] == trip["number"]
    assert got["available_from"] >= timezone.localdate().isoformat()
    assert got["vehicle"]["body_type"] == "тент"  # единственная машина компании


# --- Д-2.3: «Добавить в мои перевозчики» ----------------------------------------------------------


def test_add_to_carriers_needs_contact_and_has_no_duplicates(carrier, forwarder):
    from apps.core.tenancy import tenant_context
    from apps.forwarding.models import Carrier, Contact

    _, _, cclient = carrier
    fcompany, _, fclient = forwarder
    lid = _publish(cclient)["id"]
    url = f"/api/board/listings/{lid}/add-carrier/"
    assert fclient.post(url).status_code == 400  # контакт ещё не открывали
    assert fclient.post(f"/api/board/listings/{lid}/contact/").status_code == 200
    first = fclient.post(url)
    assert first.status_code == 201 and first.json()["created"] is True
    again = fclient.post(url)
    assert again.status_code == 200 and again.json()["carrier_id"] == first.json()["carrier_id"]
    with tenant_context(fcompany.id):
        assert Carrier.objects.filter(name="ИП Перевозчик").count() == 1
        contact = Contact.objects.get(carrier_id=first.json()["carrier_id"])
        assert contact.phone == "+77001112233"
    assert cclient.post(url).status_code == 404  # своё объявление


# --- Д-2.4: уведомления автору -------------------------------------------------------------


@pytest.fixture
def notified_carrier(make_company):
    from apps.billing.models import Plan
    from apps.core.module_services import set_company_modules

    plan = Plan.objects.get(code="start")
    Plan.objects.filter(code="start").update(modules=[*plan.modules, "notifications"])
    company, admin, client = make_company("ИП Уведомляемый", MODS)
    set_company_modules(company, [*MODS, "notifications"])
    admin.phone = "+77005556677"
    admin.save()
    return company, admin, client


def _events(client):
    return [n["event"] for n in client.get("/api/notifications/").json()["results"]]


def test_author_is_told_once_when_contact_opened(notified_carrier, forwarder):
    _, _, cclient = notified_carrier
    _, _, fclient = forwarder
    lid = _publish(cclient)["id"]
    assert _events(cclient) == []
    fclient.post(f"/api/board/listings/{lid}/contact/")
    fclient.post(f"/api/board/listings/{lid}/contact/")  # повтор не дублирует сигнал
    assert _events(cclient) == ["board.contact_opened"]
    body = cclient.get("/api/notifications/").json()["results"][0]
    assert "ТОО Экспедитор" in body["body"]


def test_still_free_reminder_once_per_term_and_again_after_extend(notified_carrier):
    from apps.board.models import FleetListing as FL
    from apps.board.reminders import send_still_free_reminders

    _, _, cclient = notified_carrier
    lid = _publish(cclient)["id"]
    ends = FL.objects.get(pk=lid).expires_at
    assert send_still_free_reminders(ends - timedelta(hours=30)) == 0  # до конца больше суток
    soon = ends - timedelta(hours=18)
    assert send_still_free_reminders(soon) == 1
    assert send_still_free_reminders(soon) == 0
    assert "board.still_free" in _events(cclient)
    cclient.post(f"/api/board/mine/{lid}/extend/")
    later = FL.objects.get(pk=lid).expires_at - timedelta(hours=18)
    assert send_still_free_reminders(later) == 1  # новый срок — новое напоминание
    cclient.post(f"/api/board/mine/{lid}/withdraw/")
    assert send_still_free_reminders(later) == 0


def test_past_date_leaves_the_board_and_extension_respects_the_limit(carrier):
    from django.utils.timezone import localdate

    from apps.board import services

    company, _, client = carrier
    first = client.post("/api/board/mine/", BODY, format="json").json()["id"]
    assert services.active_listings().filter(company=company).count() == 1
    FleetListing.objects.filter(pk=first).update(available_to=localdate() - timedelta(days=1))
    assert services.active_listings().filter(company=company).count() == 0
    # погасшая публикация при продлении снова занимает место в лимите
    FleetListing.objects.filter(pk=first).update(
        available_to=None, expires_at=timezone.now() - timedelta(hours=1)
    )
    BoardSettings.objects.update(max_active_per_company=1)
    assert client.post("/api/board/mine/", BODY, format="json").status_code == 201
    assert client.post(f"/api/board/mine/{first}/extend/", {}, format="json").status_code == 400


def test_blocked_company_is_not_on_the_board(carrier):
    from apps.billing.services import get_subscription
    from apps.board import services

    company, _, client = carrier
    client.post("/api/board/mine/", BODY, format="json")
    sub = get_subscription(company)
    type(sub).objects.filter(pk=sub.pk).update(status="blocked")
    assert services.active_listings().count() == 0
