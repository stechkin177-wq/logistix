"""Данные карточек дашборда-конструктора про деньги техники, топливо и документы.

- GET /api/dashboard/fleet-money/?profit_from&profit_to - «Доход по машинам» и «Свой парк и
  перевозчики»: прибыль заказа за период (доходы минус расходы журнала операций, в валюте итогов
  журнала - базовой при новом учёте, иначе тенге) делится поровну между рейсами заказа; доля
  рейса своей машины идёт этой машине и «своему парку», рейса перевозчика - «перевозчикам».
- GET /api/dashboard/fuel/ - «Топливо»: расход л/100 км по каждой машине за последние 30 дней и
  её обычный расход (за всё время); «выше обычного» - больше чем на 15 %.
- GET /api/dashboard/docs/ - «Не хватает документов»: завершённые за 60 дней заказы, где нет
  CMR, счёта клиенту или акта (проверяется только то, что есть в подключённых модулях).
"""

from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from django.db.models import Count, Sum
from django.utils import timezone
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired, effective_modules
from apps.core.api_permissions import permission_required
from apps.core.models import Company
from apps.core.visibility import restrict_orders
from apps.forwarding.dashboard import month_bounds, parse_profit_period
from apps.forwarding.orders.services import BASE_CURRENCY_CODE

ZERO = Decimal("0")
VEHICLES_LIMIT = 8
FUEL_DAYS = 30
FUEL_OVER = Decimal("1.15")
DOCS_DAYS = 60
DOCS_LIMIT = 8


def _money(v: Decimal) -> str:
    return str(v.quantize(Decimal("0.01")))


# --- прибыль заказов за период ---


def order_profits(company, first, last) -> tuple[dict[int, Decimal], str, int]:
    """{id заказа: прибыль} за период, валюта итогов и число строк без курса (не вошли)."""
    from apps.finance.engine import use_new_engine
    from apps.finance.money import quantize_money
    from apps.finance.operations import RateTable, operations_queryset

    flt = {"date_from": first, "date_to": last, "accounting_start": company.accounting_start}
    out: dict[int, Decimal] = defaultdict(lambda: ZERO)
    skipped = 0
    if use_new_engine(company.pk):
        from apps.finance.reports_new import base_currency_code, journal_rows_new

        for row in journal_rows_new(**flt):
            value = row.base_income if row.income else row.base_expense
            if value is None:
                skipped += 1
                continue
            out[row.order_id] += value if row.income else -value
        return dict(out), base_currency_code(), skipped
    groups = list(
        operations_queryset(**flt)
        .order_by()
        .values("order_id", "order__currency_id", "order__currency__code", "date")
        .annotate(income=Sum("income"), expense=Sum("expense"), lines=Count("id"))
    )
    table = RateTable({g["order__currency_id"] for g in groups})
    for g in groups:
        rate = (
            Decimal("1")
            if g["order__currency__code"] == BASE_CURRENCY_CODE
            else table.rate(g["order__currency_id"], g["date"])
        )
        if rate is None:
            skipped += g["lines"]
            continue
        out[g["order_id"]] += quantize_money(g["income"] * rate) - quantize_money(
            g["expense"] * rate
        )
    return dict(out), BASE_CURRENCY_CODE, skipped


def fleet_money(company, first, last, membership) -> dict:
    from apps.forwarding.models import Order, TripConsignment

    from .profit_month import period_totals, split_period

    old, _ = split_period(company, first, last)
    profits, currency, skipped = order_profits(company, *old) if old else ({}, "", 0)
    visible = set(
        restrict_orders(Order.objects.filter(pk__in=profits), membership).values_list(
            "pk", flat=True
        )
    )
    trips_of: dict[int, dict[int, dict]] = defaultdict(dict)
    for row in TripConsignment.objects.filter(
        consignment__order_id__in=visible,
        consignment__deleted_at__isnull=True,
        trip__deleted_at__isnull=True,
    ).exclude(trip__status__code="CANCELLED").values(
        "consignment__order_id", "trip_id", "trip__carrier_id", "trip__vehicle_id",
        "trip__vehicle__plate",
    ):  # fmt: skip
        trips_of[row["consignment__order_id"]][row["trip_id"]] = row
    vehicles: dict[int, dict] = {}
    own = {"trips": set(), "profit": ZERO}
    hired = {"trips": set(), "profit": ZERO}
    for order_id, trips in trips_of.items():
        share = profits[order_id] / len(trips)
        for trip_id, t in trips.items():
            if t["trip__carrier_id"]:
                hired["trips"].add(trip_id)
                hired["profit"] += share
            elif t["trip__vehicle_id"]:
                own["trips"].add(trip_id)
                own["profit"] += share
                v = vehicles.setdefault(
                    t["trip__vehicle_id"],
                    {"plate": t["trip__vehicle__plate"], "trips": set(), "profit": ZERO},
                )
                v["trips"].add(trip_id)
                v["profit"] += share
    full = period_totals(company, first, last)
    if full is not None:  # полная прибыль: рейсы периода и расходы без рейса (reports.profit)
        currency, skipped = full["currency"], skipped + len(full["no_fx"])
        for key, box in (("own", own), ("hired", hired)):
            part = full["summary"]["parts"][key]
            box["extra"] = part["trips"]
            box["profit"] += part["income"] - part["cost"] - part["other"]
        for v in full["summary"]["vehicles"]:
            row = vehicles.setdefault(
                v["vehicle"], {"plate": v["plate"], "trips": set(), "profit": ZERO}
            )
            row["extra"] = v["count"]
            row["profit"] += v["trips"] - sum(v["other"].values(), ZERO)
            row["full"] = {
                "trips": _money(v["trips"]),
                "other": [
                    {"title": k, "value": _money(x)}
                    for k, x in sorted(v["other"].items(), key=lambda kv: -kv[1])
                ],
            }
    rows = sorted(vehicles.items(), key=lambda kv: kv[1]["profit"], reverse=True)
    return {
        "currency": currency,
        "period_from": first.isoformat(),
        "period_to": last.isoformat(),
        "skipped": skipped,
        "vehicles": [
            {
                "vehicle": pk,
                "plate": v["plate"],
                "trips": len(v["trips"]) + v.get("extra", 0),
                "profit": _money(v["profit"]),
                # из чего сложилась: прибыль рейсов и расходы машины без рейса
                "parts": v.get("full"),
            }
            for pk, v in rows[:VEHICLES_LIMIT]
        ],
        "vehicles_total": len(rows),
        "own": {"trips": len(own["trips"]) + own.get("extra", 0), "profit": _money(own["profit"])},
        "hired": {"trips": len(hired["trips"]) + hired.get("extra", 0), "profit": _money(hired["profit"])},
    }


class _FinanceRead(BasePermission):
    def has_permission(self, request, view):
        role = getattr(getattr(request, "membership", None), "role", None)
        return bool(role) and "finance.view" in role.permissions


class FleetMoneyView(APIView):
    def get_permissions(self):
        return [ModuleRequired("finance")(), ModuleRequired("logistics")(), _FinanceRead()]

    def get(self, request):
        company = Company.objects.get(pk=request.membership.company_id)
        period = parse_profit_period(request.query_params)
        if period is None:
            first, nxt = month_bounds(timezone.localdate())
            period = (first, nxt - timedelta(days=1))
        return Response(fleet_money(company, *period, request.membership))


# --- топливо ---


def _consumption(fills) -> tuple[Decimal, int]:
    """(литры, км) между полными заправками с пробегом - как fleet.services.fuel_stats."""
    from apps.fleet.services import fuel_anchors

    fills = list(fills)
    anchors = fuel_anchors(fills)
    anchor = None
    liters = total_l = ZERO
    total_km = 0
    for f in fills:
        is_anchor = f.pk in anchors
        if anchor is None:
            if is_anchor:
                anchor, liters = f, ZERO
            continue
        liters += f.liters
        if is_anchor:
            distance = f.odometer_km - anchor.odometer_km
            if distance > 0:
                total_l += liters
                total_km += distance
            anchor, liters = f, ZERO
    return total_l, total_km


def _per100(liters: Decimal, km: int) -> Decimal | None:
    return (liters * 100 / km).quantize(Decimal("0.1")) if km else None


def fuel_overview(now=None) -> list[dict]:
    from apps.fleet.models import FuelFill

    since = (now or timezone.now()) - timedelta(days=FUEL_DAYS)
    by_vehicle: dict[int, list] = defaultdict(list)
    plates = {}
    for f in FuelFill.objects.select_related("vehicle").order_by("vehicle_id", "filled_at", "id"):
        by_vehicle[f.vehicle_id].append(f)
        plates[f.vehicle_id] = f.vehicle.plate
    rows = []
    for vid, fills in by_vehicle.items():
        recent = [f for f in fills if f.filled_at >= since]
        # якорь для первого отрезка периода - последняя полная заправка до него
        before = [f for f in fills if f.filled_at < since and f.full_tank and f.odometer_km]
        now_l, now_km = _consumption(before[-1:] + recent)
        all_l, all_km = _consumption(fills)
        current, usual = _per100(now_l, now_km), _per100(all_l, all_km)
        if current is None:
            continue
        rows.append(
            {
                "vehicle": vid,
                "plate": plates[vid],
                "liters": str(sum((f.liters for f in recent), ZERO)),
                "km": now_km,
                "per100": str(current),
                "usual": str(usual) if usual is not None else None,
                "high": usual is not None and current > usual * FUEL_OVER,
            }
        )
    rows.sort(key=lambda r: (not r["high"], -Decimal(r["per100"])))
    return rows


class FuelView(APIView):
    def get_permissions(self):
        return [ModuleRequired("fleet")(), permission_required("fleet.view")()]

    def get(self, request):
        return Response({"days": FUEL_DAYS, "results": fuel_overview()})


# --- документы ---


def missing_docs(membership, modules: set[str], now=None) -> dict:
    from apps.forwarding.models import Order

    since = (now or timezone.now()) - timedelta(days=DOCS_DAYS)
    checks = []
    if modules & {"documents", "ocr"}:
        checks.append("cmr")
    if "finance" in modules:
        checks.append("invoice")
    if "documents" in modules:
        checks.append("act")
    if not checks:
        return {"checks": [], "count": 0, "results": []}
    orders = restrict_orders(
        Order.objects.filter(status__code="completed", updated_at__gte=since).select_related(
            "client"
        ),
        membership,
    )
    ids = list(orders.values_list("pk", flat=True))
    have: dict[str, set[int]] = {c: set() for c in checks}
    if "documents" in modules:
        from apps.documents.models import IssuedDocument

        for kind, order_id in IssuedDocument.objects.filter(
            order_id__in=ids, kind__in=["cmr", "act"]
        ).values_list("kind", "order_id"):
            if kind in have:
                have[kind].add(order_id)
    if "cmr" in have and "ocr" in modules:
        from apps.forwarding.models import TripConsignment
        from apps.ocr.models import ScannedDocument

        trip_orders = defaultdict(set)
        for trip_id, order_id in TripConsignment.objects.filter(
            consignment__order_id__in=ids
        ).values_list("trip_id", "consignment__order_id"):
            trip_orders[trip_id].add(order_id)
        for trip_id in ScannedDocument.objects.filter(
            trip_id__in=trip_orders, doc_type="cmr"
        ).values_list("trip_id", flat=True):
            have["cmr"] |= trip_orders[trip_id]
    if "invoice" in have:
        from apps.finance.models import Invoice

        have["invoice"] = set(
            Invoice.objects.filter(order_id__in=ids, direction="out")
            .exclude(status="cancelled")
            .values_list("order_id", flat=True)
        )
    rows = []
    for o in orders.order_by("-updated_at", "-id"):
        lack = [c for c in checks if o.pk not in have[c]]
        if lack:
            rows.append(
                {
                    "id": o.pk,
                    "number": o.number,
                    "client": o.client.name if o.client_id else "",
                    "missing": lack,
                    "url": f"/orders/{o.pk}",
                }
            )
    return {"checks": checks, "count": len(rows), "results": rows[:DOCS_LIMIT]}


class DocsView(APIView):
    def get_permissions(self):
        return [ModuleRequired("logistics")(), permission_required("orders.view")()]

    def get(self, request):
        modules = set(effective_modules(request))
        return Response(missing_docs(request.membership, modules))
