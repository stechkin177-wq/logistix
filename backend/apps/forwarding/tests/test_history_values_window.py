"""Журнал: значения-идентификаторы словами; точка груза: окно «с» необязательно."""

from apps.core.audit.labels import changes_display
from apps.core.audit.services import log
from apps.core.tenancy import tenant_context
from apps.forwarding.models import Order

from .test_orders import ORDERS, cargo, hv, make_client, new_order, point


def test_changes_display_resolves_handbook_ids(company):
    new = hv(company, "order_status", "Новый")
    work = hv(company, "order_status", "В работе")
    with tenant_context(company.id):
        shown = changes_display(
            "forwarding.order",
            {"status_id": [new.pk, work.pk], "comment": ["a", "b"], "completed_at": [None, "x"]},
        )
    assert shown == {"status_id": ["Новый", "В работе"]}


def test_changes_display_unknown_id_stays_number_and_non_dict_is_empty(company):
    with tenant_context(company.id):
        assert changes_display("forwarding.order", {"status_id": [999999, None]}) == {
            "status_id": [999999, None]
        }
    assert changes_display("forwarding.order", None) == {}


def test_audit_api_returns_changes_display(admin_client, company):
    client = make_client(company)
    d = new_order(admin_client, client, consignments=[cargo()])
    work = hv(company, "order_status", "В работе")
    with tenant_context(company.id):
        order = Order.objects.get(pk=d["id"])
        log("update", order, None, {"status_id": [order.status_id, work.pk]})
    r = admin_client.get("/api/audit/", {"object_type": "forwarding.order", "action": "update"})
    assert r.status_code == 200
    shown = r.data["results"][0]["changes_display"]["status_id"]
    assert shown[1] == "В работе" and isinstance(shown[0], str)


def test_point_window_from_is_optional(admin_client, company):
    client = make_client(company)
    load = point("load", "Шымкент")
    del load["window_from"]
    load["window_to"] = None
    unload = point("unload", "Алматы", window_from=None)
    d = new_order(admin_client, client, consignments=[{**cargo(), "points": [load, unload]}])
    pts = d["consignments"][0]["points"]
    assert pts[0]["window_from"] is None and pts[1]["window_from"] is None
    r = admin_client.get(f"{ORDERS}{d['id']}/")
    assert r.status_code == 200


def test_new_stop_without_window_is_created(admin_client, company):
    client = make_client(company)
    d = new_order(admin_client, client, consignments=[cargo()])
    cid = d["consignments"][0]["id"]
    r = admin_client.get(f"/api/consignments/{cid}/")
    stops = [{"id": s["id"]} for s in r.data["stops"]] + [{"kind": "unload", "city": "Астана"}]
    r = admin_client.patch(f"/api/consignments/{cid}/", {"stops": stops}, format="json")
    assert r.status_code == 200, r.content
    assert r.data["stops"][-1]["window_from"] is None
