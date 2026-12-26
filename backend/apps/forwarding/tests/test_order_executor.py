"""Исполнитель заказа: своя машина считается так же, как перевозчик; быстрые вкладки по статусам."""

import pytest

from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import tenant_context
from apps.fleet.models import Vehicle
from apps.forwarding.models import Consignment, Trip
from apps.forwarding.tests.test_orders import _svc_cargo, make_order
from apps.forwarding.tests.test_trips import svc_create

pytestmark = pytest.mark.django_db


def order_in_trip(company, **trip):
    order = make_order(company, consignments=[_svc_cargo()])
    with tenant_context(company.id):
        ids = list(Consignment.objects.filter(order=order).values_list("pk", flat=True))
    t = svc_create(company, ids)
    with tenant_context(company.id):
        Trip.objects.filter(pk=t.pk).update(carrier=None, **trip)
    return order


def test_own_vehicle_counts_as_executor(make_company):
    company, _, api = make_company("Свой парк", modules=["logistics", "fleet", "forwarding"])
    with tenant_context(company.id):
        truck = Vehicle.objects.create(plate="111DEM01")
    own = order_in_trip(company, vehicle=truck)
    nobody = order_in_trip(company)
    rows = {r["id"]: r for r in api.get("/api/orders/").json()["results"]}
    assert rows[own.pk]["has_carrier"] is True and rows[own.pk]["own_vehicles"] == ["111DEM01"]
    assert rows[nobody.pk]["has_carrier"] is False and rows[nobody.pk]["own_vehicles"] == []
    unassigned = api.get("/api/orders/?unassigned=1").json()["results"]
    assert [r["id"] for r in unassigned] == [nobody.pk]
    board = api.get("/api/orders/board/").json()
    cards = {c["id"]: c for col in board for c in col["orders"]}
    assert cards[own.pk]["own_vehicles"] == ["111DEM01"] and cards[own.pk]["has_carrier"] is True


def test_status_counts_follow_filters_but_not_status(make_company):
    company, _, api = make_company("Вкладки")
    make_order(company, consignments=[_svc_cargo()])
    make_order(company, consignments=[_svc_cargo()])
    data = api.get("/api/orders/status-counts/").json()
    assert data["total"] == 2 and data["unassigned"] == 2
    new = next(s for s in data["by_status"] if s["count"])
    assert new["count"] == 2
    # выбранный статус не сужает числа вкладок, поиск - сужает
    assert api.get(f"/api/orders/status-counts/?status={new['status_id']}").json()["total"] == 2
    assert api.get("/api/orders/status-counts/?q=нет-такого").json()["total"] == 0


def test_status_counts_need_only_orders_view(make_company):
    from rest_framework.test import APIClient

    from apps.core.api.auth import issue_tokens
    from apps.core.models import Membership, Role, User

    company, _, _ = make_company("Права")
    user = User.objects.create_user(email="viewer@orders.kz", password="Str0ng-pass-91")
    with tenant_context(company.id):
        role = Role.objects.create(name="Только заказы", permissions=["orders.view"])
    Membership.objects.create(user=user, company=company, role=role)
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.id)['access']}")
    assert api.get("/api/orders/status-counts/").status_code == 200


def test_order_progress_steps_and_next(make_company):
    from apps.forwarding.models import Carrier
    from apps.forwarding.tests.test_orders import hv

    company, _, api = make_company("Этапы", modules=["logistics", "forwarding", "finance"])
    bare = make_order(company, consignments=[_svc_cargo()])
    moving = make_order(company, consignments=[_svc_cargo()])
    with tenant_context(company.id):
        carrier = Carrier.objects.create(name="ТОО Перевозчик")
        ids = list(Consignment.objects.filter(order=moving).values_list("pk", flat=True))
    trip = svc_create(company, ids)

    def progress():
        url = f"/api/orders/progress/?ids={bare.pk},{moving.pk}"
        return api.get(url).json()

    data = progress()
    assert data[str(bare.pk)]["steps"][-1] == "payment"
    assert data[str(bare.pk)]["done"] == 1
    assert data[str(bare.pk)]["next"] == {"code": "create_trip", "step": "vehicle"}
    assert data[str(moving.pk)]["next"]["code"] == "assign_executor"

    def set_trip(status_name):
        with tenant_context(company.id):
            Trip.objects.filter(pk=trip.pk).update(
                carrier=carrier, status=hv(company, "trip_status", status_name)
            )

    set_trip("Планируется")
    nxt = progress()[str(moving.pk)]
    assert nxt["done"] == 2 and nxt["next"]["code"] == "confirm_vehicle"
    assert nxt["next"]["trip"]["id"] == trip.pk
    set_trip("В пути")
    assert progress()[str(moving.pk)]["next"]["code"] == "mark_arrived"
    set_trip("Выгрузка")
    assert progress()[str(moving.pk)]["next"]["code"] == "finish_trip"
    set_trip("Завершён")
    nxt = progress()[str(moving.pk)]
    assert nxt["done"] == 5 and nxt["next"] == {"code": "issue_invoice", "step": "invoice"}


def test_trip_status_counts(make_company):
    company, _, api = make_company("Рейсы-вкладки")
    order_in_trip(company)
    order_in_trip(company)
    data = api.get("/api/trips/status-counts/").json()
    assert data["total"] == 2 and data["consolidated"] == 0
    first = next(s for s in data["by_status"] if s["count"])
    assert first["count"] == 2
    assert api.get(f"/api/trips/status-counts/?status={first['status_id']}").json()["total"] == 2
    assert api.get("/api/trips/status-counts/?q=нет-такого").json()["total"] == 0


def test_cargo_in_trip_filter(make_company):
    company, _, api = make_company("Грузы-вкладки")
    moving = order_in_trip(company)
    waiting = make_order(company, consignments=[_svc_cargo()])
    in_trip = api.get("/api/consignments/?in_trip=1").json()["results"]
    queue = api.get("/api/consignments/?without_trip=1").json()["results"]
    assert {r["order"] for r in in_trip} == {moving.pk}
    assert {r["order"] for r in queue} == {waiting.pk}


def test_party_summary_and_debt_filter(make_company):
    from apps.finance.tests.helpers import issue_invoice

    company, _, api = make_company("Долги", modules=["logistics", "forwarding", "finance"])
    order = make_order(company, consignments=[_svc_cargo()])
    with tenant_context(company.id):
        from apps.forwarding.models import Client

        Client.objects.create(name="ТОО Без долга", status="inactive")
    issue_invoice(company, order=order)
    data = api.get("/api/clients/summary/").json()
    assert data["total"] == 2 and data["active"] == 1 and data["inactive"] == 1
    assert data["with_debt"] == 1 and list(data["debts"]) == [str(order.client_id)]
    rows = api.get("/api/clients/?has_debt=1").json()["results"]
    assert [r["id"] for r in rows] == [order.client_id]
    assert api.get("/api/carriers/summary/").status_code == 200


def test_vehicle_and_driver_current_trip(make_company):
    from apps.drivers.models import Driver

    company, _, api = make_company("Сейчас", modules=["logistics", "fleet", "drivers"])
    with tenant_context(company.id):
        truck = Vehicle.objects.create(plate="777NOW01")
        idle = Vehicle.objects.create(plate="888NOW02")
        driver = Driver.objects.create(full_name="Иван Сейчас", phone="+77010000009")
    order_in_trip(company, vehicle=truck, driver=driver)
    vehicles = {v["plate"]: v for v in api.get("/api/vehicles/").json()["results"]}
    assert vehicles["777NOW01"]["current_trip"]["number"].endswith("-1")
    assert vehicles["888NOW02"]["current_trip"] is None
    drivers = api.get("/api/drivers/").json()["results"]
    assert drivers[0]["current_trip"]["id"] == vehicles["777NOW01"]["current_trip"]["id"]
    assert idle.pk
    # страница машины и водителя: «Сейчас» тоже приходит
    trip_id = vehicles["777NOW01"]["current_trip"]["id"]
    assert api.get(f"/api/vehicles/{truck.pk}/").json()["current_trip"]["id"] == trip_id
    assert api.get(f"/api/vehicles/{idle.pk}/").json()["current_trip"] is None
    assert api.get(f"/api/drivers/{driver.pk}/").json()["current_trip"]["id"] == trip_id
    # запланировали следующий рейс, а первый едет: «Сейчас» - тот, что едет
    order_in_trip(company, vehicle=truck, driver=driver)
    with tenant_context(company.id):
        moving = HandbookValue.objects.get(handbook__code="trip_status", code="IN_PROGRESS")
        Trip.objects.filter(pk=trip_id).update(status=moving)
    assert api.get(f"/api/vehicles/{truck.pk}/").json()["current_trip"]["id"] == trip_id
    assert api.get(f"/api/drivers/{driver.pk}/").json()["current_trip"]["id"] == trip_id


def test_carrier_trips_count(make_company):
    from apps.forwarding.models import Carrier

    company, _, api = make_company("Рейсы перевозчика", modules=["logistics", "forwarding"])
    orders = [make_order(company, consignments=[_svc_cargo()]) for _ in range(3)]
    with tenant_context(company.id):
        carrier = Carrier.objects.create(name="ИП Рейсов")
        Carrier.objects.create(name="ИП Без рейсов")
    trips = []
    for order in orders:
        with tenant_context(company.id):
            ids = list(Consignment.objects.filter(order=order).values_list("pk", flat=True))
        trips.append(svc_create(company, ids))
    with tenant_context(company.id):
        Trip.objects.filter(pk__in=[t.pk for t in trips]).update(carrier=carrier)
        Trip.objects.get(pk=trips[2].pk).delete()
    rows = {r["name"]: r["trips_count"] for r in api.get("/api/carriers/").json()["results"]}
    assert rows == {"ИП Рейсов": 2, "ИП Без рейсов": 0}
    assert api.get(f"/api/carriers/{carrier.pk}/").json()["trips_count"] == 2


def test_trips_filter_by_driver_and_vehicle(make_company):
    from apps.drivers.models import Driver

    company, _, api = make_company("Рейсы водителя", modules=["logistics", "fleet", "drivers"])
    orders = [make_order(company, consignments=[_svc_cargo()]) for _ in range(2)]
    trips = []
    for order in orders:
        with tenant_context(company.id):
            ids = list(Consignment.objects.filter(order=order).values_list("pk", flat=True))
        trips.append(svc_create(company, ids))
    with tenant_context(company.id):
        driver = Driver.objects.create(full_name="Иван Рейсов", phone="+77010000011")
        truck = Vehicle.objects.create(plate="777FLT01")
        Trip.objects.filter(pk=trips[0].pk).update(driver=driver, vehicle=truck)
    by_driver = api.get(f"/api/trips/?driver={driver.pk}").json()["results"]
    assert [r["id"] for r in by_driver] == [trips[0].pk]
    by_vehicle = api.get(f"/api/trips/?vehicle={truck.pk}").json()["results"]
    assert [r["id"] for r in by_vehicle] == [trips[0].pk]


def test_loads_plan(make_company):
    from datetime import timedelta

    from django.utils import timezone

    company, _, api = make_company("План", modules=["logistics", "fleet", "forwarding"])
    soon = timezone.now() + timedelta(days=2)
    later = soon + timedelta(days=1)
    cargo = lambda: _svc_cargo(  # noqa: E731
        points=[
            {"kind": "load", "window_from": soon.isoformat(), "city": "Астана"},
            {"kind": "unload", "window_from": later.isoformat(), "city": "Актау"},
        ]
    )
    busy_order = make_order(company, consignments=[cargo()])
    waiting = make_order(company, consignments=[cargo()])
    with tenant_context(company.id):
        truck = Vehicle.objects.create(plate="333PLN03")
        broken = Vehicle.objects.create(plate="222PLN02", status=Vehicle.REPAIR)
        Vehicle.objects.create(plate="999TRL09", kind=Vehicle.TRAILER)
        ids = list(Consignment.objects.filter(order=busy_order).values_list("pk", flat=True))
    trip = svc_create(company, ids)
    with tenant_context(company.id):
        Trip.objects.filter(pk=trip.pk).update(vehicle=truck)
    data = api.get("/api/dashboard/loads-plan/").json()
    assert len(data["days"]) == 8
    rows = {v["plate"]: v for v in data["vehicles"]}
    assert set(rows) == {"222PLN02", "333PLN03"}  # прицепы не показываются
    assert rows["222PLN02"]["blocked"] and rows["222PLN02"]["blocked_reason"] == "repair"
    [bar] = rows["333PLN03"]["trips"]
    assert bar["id"] == trip.pk and bar["route"] == "Астана → Актау"
    assert bar["start"] < bar["end"] and not bar["moving"]
    assert [q["order"] for q in data["queue"]] == [waiting.pk] and data["queue_total"] == 1
    assert broken.pk
    # выгрузка по плану уже прошла, а рейс не завершён - полоса тянется до сегодня
    past = timezone.now() - timedelta(days=5)
    with tenant_context(company.id):
        from apps.forwarding.consignments.models import ConsignmentPoint

        points = ConsignmentPoint.objects.filter(consignment_id__in=ids)
        points.update(window_from=past, window_to=None)
    plan = api.get("/api/dashboard/loads-plan/").json()
    [bar] = {v["plate"]: v for v in plan["vehicles"]}["333PLN03"]["trips"]
    assert bar["end"] == data["days"][0]
    # у остановок груза ещё нет дат: в очередь не попадает, дашборд открывается
    with tenant_context(company.id):
        ConsignmentPoint.objects.filter(consignment__order=waiting).update(window_from=None)
    r = api.get("/api/dashboard/loads-plan/")
    assert r.status_code == 200 and r.json()["queue"] == []


def test_trips_stage_filter_matches_dashboard(make_company):
    """«Сейчас» на дашборде: «в пути» = в пути + выгрузка; список ?stage= показывает те же рейсы."""
    from apps.core.handbooks.models import HandbookValue

    company, _, api = make_company("Этапы", modules=["logistics", "forwarding"])
    orders = [make_order(company, consignments=[_svc_cargo()]) for _ in range(3)]
    trips = []
    for order in orders:
        with tenant_context(company.id):
            ids = list(Consignment.objects.filter(order=order).values_list("pk", flat=True))
        trips.append(svc_create(company, ids))
    with tenant_context(company.id):
        code = {v.code: v for v in HandbookValue.objects.filter(handbook__code="trip_status")}
        Trip.objects.filter(pk=trips[0].pk).update(status=code["IN_PROGRESS"])
        Trip.objects.filter(pk=trips[1].pk).update(status=code["UNLOADING"])
    moving = api.get("/api/trips/?stage=moving").json()
    assert sorted(r["id"] for r in moving["results"]) == sorted([trips[0].pk, trips[1].pk])
    waiting = api.get("/api/trips/?stage=waiting").json()
    assert [r["id"] for r in waiting["results"]] == [trips[2].pk]
    counts = api.get("/api/trips/status-counts/?stage=moving").json()
    assert counts["total"] == 3  # вкладки считают без этапа, как и без статуса
