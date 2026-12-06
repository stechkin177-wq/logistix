"""Паритет по блоку «Заказы, грузы, рейсы»: поля груза, параметры груза, адреса, поля рейса,
экспорты, фильтры и подробные услуги."""

from decimal import Decimal
from io import BytesIO

import pytest
from openpyxl import load_workbook

from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import tenant_context
from apps.forwarding.models import Carrier, Contact, PartyAddress
from apps.forwarding.tests.test_orders import (
    CONSIGNMENTS,
    ORDERS,
    cargo,
    hv,
    make_client,
    make_order,
    new_order,
)
from apps.forwarding.tests.test_trips import TRIPS, make_cargos, new_trip

pytestmark = pytest.mark.django_db


def first_hv(company, handbook):
    """Любое значение справочника компании (по порядку)."""
    with tenant_context(company.id):
        return HandbookValue.objects.filter(handbook__code=handbook).order_by("id").first()


@pytest.fixture
def one_client(company):
    return make_client(company)


# --- A3: поля груза ---


def test_cargo_new_fields_and_attributes(admin_client, company, one_client):
    attr = first_hv(company, "cargo_attribute").pk
    eur = first_hv(company, "currency").pk
    order = new_order(
        admin_client,
        one_client,
        consignments=[
            cargo(
                container_number="MSKU1234567",
                waybill="CMR-77",
                temperature="+2..+6",
                insurance="Полная",
                cargo_value="1000.50",
                cargo_value_currency=eur,
                attributes=[attr],
            )
        ],
    )
    c = order["consignments"][0]
    assert c["container_number"] == "MSKU1234567"
    assert c["insurance"] == "Полная"
    assert c["attributes"] == [attr]
    # карточка груза отдаёт те же поля
    r = admin_client.get(f"{CONSIGNMENTS}{c['id']}/")
    assert r.status_code == 200
    assert r.data["waybill"] == "CMR-77"
    assert r.data["attribute_names"]


def test_cargo_value_cannot_be_negative(admin_client, company, one_client):
    r = admin_client.post(
        ORDERS,
        {"client": one_client.pk, "consignments": [cargo(cargo_value="-1")]},
        format="json",
    )
    assert r.status_code == 400


# --- A3: параметры груза ---


def test_boxes_replace_and_summary(admin_client, company, one_client):
    order = new_order(admin_client, one_client, consignments=[cargo()])
    cid = order["consignments"][0]["id"]
    url = f"{CONSIGNMENTS}{cid}/boxes/"
    items = [
        {"weight_kg": "100", "quantity": 2, "volume_m3": "1.5", "ldm": "0.4"},
        {"weight_kg": "50.5", "quantity": 1, "volume_m3": "0.5"},
    ]
    r = admin_client.put(url, {"boxes": items}, format="json")
    assert r.status_code == 200, r.content
    assert r.data["summary"]["places"] == 3
    assert Decimal(str(r.data["summary"]["weight_kg"])) == Decimal("250.5")
    assert Decimal(str(r.data["summary"]["volume_m3"])) == Decimal("3.5")
    got = admin_client.get(url).data
    assert len(got["boxes"]) == 2
    # обновление по id и удаление лишних
    keep = got["boxes"][0]
    r = admin_client.put(
        url,
        {"boxes": [{"id": keep["id"], "weight_kg": "10", "quantity": 1}]},
        format="json",
    )
    assert r.status_code == 200
    assert len(admin_client.get(url).data["boxes"]) == 1
    # вес груза пересчитан
    assert Decimal(str(admin_client.get(f"{CONSIGNMENTS}{cid}/").data["weight_kg"])) == 10


def test_boxes_quantity_must_be_positive(admin_client, company, one_client):
    order = new_order(admin_client, one_client, consignments=[cargo()])
    cid = order["consignments"][0]["id"]
    r = admin_client.put(
        f"{CONSIGNMENTS}{cid}/boxes/",
        {"boxes": [{"weight_kg": "1", "quantity": 0}]},
        format="json",
    )
    assert r.status_code == 400


def test_boxes_need_update_right(company, one_client, admin_client):
    from apps.forwarding.tests.test_parties import client_with_role

    order = new_order(admin_client, one_client, consignments=[cargo()])
    cid = order["consignments"][0]["id"]
    _, viewer = client_with_role(company, "Наблюдатель")
    assert viewer.get(f"{CONSIGNMENTS}{cid}/boxes/").status_code == 200
    r = viewer.put(f"{CONSIGNMENTS}{cid}/boxes/", {"boxes": []}, format="json")
    assert r.status_code == 403


# --- A4: место точки и адреса ---


def test_point_place_saved(admin_client, company, one_client):
    c = cargo()
    c["points"][0]["place"] = "Склад №5"
    order = new_order(admin_client, one_client, consignments=[c])
    pts = order["consignments"][0]["points"]
    assert any(p["place"] == "Склад №5" for p in pts)


def test_party_address_crud_and_single_owner(admin_client, company, one_client):
    r = admin_client.post(
        "/api/addresses/",
        {"client": one_client.pk, "kind": "load", "city": "Астана", "street": "Абая 1"},
        format="json",
    )
    assert r.status_code == 201, r.content
    aid = r.data["id"]
    listed = admin_client.get(f"/api/addresses/?client={one_client.pk}")
    assert listed.status_code == 200
    assert aid in [a["id"] for a in listed.data]
    # без владельца и с двумя владельцами - ошибка
    with tenant_context(company.id):
        carrier = Carrier.objects.create(name="П")
    assert admin_client.post("/api/addresses/", {"city": "X"}, format="json").status_code == 400
    r = admin_client.post(
        "/api/addresses/",
        {"client": one_client.pk, "carrier": carrier.pk, "city": "X"},
        format="json",
    )
    assert r.status_code == 400
    assert admin_client.delete(f"/api/addresses/{aid}/").status_code == 204
    with tenant_context(company.id):
        assert PartyAddress.objects.count() == 0


# --- A5: поля рейса ---


def test_trip_new_fields(admin_client, company):
    _, ids = make_cargos(company)
    with tenant_context(company.id):
        carrier = Carrier.objects.create(name="Пер")
        contact = Contact.objects.create(carrier=carrier, name="Иван")
    t = new_trip(
        admin_client,
        ids,
        carrier=carrier.pk,
        carrier_contact=contact.pk,
        own_transport=True,
        carrier_ref="№ 55",  # устаревшее поле игнорируется
        note="Позвонить",
        driver_phone="+7 700 000 00 00",
        trailer_plate="123ABC01",
        transport_type=first_hv(company, "transport_type").pk,
    )
    assert t["own_transport"] is True
    assert "carrier_ref" not in t  # поле снято: ни в ответе, ни в приёме
    assert t["carrier_contact"] == contact.pk
    assert t["transport_type"]


def test_trip_contact_must_belong_to_carrier(admin_client, company):
    _, ids = make_cargos(company)
    with tenant_context(company.id):
        a = Carrier.objects.create(name="A")
        b = Carrier.objects.create(name="B")
        contact = Contact.objects.create(carrier=b, name="Чужой")
    r = admin_client.post(
        TRIPS, {"consignments": ids, "carrier": a.pk, "carrier_contact": contact.pk}, format="json"
    )
    assert r.status_code == 400


# --- A7: фильтр консолидации и экспорты ---


def test_only_consolidated_filter(admin_client, company):
    _, ids1 = make_cargos(company)
    _, ids2 = make_cargos(company)
    new_trip(admin_client, ids1 + ids2)  # сборный рейс двух заказов
    _, lone = make_cargos(company)
    r = admin_client.get(CONSIGNMENTS, {"only_consolidated": "1"})
    assert r.status_code == 200
    got = {c["id"] for c in (r.data.get("results") or r.data)}
    assert set(ids1 + ids2) <= got
    assert not set(lone) & got


def _sheet(resp):
    assert resp.status_code == 200, resp.content
    return list(load_workbook(BytesIO(resp.content)).active.values)


def test_export_consignments_and_trips(admin_client, company):
    _, ids = make_cargos(company, n=2)
    new_trip(admin_client, ids)
    rows = _sheet(admin_client.get(f"{CONSIGNMENTS}export/"))
    assert len(rows) == 3  # шапка + 2 груза
    rows = _sheet(admin_client.get(f"{TRIPS}export/"))
    assert len(rows) == 2


def test_export_respects_permissions(company, admin_client):
    from apps.forwarding.tests.test_parties import client_with_role

    _, nobody = client_with_role(company, "Водитель")
    assert nobody.get(f"{CONSIGNMENTS}export/").status_code == 403
    assert nobody.get(f"{TRIPS}export/").status_code == 403


# --- A8: фильтр менеджера и дата заказа ---


def test_order_manager_filter_and_order_date(admin_client, company, admin_user, one_client):
    o = new_order(admin_client, one_client, order_date="2026-05-30")
    assert o["order_date"] == "2026-05-30"
    r = admin_client.get(ORDERS, {"manager": admin_user.pk})
    assert o["id"] in [x["id"] for x in (r.data.get("results") or r.data)]
    r = admin_client.get(ORDERS, {"manager": admin_user.pk + 9999})
    assert r.data["count"] == 0


# --- A9: подробные услуги ---


def test_detailed_service_computes_amounts(admin_client, company, one_client):
    order = make_order(company, one_client)
    vat = hv(company, "vat_rate", code="12").pk
    r = admin_client.post(
        "/api/order-lines/",
        {
            "order": order.pk,
            "title": "Хранение",
            "income_qty": "3",
            "income_price": "100",
            "income_rate": "2",
            "income_vat": vat,
            "expense_qty": "1",
            "expense_price": "50",
        },
        format="json",
    )
    assert r.status_code == 201, r.content
    assert Decimal(str(r.data["income"])) == 600
    assert Decimal(str(r.data["expense"])) == 50
    assert Decimal(str(r.data["income_gross"])) == 672


def test_service_template_crud_and_unique_name(admin_client, company):
    cat = first_hv(company, "service_category").pk
    r = admin_client.post(
        "/api/service-templates/", {"name": "Погрузка", "category": cat}, format="json"
    )
    assert r.status_code == 201, r.content
    dup = admin_client.post("/api/service-templates/", {"name": "Погрузка"}, format="json")
    assert dup.status_code == 400
    assert admin_client.get("/api/service-templates/?active=1").status_code == 200
    pk = r.data["id"]
    assert (
        admin_client.patch(
            f"/api/service-templates/{pk}/", {"is_active": False}, format="json"
        ).status_code
        == 200
    )
    assert admin_client.delete(f"/api/service-templates/{pk}/").status_code in (204, 200)
