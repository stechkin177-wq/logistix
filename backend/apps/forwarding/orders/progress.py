"""Этапы заказа и следующий шаг: GET /api/orders/progress/?ids=1,2,3.

Этапы: заказ → машина → погрузка → в пути → выгрузка → счёт → оплата (последние два - только при
модуле финансов). Считаются по рейсам заказа (не удалённые и не отменённые) и счетам клиенту.

- «Машина» - есть рейс с исполнителем (перевозчик или своя машина);
- «Погрузка» - хотя бы один рейс выехал (В пути / Выгрузка / Завершён);
- «В пути» - все рейсы дошли до выгрузки или завершены;
- «Выгрузка» - все рейсы завершены и каждый груз доехал до последней выгрузки (или заказ в статусе «Завершён»);
- «Счёт» - выставлен счёт клиенту (не черновик и не отменённый);
- «Оплата» - все выставленные счета оплачены.

Следующий шаг - первый невыполненный этап и что сделать: code для текста в интерфейсе, а рейс
или счёт, к которому ведёт кнопка. Отменённый заказ - без шагов.
"""

from collections import defaultdict

from apps.core.visibility import restrict_orders

from ..models import Order, TripConsignment
from ..trips.services import undelivered_cargo

STEPS = ["order", "vehicle", "loading", "transit", "unloading", "invoice", "payment"]
MOVED = {"IN_PROGRESS", "UNLOADING", "COMPLETED"}
PAST_TRANSIT = {"UNLOADING", "COMPLETED"}
MAX_IDS = 200


def _trips(order_ids) -> dict[int, dict[int, dict]]:
    out: dict[int, dict[int, dict]] = defaultdict(dict)
    rows = TripConsignment.objects.filter(
        consignment__order_id__in=order_ids,
        consignment__deleted_at__isnull=True,
        trip__deleted_at__isnull=True,
    ).values(
        "consignment__order_id", "trip_id", "trip__number", "trip__status__code",
        "trip__carrier_id", "trip__vehicle_id", "trip__vehicle_plate",
    )  # fmt: skip
    for r in rows:
        code = r["trip__status__code"] or ""
        if code == "CANCELLED":
            continue
        out[r["consignment__order_id"]][r["trip_id"]] = {
            "id": r["trip_id"],
            "number": r["trip__number"],
            "status": code,
            "executor": bool(r["trip__carrier_id"] or r["trip__vehicle_id"]),
        }
    return out


def _invoices(order_ids) -> dict[int, list[dict]]:
    from apps.finance.invoices import annotate_paid
    from apps.finance.models import Invoice

    out: dict[int, list[dict]] = defaultdict(list)
    qs = annotate_paid(
        Invoice.objects.filter(order_id__in=order_ids, direction="out").exclude(
            status__in=["draft", "cancelled"]
        )
    ).order_by("id")
    for inv in qs:
        out[inv.order_id].append(
            {"id": inv.pk, "left": inv.total_gross - inv.paid, "currency_id": inv.currency_id}
        )
    return out


def _drafts(order_ids) -> dict[int, int]:
    from apps.finance.models import Invoice

    rows = Invoice.objects.filter(order_id__in=order_ids, direction="out", status="draft")
    return dict(rows.order_by("-pk").values_list("order_id", "pk"))


def order_progress(orders, *, with_finance: bool) -> dict[int, dict]:
    ids = [o.pk for o in orders]
    trips_of = _trips(ids)
    invoices_of = _invoices(ids) if with_finance else {}
    drafts = _drafts(ids) if with_finance else {}
    steps = STEPS if with_finance else STEPS[:5]
    waiting = undelivered_cargo(ids)  # груз без рейса или доехавший только до перегруза
    result = {}
    for order in orders:
        code = order.status.code if order.status_id else ""
        if code == "cancelled":
            result[order.pk] = {"steps": steps, "done": 0, "cancelled": True, "next": None}
            continue
        trips = list(trips_of.get(order.pk, {}).values())
        statuses = [t["status"] for t in trips]
        completed_order = code == "completed"
        left = order.pk in waiting
        all_done = bool(trips) and all(s == "COMPLETED" for s in statuses)
        done = {
            "order": True,
            "vehicle": any(t["executor"] for t in trips) or completed_order,
            "loading": any(s in MOVED for s in statuses) or completed_order,
            "transit": (
                bool(trips) and all(s in PAST_TRANSIT for s in statuses) and not (all_done and left)
            )
            or completed_order,
            "unloading": (all_done and not left) or completed_order,
        }
        invoices = invoices_of.get(order.pk, [])
        if with_finance:
            done["invoice"] = bool(invoices)
            done["payment"] = bool(invoices) and all(i["left"] <= 0 for i in invoices)
        first = next((s for s in steps if not done[s]), None)
        result[order.pk] = {
            "steps": steps,
            "done": steps.index(first) if first else len(steps),
            "cancelled": False,
            "next": _next(first, trips, invoices),
        }
        # черновик уже собран (сам или руками): следующий шаг - он, а не новый счёт
        if first == "invoice" and order.pk in drafts:
            result[order.pk]["next"]["invoice"] = drafts[order.pk]
    return result


def _trip_in(trips, *codes):
    return next((t for t in trips if t["status"] in codes), None)


def _next(step, trips, invoices) -> dict | None:
    if step is None:
        return None
    if step == "vehicle":
        if not trips:
            return {"code": "create_trip", "step": step}
        return {"code": "assign_executor", "step": step, "trip": _ref(trips[0])}
    if step == "loading":
        planned = _trip_in(trips, "PLANNED", "")
        if planned:
            return {"code": "confirm_vehicle", "step": step, "trip": _ref(planned)}
        return {"code": "mark_loaded", "step": step, "trip": _ref(_trip_in(trips, "ASSIGNED"))}
    if step == "transit":
        trip = _trip_in(trips, "IN_PROGRESS") or _trip_in(trips, "PLANNED", "ASSIGNED", "")
        if trip is None:  # все рейсы завершены, а груз ещё не доехал: нужен следующий рейс
            return {"code": "create_trip", "step": step}
        return {"code": "mark_arrived", "step": step, "trip": _ref(trip)}
    if step == "unloading":
        trip = _trip_in(trips, "UNLOADING") or _trip_in(trips, "IN_PROGRESS", "PLANNED", "ASSIGNED")
        return {"code": "finish_trip", "step": step, "trip": _ref(trip)}
    if step == "invoice":
        return {"code": "issue_invoice", "step": step}
    unpaid = next((i for i in invoices if i["left"] > 0), None)
    return {
        "code": "get_payment",
        "step": step,
        "invoice": unpaid["id"] if unpaid else None,
        "left": str(unpaid["left"]) if unpaid else None,
    }


def _ref(trip):
    return {"id": trip["id"], "number": trip["number"]} if trip else None


def progress_for_request(request, raw_ids: str) -> dict[str, dict]:
    from apps.billing.permissions import effective_modules

    ids = [int(x) for x in raw_ids.split(",") if x.strip().isdigit()][:MAX_IDS]
    orders = list(
        restrict_orders(Order.objects.filter(pk__in=ids), request.membership).select_related(
            "status"
        )
    )
    perms = request.membership.role.permissions if request.membership.role_id else []
    with_finance = "finance" in effective_modules(request) and "finance.view" in perms
    return {str(k): v for k, v in order_progress(orders, with_finance=with_finance).items()}
