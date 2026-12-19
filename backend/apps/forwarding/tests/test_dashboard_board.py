"""Карточки дашборда «Ближайшие погрузки» и «Где грузы» (/api/dashboard/logistics/)."""

from datetime import timedelta

import pytest
from django.utils import timezone

from apps.core.tenancy import tenant_context
from apps.forwarding.consignments.models import ConsignmentPoint
from apps.forwarding.models import Consignment
from apps.forwarding.tests.test_orders import _svc_cargo, make_client, make_order

pytestmark = pytest.mark.django_db
URL = "/api/dashboard/logistics/"


def cargo_at(name, city, when):
    return _svc_cargo(
        name=name,
        points=[
            {"kind": "load", "window_from": when, "city": city},
            {"kind": "unload", "window_from": when + timedelta(days=2), "city": "Алматы"},
        ],
    )


def test_upcoming_loads_and_cargo_locations(make_company):
    company, _, api = make_company("Погрузки")
    now = timezone.now()
    client = make_client(company, "ТОО Клиент")
    order = make_order(
        company,
        client=client,
        consignments=[
            cargo_at("Завтра", "Шымкент", now + timedelta(days=1)),
            cargo_at("Вчера", "Тараз", now - timedelta(days=1)),
            cargo_at("Через месяц", "Актобе", now + timedelta(days=30)),
            cargo_at("Уже уехал", "Тараз", now - timedelta(days=2)),
        ],
    )
    with tenant_context(company.id):
        done = Consignment.objects.get(order=order, name="Через месяц")
        tomorrow = Consignment.objects.get(order=order, name="Завтра")
        moving = Consignment.objects.get(order=order, name="Уже уехал")
        stop = ConsignmentPoint.objects.get(consignment=moving, kind="load")
        Consignment.objects.filter(pk=moving.pk).update(
            location_status="at_stop", current_stop=stop
        )
        Consignment.objects.filter(pk=done.pk).update(location_status="delivered")

    data = api.get(URL).json()
    loads = data["loads"]
    # просроченная выше; через месяц не попадает; груз, что уже уехал, не «опаздывает»
    assert [r["name"] for r in loads] == ["Вчера", "Завтра"]
    assert loads[0]["late"] is True and loads[1]["late"] is False
    assert loads[1]["city"] == "Шымкент" and loads[1]["order"] == order.number
    assert loads[1]["url"] == f"/orders/{order.pk}"
    assert loads[1]["order_id"] == order.pk and tomorrow.pk

    cargo = data["cargo"]
    assert cargo["counts"] == {"planned": 2, "in_transit": 0, "at_stop": 1, "in_storage": 0}
    assert cargo["items"] == [
        {
            "id": moving.pk,
            "name": "Уже уехал",
            "order": order.number,
            "status": "at_stop",
            "city": "Тараз",
            "url": f"/consignments/{moving.pk}",
        }
    ]


def test_other_company_not_visible(make_company):
    company, _, api = make_company("Своя")
    other, _, _ = make_company("Чужая")
    make_order(other, consignments=[cargo_at("Чужой", "Тараз", timezone.now())])
    data = api.get(URL).json()
    assert data["loads"] == [] and data["cargo"]["items"] == []
    assert sum(data["cargo"]["counts"].values()) == 0
