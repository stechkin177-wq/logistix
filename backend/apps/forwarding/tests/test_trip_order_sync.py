"""Автосмена статуса заказа от рейсов, запреты удаления груза/заказа в рейсе, пустой рейс,
сборность при смене состава, «добавить в консолидацию», поиск груза по накладной."""

import pytest

from apps.core.handbooks.models import HandbookValue
from apps.core.handbooks.system_codes import system_values_maintenance
from apps.core.tenancy import tenant_context
from apps.forwarding.models import Order, OrderStatusHistory
from apps.forwarding.tests.test_orders import CONSIGNMENTS, ORDERS, hv
from apps.forwarding.tests.test_trips import (
    make_cargos,
    make_carrier,
    new_trip,
    reassign_url,
    trip_status_id,
    trip_url,
)

pytestmark = pytest.mark.django_db


def order_status(company, order):
    with tenant_context(company.id):
        return Order.objects.select_related("status").get(pk=order.pk).status


def go(api, company, trip_id, name):
    r = api.post(
        trip_url(trip_id, "status/"), {"status": trip_status_id(company, name)}, format="json"
    )
    assert r.status_code == 200, r.content
    return r


def history(company, order):
    with tenant_context(company.id):
        return list(
            OrderStatusHistory.objects.filter(order=order)
            .order_by("id")
            .values_list("to_status__name", flat=True)
        )


# --- автосмена статуса заказа ---


def test_trip_with_carrier_moves_order_to_in_progress(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    assert order_status(company, order).name == "Новый"
    new_trip(admin_client, ids, carrier=carrier.pk)
    assert order_status(company, order).code == "in_progress"
    assert history(company, order) == ["Новый", "В работе"]


def test_trip_without_carrier_keeps_order_status(admin_client, company):
    order, ids = make_cargos(company)
    new_trip(admin_client, ids)
    assert order_status(company, order).name == "Новый"


def test_assigning_carrier_later_moves_order_to_in_progress(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids)
    r = admin_client.patch(trip_url(trip["id"]), {"carrier": carrier.pk}, format="json")
    assert r.status_code == 200, r.content
    assert order_status(company, order).code == "in_progress"


def test_trip_in_transit_moves_order_to_in_transit(admin_client, company):
    order, ids = make_cargos(company)
    trip = new_trip(admin_client, ids)
    go(admin_client, company, trip["id"], "В пути")
    assert order_status(company, order).code == "in_transit"


def test_all_trips_completed_completes_order(admin_client, company):
    order, ids = make_cargos(company, 2)
    carrier = make_carrier(company)
    t1 = new_trip(admin_client, ids[:1], carrier=carrier.pk)
    t2 = new_trip(admin_client, ids[1:], carrier=carrier.pk)
    go(admin_client, company, t1["id"], "Завершён")
    assert order_status(company, order).code == "in_progress"  # второй рейс не завершён
    go(admin_client, company, t2["id"], "Завершён")
    st = order_status(company, order)
    assert st.code == "completed"
    with tenant_context(company.id):
        assert Order.objects.get(pk=order.pk).completed_at is not None


def test_completed_trip_does_not_complete_order_with_free_cargo(admin_client, company):
    order, ids = make_cargos(company, 2)
    trip = new_trip(admin_client, ids[:1])
    go(admin_client, company, trip["id"], "Завершён")
    assert order_status(company, order).code != "completed"


def test_never_rolls_back_and_skips_cancelled(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids, carrier=carrier.pk)  # -> В работе
    # вручную вперёд: «В пути»; рейс с перевозчиком больше не откатывает
    admin_client.post(
        f"{ORDERS}{order.pk}/status/",
        {"status": hv(company, "order_status", code="in_transit").pk},
        format="json",
    )
    go(admin_client, company, trip["id"], "Ожидает выезда")
    assert order_status(company, order).code == "in_transit"
    # «Отменён» не трогаем
    admin_client.post(
        f"{ORDERS}{order.pk}/status/",
        {"status": hv(company, "order_status", code="cancelled").pk},
        format="json",
    )
    go(admin_client, company, trip["id"], "В пути")
    assert order_status(company, order).code == "cancelled"


def test_auto_status_uses_code_not_name(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    with tenant_context(company.id):
        HandbookValue.objects.filter(handbook__code="order_status", code="in_progress").update(
            name="Исполнение"
        )
    new_trip(admin_client, ids, carrier=carrier.pk)
    assert order_status(company, order).name == "Исполнение"


def test_without_coded_status_nothing_happens(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    with tenant_context(company.id), system_values_maintenance():
        HandbookValue.objects.filter(handbook__code="order_status", code="in_progress").update(
            code=""
        )
    new_trip(admin_client, ids, carrier=carrier.pk)
    assert order_status(company, order).name == "Новый"


def test_consolidated_trip_moves_all_orders(admin_client, company):
    o1, ids1 = make_cargos(company)
    o2, ids2 = make_cargos(company)
    carrier = make_carrier(company)
    new_trip(admin_client, ids1 + ids2, carrier=carrier.pk)
    assert order_status(company, o1).code == "in_progress"
    assert order_status(company, o2).code == "in_progress"


# --- запрет удаления груза/заказа, лежащего в рейсе ---


def test_cargo_in_trip_cannot_be_deleted(admin_client, company):
    _, ids = make_cargos(company, 2)
    trip = new_trip(admin_client, ids[:1])
    r = admin_client.delete(f"{CONSIGNMENTS}{ids[0]}/")
    assert r.status_code == 400
    assert trip["number"] in r.data["detail"] and "уберите" in r.data["detail"]
    # груз без рейса удаляется
    assert admin_client.delete(f"{CONSIGNMENTS}{ids[1]}/").status_code == 204
    # убрали из рейса - удаляется
    assert (
        admin_client.post(
            reassign_url(trip["id"]), {"consignment_ids": []}, format="json"
        ).status_code
        == 200
    )
    assert admin_client.delete(f"{CONSIGNMENTS}{ids[0]}/").status_code == 204


def test_cargo_of_deleted_trip_can_be_deleted(admin_client, company):
    _, ids = make_cargos(company)
    trip = new_trip(admin_client, ids)
    assert admin_client.delete(trip_url(trip["id"])).status_code == 204
    assert admin_client.delete(f"{CONSIGNMENTS}{ids[0]}/").status_code == 204


def test_order_with_cargo_in_trip_cannot_be_deleted(admin_client, company):
    order, ids = make_cargos(company)
    trip = new_trip(admin_client, ids)
    r = admin_client.delete(f"{ORDERS}{order.pk}/")
    assert r.status_code == 400 and trip["number"] in r.data["detail"]
    admin_client.delete(trip_url(trip["id"]))
    assert admin_client.delete(f"{ORDERS}{order.pk}/").status_code == 204


def test_order_without_trips_deletes(admin_client, company):
    order, _ = make_cargos(company)
    assert admin_client.delete(f"{ORDERS}{order.pk}/").status_code == 204


# --- сборность при смене состава ---


def test_consolidated_flag_recalculated_on_reassign_number_kept(admin_client, company):
    _, ids1 = make_cargos(company)
    _, ids2 = make_cargos(company)
    trip = new_trip(admin_client, ids1 + ids2)
    assert trip["is_consolidated"] is True
    number = trip["number"]
    r = admin_client.post(reassign_url(trip["id"]), {"consignment_ids": ids1}, format="json")
    assert r.status_code == 200
    assert r.data["is_consolidated"] is False and r.data["number"] == number
    r = admin_client.post(reassign_url(trip["id"]), {"consignment_ids": ids1 + ids2}, format="json")
    assert r.data["is_consolidated"] is True and r.data["number"] == number


# --- пустой рейс ---


def test_reassign_empty_frees_cargo_and_keeps_empty_trip(admin_client, company):
    _, ids = make_cargos(company)
    trip = new_trip(admin_client, ids)
    r = admin_client.post(reassign_url(trip["id"]), {"consignment_ids": []}, format="json")
    assert r.status_code == 200, r.content
    assert r.data["consignments"] == [] and r.data["orders"] == []
    assert r.data["is_consolidated"] is False
    free = admin_client.get(f"{CONSIGNMENTS}?without_trip=1").data["results"]
    assert [c["id"] for c in free] == ids
    assert admin_client.get(trip_url(trip["id"])).status_code == 200
    # без ключа consignment_ids по-прежнему 400
    r = admin_client.post(reassign_url(trip["id"]), {}, format="json")
    assert r.status_code == 400


# --- добавить в консолидацию ---


def add_url(pk):
    return trip_url(pk, "add-consignments/")


def test_add_consignments_keeps_existing_and_recomputes_flag(admin_client, company):
    _, ids1 = make_cargos(company, 2)
    _, ids2 = make_cargos(company)
    trip = new_trip(admin_client, ids1)
    assert trip["is_consolidated"] is False
    r = admin_client.post(add_url(trip["id"]), {"consignment_ids": ids2}, format="json")
    assert r.status_code == 200, r.content
    assert sorted(c["id"] for c in r.data["consignments"]) == sorted(ids1 + ids2)
    assert r.data["is_consolidated"] is True and r.data["number"] == trip["number"]


def test_add_one_cargo_to_trip_with_one_cargo_makes_it_consolidated(admin_client, company):
    """«1+1»: один груз другого заказа к рейсу с одним грузом даёт сборный рейс; номер прежний."""
    _, ids1 = make_cargos(company)
    _, ids2 = make_cargos(company)
    trip = new_trip(admin_client, ids1)
    assert trip["is_consolidated"] is False
    r = admin_client.post(add_url(trip["id"]), {"consignment_ids": ids2}, format="json")
    assert r.status_code == 200, r.content
    assert sorted(c["id"] for c in r.data["consignments"]) == sorted(ids1 + ids2)
    assert r.data["is_consolidated"] is True and r.data["number"] == trip["number"]
    # груз того же заказа сборность не даёт
    _, ids3 = make_cargos(company, 2)
    single = new_trip(admin_client, ids3[:1])
    r = admin_client.post(add_url(single["id"]), {"consignment_ids": ids3[1:]}, format="json")
    assert r.data["is_consolidated"] is False


def test_add_consignments_validation(admin_client, company):
    _, ids1 = make_cargos(company)
    _, ids2 = make_cargos(company)
    trip = new_trip(admin_client, ids1)
    assert (
        admin_client.post(add_url(trip["id"]), {"consignment_ids": []}, format="json").status_code
        == 400
    )
    assert (
        admin_client.post(
            add_url(trip["id"]), {"consignment_ids": [999999]}, format="json"
        ).status_code
        == 400
    )
    go(admin_client, company, trip["id"], "Завершён")
    r = admin_client.post(add_url(trip["id"]), {"consignment_ids": ids2}, format="json")
    assert r.status_code == 400


# --- поиск по накладной ---


def test_consignment_search_by_waybill(admin_client, company):
    _, ids = make_cargos(company, 2)
    with tenant_context(company.id):
        from apps.forwarding.models import Consignment

        Consignment.objects.filter(pk=ids[0]).update(waybill="CMR-77-ZZ")
    r = admin_client.get(f"{CONSIGNMENTS}?q=CMR-77")
    assert [c["id"] for c in r.data["results"]] == [ids[0]]


# --- полная модель автосмены (уровни рейсов; всё по системным кодам) ---


def set_order(api, company, order, code):
    r = api.post(
        f"{ORDERS}{order.pk}/status/",
        {"status": hv(company, "order_status", code=code).pk},
        format="json",
    )
    assert r.status_code == 200, r.content


def codes(company, order):
    with tenant_context(company.id):
        return list(
            OrderStatusHistory.objects.filter(order=order)
            .order_by("id")
            .values_list("to_status__code", flat=True)
        )


def audit_reasons(company, order):
    from apps.core.audit.models import AuditLog

    with tenant_context(company.id):
        return [
            row.changes.get("reason")
            for row in AuditLog.objects.filter(object_id=str(order.pk)).order_by("id")
            if isinstance(row.changes, dict) and row.changes.get("reason")
        ]


def test_unloading_does_not_set_in_transit(admin_client, company):
    """«Выгрузка» не ставит «В пути»; заказ, уже бывший в пути, остаётся в пути."""
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids, carrier=carrier.pk)
    go(admin_client, company, trip["id"], "Выгрузка")
    assert order_status(company, order).code == "in_progress"
    go(admin_client, company, trip["id"], "В пути")
    assert order_status(company, order).code == "in_transit"
    go(admin_client, company, trip["id"], "Выгрузка")
    assert order_status(company, order).code == "in_transit"  # не понижается


def test_pending_departure_status_keeps_in_progress_without_carrier(admin_client, company):
    order, ids = make_cargos(company)
    trip = new_trip(admin_client, ids)
    go(admin_client, company, trip["id"], "Ожидает выезда")
    assert order_status(company, order).code == "in_progress"


def test_unassigning_carrier_does_not_roll_back(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids, carrier=carrier.pk)
    r = admin_client.patch(trip_url(trip["id"]), {"carrier": None}, format="json")
    assert r.status_code == 200, r.content
    assert order_status(company, order).code == "in_progress"


def test_manual_rollback_is_respected_until_new_signal(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids, carrier=carrier.pk)
    go(admin_client, company, trip["id"], "В пути")
    assert order_status(company, order).code == "in_transit"
    set_order(admin_client, company, order, "in_progress")  # ручной откат
    # события без роста уровня (переход в «Выгрузку», правка поля, повторный перевозчик)
    go(admin_client, company, trip["id"], "Выгрузка")
    admin_client.patch(trip_url(trip["id"]), {"note": "x"}, format="json")
    assert order_status(company, order).code == "in_progress"
    # новый повод: рейс снова «В пути» (уровень вырос 1 -> 2)
    go(admin_client, company, trip["id"], "В пути")
    assert order_status(company, order).code == "in_transit"


def test_manual_rollback_not_overridden_by_second_trip_same_level(admin_client, company):
    order, ids = make_cargos(company, 2)
    carrier = make_carrier(company)
    t1 = new_trip(admin_client, ids[:1], carrier=carrier.pk)
    go(admin_client, company, t1["id"], "В пути")
    set_order(admin_client, company, order, "in_progress")
    new_trip(admin_client, ids[1:], carrier=carrier.pk)  # второй рейс: уровень не вырос
    assert order_status(company, order).code == "in_progress"


def test_cancelled_trip_does_not_move_order(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids, carrier=carrier.pk)
    go(admin_client, company, trip["id"], "Отменён")
    assert order_status(company, order).code == "in_progress"  # назад не откатываем
    order2, ids2 = make_cargos(company)
    t2 = new_trip(admin_client, ids2, carrier=carrier.pk)
    go(admin_client, company, t2["id"], "В пути")
    go(admin_client, company, t2["id"], "Отменён")
    assert order_status(company, order2).code == "in_transit"


def test_cancelled_trip_alone_does_not_start_order(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids)
    go(admin_client, company, trip["id"], "Отменён")
    admin_client.patch(trip_url(trip["id"]), {"carrier": carrier.pk}, format="json")
    assert order_status(company, order).name == "Новый"


def test_cancelling_unfinished_trip_completes_order_when_rest_done(admin_client, company):
    order, ids = make_cargos(company, 2)
    carrier = make_carrier(company)
    t1 = new_trip(admin_client, ids[:1], carrier=carrier.pk)
    t2 = new_trip(admin_client, ids[1:], carrier=carrier.pk)
    go(admin_client, company, t1["id"], "Завершён")
    assert order_status(company, order).code == "in_progress"
    go(admin_client, company, t2["id"], "Отменён")
    # груз второго рейса остался свободным -> не завершён
    assert order_status(company, order).code == "in_progress"
    t3 = new_trip(admin_client, ids[1:], carrier=carrier.pk)
    go(admin_client, company, t3["id"], "Завершён")
    assert order_status(company, order).code == "completed"


def test_deleting_completed_trip_keeps_completed_order(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    t1 = new_trip(admin_client, ids, carrier=carrier.pk)
    go(admin_client, company, t1["id"], "Завершён")
    assert order_status(company, order).code == "completed"
    # удаление не откатывает завершённый заказ
    assert admin_client.delete(trip_url(t1["id"])).status_code == 204
    assert order_status(company, order).code == "completed"


def test_deleting_second_trip_completes_order(admin_client, company):
    order, ids = make_cargos(company, 2)
    carrier = make_carrier(company)
    t1 = new_trip(admin_client, ids, carrier=carrier.pk)
    go(admin_client, company, t1["id"], "Завершён")
    assert order_status(company, order).code == "completed"
    order2, ids2 = make_cargos(company, 1)
    # заказ с двумя рейсами: один завершён, второй (с тем же грузом) удалён
    c = make_carrier(company, name="Второй")
    a = new_trip(admin_client, ids2, carrier=c.pk)
    b = new_trip(admin_client, ids2, carrier=c.pk)
    go(admin_client, company, a["id"], "Завершён")
    assert order_status(company, order2).code != "completed"
    assert admin_client.delete(trip_url(b["id"])).status_code == 204
    assert order_status(company, order2).code == "completed"


def test_removing_cargo_from_trip_does_not_roll_back(admin_client, company):
    order, ids = make_cargos(company, 2)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids, carrier=carrier.pk)
    go(admin_client, company, trip["id"], "В пути")
    r = admin_client.post(reassign_url(trip["id"]), {"consignment_ids": ids[:1]}, format="json")
    assert r.status_code == 200
    assert order_status(company, order).code == "in_transit"
    r = admin_client.post(reassign_url(trip["id"]), {"consignment_ids": []}, format="json")
    assert order_status(company, order).code == "in_transit"


def test_adding_cargo_of_other_order_to_trip_moves_that_order(admin_client, company):
    o1, ids1 = make_cargos(company)
    o2, ids2 = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids1, carrier=carrier.pk)
    go(admin_client, company, trip["id"], "В пути")
    assert order_status(company, o2).name == "Новый"
    r = admin_client.post(trip_url(trip["id"], "add-consignments/"), {"consignment_ids": ids2})
    assert r.status_code == 200, r.content
    assert order_status(company, o2).code == "in_transit"
    assert order_status(company, o1).code == "in_transit"


def test_free_cargo_blocks_completion_and_deleting_it_completes(admin_client, company):
    order, ids = make_cargos(company, 2)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids[:1], carrier=carrier.pk)
    go(admin_client, company, trip["id"], "Завершён")
    assert order_status(company, order).code == "in_progress"
    assert admin_client.delete(f"{CONSIGNMENTS}{ids[1]}/").status_code == 204
    assert order_status(company, order).code == "completed"


def test_consolidated_trip_completes_all_orders(admin_client, company):
    o1, ids1 = make_cargos(company)
    o2, ids2 = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids1 + ids2, carrier=carrier.pk)
    go(admin_client, company, trip["id"], "В пути")
    assert order_status(company, o1).code == order_status(company, o2).code == "in_transit"
    go(admin_client, company, trip["id"], "Завершён")
    assert order_status(company, o1).code == order_status(company, o2).code == "completed"


def test_consolidated_one_order_has_second_unfinished_trip(admin_client, company):
    o1, ids1 = make_cargos(company, 2)
    o2, ids2 = make_cargos(company)
    carrier = make_carrier(company)
    shared = new_trip(admin_client, ids1[:1] + ids2, carrier=carrier.pk)
    other = new_trip(admin_client, ids1[1:], carrier=carrier.pk)
    go(admin_client, company, shared["id"], "Завершён")
    assert order_status(company, o2).code == "completed"
    assert order_status(company, o1).code == "in_progress"  # второй рейс заказа 1 не завершён
    go(admin_client, company, other["id"], "Завершён")
    assert order_status(company, o1).code == "completed"


def test_cancelled_order_is_never_touched(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    set_order(admin_client, company, order, "cancelled")
    trip = new_trip(admin_client, ids, carrier=carrier.pk)
    go(admin_client, company, trip["id"], "В пути")
    go(admin_client, company, trip["id"], "Завершён")
    assert order_status(company, order).code == "cancelled"


def test_history_and_audit_have_auto_note(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids, carrier=carrier.pk)
    assert codes(company, order) == [codes(company, order)[0], "in_progress"]
    assert audit_reasons(company, order) == [f"автоматически: рейс {trip['number']}"]


def test_no_dependence_on_names_all_statuses_renamed(admin_client, company):
    """Переименование статусов заказа и рейса поведение не меняет (только коды)."""
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids)
    in_progress_id = trip_status_id(company, "В пути")
    unloading_id = trip_status_id(company, "Выгрузка")
    completed_id = trip_status_id(company, "Завершён")
    with tenant_context(company.id):
        for code, name in (
            ("in_progress", "Alpha"),
            ("in_transit", "Beta"),
            ("completed", "Gamma"),
        ):
            HandbookValue.objects.filter(handbook__code="order_status", code=code).update(name=name)
        for code, name in (
            ("IN_PROGRESS", "T1"),
            ("UNLOADING", "T2"),
            ("COMPLETED", "T3"),
            ("ASSIGNED", "T4"),
        ):
            HandbookValue.objects.filter(handbook__code="trip_status", code=code).update(name=name)
    admin_client.patch(trip_url(trip["id"]), {"carrier": carrier.pk}, format="json")
    assert order_status(company, order).name == "Alpha"
    for status_id_, expected in ((unloading_id, "Alpha"), (in_progress_id, "Beta")):
        r = admin_client.post(
            trip_url(trip["id"], "status/"), {"status": status_id_}, format="json"
        )
        assert r.status_code == 200
        assert order_status(company, order).name == expected
    admin_client.post(trip_url(trip["id"], "status/"), {"status": completed_id}, format="json")
    assert order_status(company, order).name == "Gamma"


def test_history_note_auto_and_manual(admin_client, company):
    order, ids = make_cargos(company)
    carrier = make_carrier(company)
    trip = new_trip(admin_client, ids, carrier=carrier.pk)
    set_order(admin_client, company, order, "in_transit")
    r = admin_client.get(f"{ORDERS}{order.pk}/")
    notes = [h["note"] for h in r.data["history"]]
    assert notes == ["", f"автоматически: рейс {trip['number']}", ""]
