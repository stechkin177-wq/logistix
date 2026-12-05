"""Комментарии карточек: добавление, чтение, права, удаление, изоляция компаний."""

import pytest

from apps.core.models import Comment
from apps.core.tenancy import tenant_context
from apps.forwarding.models import Carrier
from apps.forwarding.tests.test_orders import make_client, make_order
from apps.forwarding.tests.test_parties import client_with_role
from apps.forwarding.tests.test_trips import make_cargos, new_trip

pytestmark = pytest.mark.django_db


def url(kind, pk, suffix=""):
    return f"/api/comments/{kind}/{pk}/{suffix}"


def subjects(company, admin_client):
    client = make_client(company)
    order, ids = make_cargos(company)
    trip = new_trip(admin_client, ids)
    with tenant_context(company.id):
        carrier = Carrier.objects.create(name="П")
    return {
        "order": order.pk,
        "consignment": ids[0],
        "trip": trip["id"],
        "client": client.pk,
        "carrier": carrier.pk,
    }


def test_comment_on_every_card_kind(admin_client, company):
    for kind, pk in subjects(company, admin_client).items():
        assert admin_client.get(url(kind, pk)).json()["results"] == []
        r = admin_client.post(url(kind, pk), {"text": f"  Договорились по {kind}  "}, format="json")
        assert r.status_code == 201, (kind, r.content)
        body = r.json()
        assert body["text"] == f"Договорились по {kind}"
        assert body["author_name"] and body["can_delete"] is True
        listed = admin_client.get(url(kind, pk)).json()
        assert listed["count"] == 1 and listed["results"][0]["id"] == body["id"]


def test_newest_comment_first_and_validation(admin_client, company):
    order = make_order(company)
    for text in ("первый", "второй"):
        admin_client.post(url("order", order.pk), {"text": text}, format="json")
    assert [c["text"] for c in admin_client.get(url("order", order.pk)).json()["results"]] == [
        "второй",
        "первый",
    ]
    assert (
        admin_client.post(url("order", order.pk), {"text": "   "}, format="json").status_code == 400
    )
    assert admin_client.post(url("order", order.pk), {}, format="json").status_code == 400
    too_long = {"text": "я" * (Comment.MAX_LENGTH + 1)}
    assert admin_client.post(url("order", order.pk), too_long, format="json").status_code == 400
    assert admin_client.get(url("nothing", 1)).status_code == 404
    assert admin_client.get(url("order", 999999)).status_code == 404


def test_permissions_view_write_delete(admin_client, company):
    order = make_order(company)
    mine = admin_client.post(url("order", order.pk), {"text": "админ"}, format="json").json()
    _, observer = client_with_role(company, "Наблюдатель")
    listed = observer.get(url("order", order.pk)).json()["results"]
    assert listed[0]["text"] == "админ" and listed[0]["can_delete"] is False
    assert observer.post(url("order", order.pk), {"text": "x"}, format="json").status_code == 403
    assert observer.delete(url("order", order.pk, f"{mine['id']}/")).status_code == 403
    _, manager = client_with_role(company, "Менеджер")  # orders.update, но не orders.delete
    own = manager.post(url("order", order.pk), {"text": "моё"}, format="json")
    assert own.status_code == 201 and own.json()["can_delete"] is True
    assert manager.delete(url("order", order.pk, f"{mine['id']}/")).status_code == 403
    assert manager.delete(url("order", order.pk, f"{own.json()['id']}/")).status_code == 204
    # администратор (orders.delete) удаляет чужой
    assert admin_client.delete(url("order", order.pk, f"{mine['id']}/")).status_code == 204
    assert admin_client.get(url("order", order.pk)).json()["count"] == 0


def test_other_company_cannot_see_comments(make_company, admin_client, company):
    order = make_order(company)
    admin_client.post(url("order", order.pk), {"text": "секрет"}, format="json")
    _, _, stranger = make_company("Чужая")
    assert stranger.get(url("order", order.pk)).status_code == 404
    assert stranger.post(url("order", order.pk), {"text": "x"}, format="json").status_code == 404
    comment_id = admin_client.get(url("order", order.pk)).json()["results"][0]["id"]
    assert stranger.delete(url("order", order.pk, f"{comment_id}/")).status_code == 404
    with tenant_context(company.id):
        assert Comment.objects.count() == 1
