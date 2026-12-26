"""«Карман» владельца-водителя: быстрый рейс, расходы, машина, итоги."""

from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.billing.models import Plan
from apps.core.api.auth import issue_tokens
from apps.core.models import Membership, Role, User
from apps.core.module_services import set_company_modules
from apps.core.tenancy import tenant_context
from apps.drivers.models import Driver
from apps.drivers.tests.test_mobile import JPEG, TRIPS, fake_ocr  # noqa: F401
from apps.finance.models import Expense
from apps.fleet.models import FuelFill, ServiceRecord, Vehicle

pytestmark = pytest.mark.django_db

POCKET = "/api/pocket/"
OWNER_PERMS = [
    "driver.use", "orders.view", "orders.create", "trips.view", "trips.create", "trips.update",
    "finance.view", "finance.create", "finance.update", "fleet.view", "fleet.create", "ocr.view",
    "ocr.create",
]  # fmt: skip
MODULES = ["logistics", "finance", "fleet", "drivers", "driver_app", "documents", "ocr"]


@pytest.fixture
def solo(make_company):
    """Владелец-водитель: роль с правами на рейсы, финансы и автопарк + карточка водителя."""
    plan = Plan.objects.get(code="start")
    Plan.objects.filter(code="start").update(modules=sorted({*plan.modules, *MODULES}))
    company, admin, admin_api = make_company("Solo", modules=["logistics"])
    set_company_modules(company, MODULES)
    user = User.objects.create_user(
        phone="+77005550000", password="Solo-pass-2026!x", full_name="Ержан"
    )
    with tenant_context(company.id):
        role = Role.objects.create(name="Владелец-водитель", permissions=OWNER_PERMS)
        driver = Driver.objects.create(full_name="Ержан", phone="+77005550000", user=user)
        tractor = Vehicle.objects.create(
            plate="886AIA14", kind="tractor", initial_odometer_km=100000
        )
        trailer = Vehicle.objects.create(plate="TR123", kind="trailer")
    Membership.objects.create(user=user, company=company, role=role)
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.id)['access']}")
    return company, api, driver, tractor, trailer


def quick(api, **extra):
    body = {
        "from_city": "Алматы", "to_city": "Астана", "client_name": "ТОО Кайрат-Трейд",
        "rate": "450000", **extra,
    }  # fmt: skip
    return api.post(f"{POCKET}trips/", body, format="json")


def test_meta_and_permissions(solo):
    company, api, driver, tractor, trailer = solo
    meta = api.get(f"{POCKET}meta/").json()
    assert meta["vehicle"]["plate"] == "886AIA14" and meta["trailer"]["plate"] == "TR123"
    assert {"FUEL", "ROAD"} <= {c["code"] for c in meta["categories"]}
    assert "KZT" in meta["currencies"] and meta["base_currency"] == "KZT"
    # обычный водитель (роль только с driver.use) «кармана» не видит
    plain = User.objects.create_user(phone="+77005551111", password="Plain-pass-2026!x")
    with tenant_context(company.id):
        Driver.objects.create(full_name="Наёмный", user=plain)
        role = Role.objects.get(name="Водитель")
    Membership.objects.create(user=plain, company=company, role=role)
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(plain, company.id)['access']}")
    assert client.get(f"{POCKET}meta/").status_code == 403
    assert client.post(f"{POCKET}trips/", {}, format="json").status_code == 403


def test_quick_trip_creates_trip_for_the_driver_and_repeat_list(solo):
    company, api, driver, tractor, trailer = solo
    r = quick(api)
    assert r.status_code == 201, r.content
    card = r.json()
    assert card["from_city"] == "Алматы" and card["to_city"] == "Астана"
    assert card["vehicle_plate"] == "886AIA14" and card["trailer_plate"] == "TR123"
    upcoming = api.get(f"{TRIPS}?scope=upcoming").json()["results"]
    assert [t["id"] for t in upcoming] == [card["id"]]
    # повтор: заказчик найден по названию без учёта регистра, дубля клиента нет
    again = quick(api, client_name="тоо кайрат-трейд", rate="500000")
    assert again.status_code == 201
    from apps.forwarding.models import Client

    with tenant_context(company.id):
        assert Client.objects.count() == 1
    recent = api.get(f"{POCKET}trips/recent/").json()["results"]
    assert recent == [
        {
            "from_city": "Алматы",
            "to_city": "Астана",
            "client_name": "ТОО Кайрат-Трейд",
            "rate": "500000.00",
            "currency": "KZT",
        }
    ]
    bad = api.post(
        f"{POCKET}trips/", {"from_city": " ", "to_city": "X", "client_name": "Y"}, format="json"
    )
    assert bad.status_code == 400 and "from_city" in bad.json()


def test_expenses_create_list_delete(solo):
    company, api, driver, tractor, trailer = solo
    r = api.post(
        f"{POCKET}expenses/",
        {"category": "ROAD", "amount": "4200", "title": "Платная дорога"},
        format="json",
    )
    assert r.status_code == 201, r.content
    exp_id = r.json()["id"]
    api.post(f"{POCKET}expenses/", {"category": "FUEL", "amount": "37 355,50"}, format="json")
    month = api.get(f"{POCKET}expenses/").json()
    assert month["total"] == "41555.50" and len(month["results"]) == 2
    assert [s["category"] for s in month["shares"]] == ["Топливо", "Дороги и сборы"]
    assert (
        api.post(
            f"{POCKET}expenses/", {"category": "NOPE", "amount": "1"}, format="json"
        ).status_code
        == 400
    )
    assert (
        api.post(
            f"{POCKET}expenses/", {"category": "FUEL", "amount": "0"}, format="json"
        ).status_code
        == 400
    )
    assert api.get(f"{POCKET}expenses/?month=bad").status_code == 400
    assert api.delete(f"{POCKET}expenses/{exp_id}/").status_code == 204
    assert api.get(f"{POCKET}expenses/").json()["total"] == "37355.50"
    # прошлый месяц пуст
    assert api.get(f"{POCKET}expenses/?month=2020-01").json()["results"] == []


def test_receipt_is_checked_by_person_before_expense(solo, fake_ocr):  # noqa: F811
    from django.core.files.uploadedfile import SimpleUploadedFile

    company, api, driver, tractor, trailer = solo
    r = api.post(
        f"{POCKET}expenses/receipt/",
        {"file": SimpleUploadedFile("c.jpg", JPEG, content_type="image/jpeg")},
        format="multipart",
    )
    assert r.status_code == 201, r.content
    body = r.json()
    assert body["status"] == "done" and body["fields"]["amount"] == "37355.00"
    assert body["currency"] == "KZT" and body["same_exists"] is False
    with tenant_context(company.id):
        assert not Expense.objects.exists() and not FuelFill.objects.exists()
    # человек исправил сумму и подтвердил; повторное нажатие второй расход не создаёт
    send = {"category": "FUEL", "amount": "37000", "liters": body["fields"]["liters"],
            "receipt": body["document"]}  # fmt: skip
    first = api.post(f"{POCKET}expenses/", send, format="json")
    assert first.status_code == 201 and first.json()["amount"] == "37000.00", first.content
    assert api.post(f"{POCKET}expenses/", send, format="json").json()["id"] == first.json()["id"]
    assert api.post(
        f"{POCKET}expenses/", {**send, "receipt": 10**6}, format="json"
    ).status_code == 400
    with tenant_context(company.id):
        fill = FuelFill.objects.get()
        assert str(fill.liters) == "120.50" and fill.vehicle_id == tractor.pk and fill.expense_id
        assert Expense.objects.filter(status="active").count() == 1


def test_vehicle_service_and_documents(solo):
    company, api, driver, tractor, trailer = solo
    from apps.fleet.models import Insurance

    with tenant_context(company.id):
        Insurance.objects.create(
            vehicle=tractor, kind="osago", expires_at=timezone.localdate() + timedelta(days=18)
        )
    state = api.get(f"{POCKET}vehicle/").json()
    assert state["vehicle"]["plate"] == "886AIA14" and state["odometer_km"] == 100000
    assert state["documents"][0]["title"] == "ОСАГО" and state["documents"][0]["days_left"] == 18
    assert state["next_service"] is None
    r = api.post(
        f"{POCKET}vehicle/service/",
        {"kind": "oil", "title": "Замена масла", "amount": "42000", "odometer_km": 100200,
         "next_due_km": 110000},
        format="json",
    )  # fmt: skip
    assert r.status_code == 201, r.content
    after = r.json()
    assert (
        after["next_service"]["km_left"] == 10000 - 0
        and after["history"][0]["amount"] == "42000.00"
    )
    with tenant_context(company.id):
        record = ServiceRecord.objects.get()
        assert record.expense_id and record.expense.category.code == "MAINTENANCE"
    assert api.post(f"{POCKET}vehicle/service/", {"kind": "nope"}, format="json").status_code == 400


def test_summary_counts_income_expenses_km_and_fuel(solo):
    company, api, driver, tractor, trailer = solo
    trip = quick(api, rate="450000").json()
    url = f"{TRIPS}{trip['id']}/action/"
    assert api.post(url, {"action": "start"}, format="json").status_code == 200
    done = api.post(url, {"action": "complete", "vehicle_km": 100600}, format="json")
    assert done.status_code == 200, done.content
    api.post(
        f"{POCKET}expenses/",
        {"category": "FUEL", "amount": "60000", "trip": trip["id"]},
        format="json",
    )
    with tenant_context(company.id):
        FuelFill.objects.create(vehicle=tractor, filled_at=timezone.now(), liters="150")
    s = api.get(f"{POCKET}summary/").json()
    assert s["trips_count"] == 1 and s["income"] == "450000.00" and s["expenses"] == "60000.00"
    assert s["profit"] == "390000.00" and s["km"] == 600
    assert s["fuel_per_100km"] == "25.00" and s["cost_per_km"] == "100.00"
    assert s["trips"][0]["profit"] == "390000.00" and "Астана" in s["trips"][0]["route"]


def test_summary_converts_currency_or_shows_it_separately(solo):
    from apps.core.handbooks.models import HandbookValue
    from apps.finance.models import ExchangeRate

    company, api, *_ = solo
    trip = quick(api, rate="450000").json()
    url = f"{TRIPS}{trip['id']}/action/"
    api.post(url, {"action": "start"}, format="json")
    api.post(url, {"action": "complete", "vehicle_km": 100600}, format="json")
    with tenant_context(company.id):
        for code, rate in (("RUB", "6"), ("USD", "500")):
            currency = HandbookValue.objects.get(handbook__code="currency", code=code)
            ExchangeRate.objects.create(currency=currency, date=timezone.localdate(), rate=rate)
    body = {"category": "OTHER", "trip": trip["id"]}
    for amount, currency in (("1000", "RUB"), ("10", "USD")):
        r = api.post(
            f"{POCKET}expenses/", {**body, "amount": amount, "currency": currency}, format="json"
        )
        assert r.status_code == 201, r.content
    with tenant_context(company.id):  # курс убрали: сумма не пропадает, а показывается отдельно
        ExchangeRate.objects.filter(currency__code="USD").delete()
    s = api.get(f"{POCKET}summary/").json()
    assert s["expenses"] == "6000.00" and s["profit"] == "444000.00"
    assert s["trips"][0]["profit"] == "444000.00"
    assert s["other"] == [{"currency": "USD", "income": "0.00", "expenses": "10.00"}]
    month = api.get(f"{POCKET}expenses/").json()
    assert month["total"] == "6000.00" and month["other"] == s["other"]


def test_income_of_an_order_in_two_trips_is_not_doubled(solo):
    from apps.drivers.pocket import trip_shares
    from apps.forwarding.models import Trip, TripConsignment

    company, api, *_ = solo
    first = quick(api, rate="100.01").json()["id"]
    second = quick(api, rate="50").json()["id"]
    with tenant_context(company.id):
        cargo = TripConsignment.objects.get(trip_id=first).consignment
        TripConsignment.objects.filter(trip_id=second).update(consignment=cargo)
        trips = list(Trip.objects.filter(pk__in=[first, second]))
        shares = {k: [str(a) for _, a in v] for k, v in trip_shares(trips).items()}
    assert shares == {first: ["50.00"], second: ["50.01"]}


def test_next_service_is_the_nearest_one(solo):
    company, api, driver, tractor, _ = solo
    today = timezone.localdate()
    with tenant_context(company.id):
        for title, extra in (
            ("Масло", {"next_due_km": 100500}), ("Осмотр", {"next_due_km": 130000}),
            ("Тормоза", {"next_due_date": today + timedelta(days=40)}),
        ):  # fmt: skip
            ServiceRecord.objects.create(
                vehicle=tractor, title=title, kind="other", status="done", done_date=today, **extra
            )
    quick(api)
    nearest = api.get(f"{POCKET}vehicle/").json()["next_service"]
    assert nearest["title"] == "Масло" and nearest["km_left"] == 500
