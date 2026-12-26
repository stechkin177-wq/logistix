"""Прибыль за период: рейсы, завершённые в нём, поздние суммы прежних рейсов и расходы без рейса.

GET /api/dashboard/profit/?profit_from&profit_to[&rows=1] - карточки дашборда и экран «Из чего
сложилась». Дни до start_date считает прежний расчёт (reports_new / operations), начиная с неё -
profit.Book. Правила описаны в profit.py."""

from collections import defaultdict
from datetime import datetime, time, timedelta
from decimal import Decimal

from django.db.models import Exists, OuterRef, Q
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.models import Company
from apps.core.visibility import colleague_ids, restrict_orders
from apps.finance.engine import use_new_engine
from apps.finance.models import Expense, ExpenseAllocation, Income
from apps.fleet.models import FuelFill, Insurance, ServiceRecord
from apps.forwarding.dashboard import month_bounds, parse_profit_period
from apps.forwarding.finance_lines.models import OrderService
from apps.forwarding.finance_lines.services import margin_pct
from apps.forwarding.models import Order
from apps.forwarding.orders.services import COMPLETED_CODE

from .profit import (
    COST,
    HIRED,
    INCOME,
    OWN,
    REST,
    ZERO,
    Book,
    Item,
    alive,
    group_costs,
    live_orders,
    live_trips,
    local_day,
    q,
    share,
    start_date,
    total,
    trips_of_orders,
)

DAY = timedelta(days=1)
WAITING_SHOWN = 5


def haul(trip, activity: str) -> str:
    """Чей транспорт (то же правило, что haulOf в интерфейсе)."""
    if trip is not None and trip.carrier_id:
        return HIRED
    if activity in (Company.SOLO, Company.CARRIER):
        return OWN
    if activity == Company.FORWARDER:
        return HIRED
    if trip is not None and (trip.own_transport or trip.vehicle_id or trip.driver_id):
        return OWN
    return REST


def _between(first, last) -> dict:
    zone = timezone.get_current_timezone()
    return {
        "completed_at__gte": datetime.combine(first, time.min, tzinfo=zone),
        "completed_at__lt": datetime.combine(last + DAY, time.min, tzinfo=zone),
    }


class Month:
    """Новый расчёт за [first, last]; весь период уже не раньше start_date."""

    def __init__(self, company, first, last):
        self.company, self.first, self.last = company, first, last
        self.start = start_date(company)
        self.new = use_new_engine(company.pk)
        self.no_fx: dict[str, Decimal] = defaultdict(Decimal)
        trips = list(
            live_trips().filter(**_between(first, last))
            .select_related("currency", "vehicle", "driver", "carrier")
            .order_by("completed_at", "pk")
        )  # fmt: skip
        lone = self._orders_without_trips()
        self.book = Book(company, trips, lone)
        self.rows = [self._trip_row(self.book.trips[t.pk]) for t in trips]
        self.rows += [self._order_row(pk) for pk in lone if pk in self.book.orders]
        self.late = self._late()
        self.expenses = self._no_trip()

    # --- рейсы ---

    def _counted_before(self, item: Item) -> bool:
        """Сумма уже вошла в прибыль прежнего месяца (строка заказа датирована до start_date)."""
        begin = self.company.accounting_start
        return bool(
            item.booked and item.day and item.day < self.start and (not begin or item.day >= begin)
        )

    def _row(self, items, **extra) -> dict:
        for i in items:
            if i.value is None:
                self.no_fx[i.currency] += i.raw
        now = [i for i in items if not self._counted_before(i)]
        before = [i for i in items if self._counted_before(i)]
        return {
            "income": total(now, INCOME), "cost": total(now, COST),
            "earlier": total(before, INCOME) - total(before, COST),
            "costs": [(i, i.value) for i in now if i.side == COST and i.value], **extra,
        }  # fmt: skip

    def _trip_row(self, s) -> dict:
        t = s.trip
        return self._row(
            s.items, kind="trip", id=t.pk, number=t.number, date=s.done, orders=s.orders,
            haul=haul(t, self.company.activity), vehicle=t.vehicle_id if not t.carrier_id else None,
            plate=(t.vehicle.plate if t.vehicle_id else t.vehicle_plate),
            driver=(t.driver.full_name if t.driver_id else t.driver_name),
            carrier=t.carrier.name if t.carrier_id else "", preliminary=bool(s.preliminary),
        )  # fmt: skip

    def _order_row(self, pk) -> dict:
        o = self.book.orders[pk]
        return self._row(
            self.book.shared[pk], kind="order", id=pk, number=o.number, date=local_day(o.completed_at),
            orders=[pk], haul=haul(None, self.company.activity), vehicle=None, plate="", driver="",
            carrier="", preliminary=False,
        )  # fmt: skip

    def _orders_without_trips(self) -> list[int]:
        """Заказы, выполненные без рейса: их месяц - день завершения заказа."""
        ids = list(
            live_orders().filter(status__code=COMPLETED_CODE, **_between(self.first, self.last))
            .order_by("completed_at", "pk").values_list("pk", flat=True)
        )  # fmt: skip
        busy = trips_of_orders(ids)
        return [pk for pk in ids if not busy.get(pk)]

    # --- поздние суммы рейсов, завершённых до start_date ---

    def _late(self) -> list[dict]:
        """Строки заказов прежних рейсов с датой в этом периоде: прежний расчёт учёл бы их здесь."""
        sheet, found = self.book.sheet, []  # (заказ, рейс строки, Item)
        if self.new:
            period = {"recognized_on__gte": self.first, "recognized_on__lte": self.last}
            for r in (
                Income.objects.filter(**period).exclude(status="void").select_related("currency")
            ):
                found.append((r.order_id, None, Item(
                    INCOME, "income", r.title, sheet.snapshot(r, r.amount, r.recognized_on),
                    r.amount, r.currency.code, r.order_id, r.recognized_on,
                )))  # fmt: skip
            on = Q(legacy_line__isnull=True, expense__expense_date__range=(self.first, self.last))
            on |= Q(legacy_line__date__range=(self.first, self.last))
            for a in ExpenseAllocation.objects.filter(
                on, order__isnull=False, expense__status="active"
            ).select_related("expense__currency", "expense__category"):
                e = a.expense
                found.append((a.order_id, a.trip_id or e.trip_id, Item(
                    COST, "carrier" if e.kind == "carrier_transport" else "expense",
                    e.category.name, sheet.snapshot(e, a.amount, e.expense_date), a.amount,
                    e.currency.code, a.order_id,
                )))  # fmt: skip
        else:
            for line in OrderService.objects.filter(
                date__range=(self.first, self.last), order__deleted_at__isnull=True
            ).select_related("order__currency"):
                for side, amount in ((INCOME, line.income), (COST, line.expense)):
                    if amount:
                        carrier = line.trip_id or line.category.strip().lower() == "перевозка"
                        found.append((line.order_id, line.trip_id, Item(
                            side, "carrier" if carrier else "expense", line.category or line.title,
                            sheet.convert(amount, line.order.currency, line.date), amount,
                            line.order.currency.code, line.order_id,
                        )))  # fmt: skip
        orders = {
            o.pk: o for o in live_orders().filter(pk__in={f[0] for f in found})
        }  # fmt: skip
        trips_of = trips_of_orders(orders)
        line_trips = {
            t.pk: t for t in live_trips().filter(
                pk__in={f[1] for f in found if f[1]} | {t for m in trips_of.values() for t in m}
            )
        }  # fmt: skip
        out: dict[tuple, dict] = {}
        for order_id, trip_id, item in found:
            order = orders.get(order_id)
            if order is None:
                continue
            for trip, value in self._old_parts(order, trip_id, item, trips_of, line_trips):
                if item.value is None:
                    self.no_fx[item.currency] += item.raw
                    break
                key = (order_id, trip.pk if trip else None)
                row = out.setdefault(key, {
                    "kind": "late", "id": trip.pk if trip else order_id, "order": trip is None,
                    "number": trip.number if trip else order.number, "date": None,
                    "orders": [order_id], "haul": haul(trip, self.company.activity),
                    "vehicle": trip.vehicle_id if trip and not trip.carrier_id else None,
                    "plate": "", "driver": "", "carrier": "", "preliminary": False,
                    "income": ZERO, "cost": ZERO, "earlier": ZERO, "costs": [],
                })  # fmt: skip
                if item.side == INCOME:
                    row["income"] += value
                else:
                    row["cost"] += value
                    row["costs"].append((item, value))
        return [out[k] for k in sorted(out, key=lambda k: (k[0], k[1] or 0))]

    def _old_parts(self, order, trip_id, item, trips_of, trips):
        """Доли суммы, приходящиеся на рейсы, завершённые до start_date."""
        value = item.value or ZERO
        if trip_id in trips:
            done = local_day(trips[trip_id].completed_at)
            return [(trips[trip_id], value)] if done and done < self.start else []
        siblings = trips_of.get(order.pk)
        if not siblings:
            done = local_day(order.completed_at)
            return [(None, value)] if done and done < self.start else []
        return [
            (trips[pk], share(value, len(siblings), i))
            for i, (pk, done) in enumerate(siblings.items()) if done and done < self.start
        ]  # fmt: skip

    # --- расходы без рейса ---

    def _no_trip(self) -> list[dict]:
        rows = (
            Expense.objects.filter(status="active", expense_date__range=(self.first, self.last))
            .select_related("category", "currency", "trip")
            .prefetch_related("allocations")
        )
        if not self.new:  # зеркало строк заказа: сами строки уже посчитаны
            rows = rows.exclude(source="migrated")
        rows = list(rows.order_by("expense_date", "pk"))
        live = alive(
            {e.trip_id for e in rows} | {a.trip_id for e in rows for a in e.allocations.all()}
        )
        orders = set()
        if self.new:
            ids = {a.order_id for e in rows for a in e.allocations.all() if a.order_id}
            orders = set(live_orders().filter(pk__in=ids).values_list("pk", flat=True))
        vehicles = vehicles_of([e.pk for e in rows])
        out = []
        for e in rows:
            left = ZERO if e.trip_id in live else e.amount
            if left:
                left -= sum(
                    (a.amount for a in e.allocations.all()
                     if a.trip_id in live or a.order_id in orders), ZERO,
                )  # fmt: skip
            if not left:
                continue
            value = self.book.sheet.snapshot(e, left, e.expense_date)
            if value is None:
                self.no_fx[e.currency.code] += left
                continue
            of = vehicles.get(e.pk) or [None]
            for i, vehicle in enumerate(of):
                out.append({
                    "id": e.pk, "date": e.expense_date, "title": e.title,
                    "category": e.category.name, "by_hand": e.category.code == "DRIVER",
                    "value": share(value, len(of), i),
                    "vehicle": vehicle and vehicle[0], "plate": vehicle[1] if vehicle else "",
                    "trip": e.trip.number if e.trip_id else "",
                })  # fmt: skip
        return out

    # --- итоги ---

    def summary(self) -> dict:
        parts = {
            k: {"trips": 0, "income": ZERO, "cost": ZERO, "other": ZERO}
            for k in (OWN, HIRED, REST)
        }  # fmt: skip
        vehicles: dict[int, dict] = {}

        def vehicle(pk, plate):
            v = vehicles.setdefault(pk, {
                "vehicle": pk, "plate": "", "count": 0, "trips": ZERO, "other": defaultdict(Decimal),
            })  # fmt: skip
            v["plate"] = v["plate"] or plate
            return v

        for r in [*self.rows, *self.late]:
            p = parts[r["haul"]]
            p["trips"] += r["kind"] == "trip"
            p["income"] += r["income"]
            p["cost"] += r["cost"]
            if r["vehicle"]:
                v = vehicle(r["vehicle"], r["plate"])
                v["count"] += r["kind"] == "trip"
                v["trips"] += r["income"] - r["cost"]
        only = haul(None, self.company.activity)  # не смешанная компания: всё на одной стороне
        for e in self.expenses:
            parts[OWN if e["vehicle"] else only]["other"] += e["value"]
            if e["vehicle"]:
                vehicle(e["vehicle"], e["plate"])["other"][e["category"]] += e["value"]
        income = sum((p["income"] for p in parts.values()), ZERO)
        cost = sum((p["cost"] for p in parts.values()), ZERO)
        other = sum((p["other"] for p in parts.values()), ZERO)
        by_category: dict[str, Decimal] = defaultdict(Decimal)
        for e in self.expenses:
            by_category[e["category"]] += e["value"]
        return {
            "income": income, "cost": cost, "other": other, "profit": income - cost - other,
            "parts": parts, "vehicles": list(vehicles.values()), "by_category": by_category,
            "costs": group_costs([c for r in [*self.rows, *self.late] for c in r["costs"]]),
            "preliminary": sum(r["preliminary"] for r in self.rows),
        }  # fmt: skip


def vehicles_of(expense_ids) -> dict[int, list[tuple[int, str]]]:
    """Машины расходов: расход связан с обслуживанием, страховкой или заправкой машины."""
    out: dict[int, dict[int, str]] = defaultdict(dict)
    for model in (ServiceRecord, Insurance, FuelFill):
        for expense, pk, plate in model.objects.filter(expense__in=expense_ids).values_list(
            "expense_id", "vehicle_id", "vehicle__plate"
        ):
            out[expense][pk] = plate
    return {k: sorted(v.items()) for k, v in out.items()}


def split_period(company, first, last):
    """((начало, конец) прежнего расчёта | None, (начало, конец) нового | None)."""
    start = start_date(company)
    old = (first, min(last, start - DAY)) if first < start else None
    new = (max(first, start), last) if last >= start else None
    return old, new


def period_totals(company, first, last) -> dict | None:
    """Доход, расход и прибыль новой части периода; None - период целиком до start_date."""
    _, new = split_period(company, first, last)
    if new is None:
        return None
    month = Month(company, *new)
    s = month.summary()
    return {
        "currency": month.book.sheet.base.code, "income": s["income"], "cost": s["cost"] + s["other"],
        "profit": s["profit"], "no_fx": dict(month.no_fx), "month": month, "summary": s,
    }  # fmt: skip


def old_totals(company, first, last) -> dict:
    from apps.finance.summary import old_summary

    s = old_summary(company, first, last)
    return {
        "income": s["income_kzt"], "cost": s["expense_kzt"], "profit": s["diff_kzt"],
        "no_rate": s["no_rate"],
    }  # fmt: skip


def waiting_orders(first, last, membership) -> dict:
    """Заказы, завершённые в периоде, у которых рейс ещё не закрыт: их прибыль попадёт в месяц
    завершения рейса, пока её нет ни в одном."""
    done = live_orders().filter(status__code=COMPLETED_CODE, **_between(first, last))
    open_trips = live_trips().filter(completed_at__isnull=True, consignments__order=OuterRef("pk"))
    rows = restrict_orders(done.filter(Exists(open_trips)), membership).order_by("completed_at", "pk")
    return {
        "count": rows.count(),
        "orders": [{"id": o.pk, "number": o.number} for o in rows[:WAITING_SHOWN]],
    }


def _salary_twice(summary, month) -> Decimal:
    """Зарплата начислена по рейсам, а её же внесли общим расходом статьи «Водитель»: сумма таких."""
    accrued = any(c["kind"] == "salary" and c["value"] for c in summary["costs"])
    return sum((e["value"] for e in month.expenses if e["by_hand"]), ZERO) if accrued else ZERO


def _s(value) -> str:
    return str(q(value))


def _rows_json(month: Month, membership) -> dict:
    """Строки экрана «Из чего сложилась»; чужие заказы (права по отделам) - одной суммой."""
    every = [*month.rows, *month.late]
    visible = None
    if colleague_ids(membership) is not None:
        ids = {pk for r in every for pk in r["orders"]}
        visible = set(
            restrict_orders(Order.objects.filter(pk__in=ids), membership).values_list(
                "pk", flat=True
            )
        )
    shown, hidden = [], {"count": 0, "income": ZERO, "cost": ZERO}
    for r in every:
        if visible is not None and not set(r["orders"]) <= visible:
            hidden["count"] += 1
            hidden["income"] += r["income"]
            hidden["cost"] += r["cost"]
            continue
        shown.append({
            "kind": r["kind"], "id": r["id"], "to_order": r["kind"] == "order" or bool(r.get("order")),
            "number": r["number"], "date": r["date"] and r["date"].isoformat(), "haul": r["haul"],
            "plate": r["plate"], "driver": r["driver"], "carrier": r["carrier"],
            "preliminary": r["preliminary"], "income": _s(r["income"]), "cost": _s(r["cost"]),
            "profit": _s(r["income"] - r["cost"]), "earlier": _s(r["earlier"]) if r["earlier"] else None,
        })  # fmt: skip
    return {
        "rows": shown,
        "hidden": hidden["count"] and {
            "count": hidden["count"], "income": _s(hidden["income"]), "cost": _s(hidden["cost"]),
            "profit": _s(hidden["income"] - hidden["cost"]),
        } or None,
        "expenses": [
            {**{k: v for k, v in e.items() if k != "by_hand"}, "date": e["date"].isoformat(), "value": _s(e["value"])}
            for e in month.expenses
        ],
    }  # fmt: skip


def profit_data(company, first, last, membership, *, rows: bool = False) -> dict:
    old, new = split_period(company, first, last)
    data = {
        "period_from": first.isoformat(), "period_to": last.isoformat(),
        "full_from": start_date(company).isoformat(), "full": new is not None, "old": None,
    }  # fmt: skip
    if new is None:
        return data
    t = period_totals(company, first, last)
    s, month = t["summary"], t["month"]
    income, profit = s["income"], s["profit"]
    if old:
        before = old_totals(company, *old)
        income, profit = income + before["income"], profit + before["profit"]
        for code, value in before.pop("no_rate").items():
            t["no_fx"][code] = t["no_fx"].get(code, ZERO) + value
        data["old"] = {"to": old[1].isoformat(), **{k: _s(v) for k, v in before.items()}}
    margin = margin_pct(income, profit)
    data |= {
        "currency": t["currency"], "profit": _s(profit),
        "margin_pct": None if margin is None else str(margin),
        "income": _s(s["income"]), "trip_costs": _s(s["cost"]), "other_costs": _s(s["other"]),
        "costs": [{**c, "value": _s(c["value"])} for c in s["costs"]],
        "other": [
            {"title": k, "value": _s(v)}
            for k, v in sorted(s["by_category"].items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        "parts": {
            k: {
                "trips": p["trips"], "income": _s(p["income"]), "trip_costs": _s(p["cost"]),
                "other_costs": _s(p["other"]), "profit": _s(p["income"] - p["cost"] - p["other"]),
            }
            for k, p in s["parts"].items()
        },
        "trips": sum(p["trips"] for p in s["parts"].values()),
        "salary_twice": _s(_salary_twice(s, month)),
        "waiting": waiting_orders(first, last, membership),
        "preliminary": s["preliminary"], "no_fx": {c: _s(v) for c, v in t["no_fx"].items()},
    }  # fmt: skip
    if rows:
        data |= _rows_json(month, membership)
    return data


class ProfitView(APIView):
    def get_permissions(self):
        return [
            ModuleRequired("finance")(), ModuleRequired("logistics")(),
            permission_required("finance.view")(),
        ]  # fmt: skip

    def get(self, request):
        company = Company.objects.get(pk=request.membership.company_id)
        period = parse_profit_period(request.query_params)
        if period is None:
            first, nxt = month_bounds(timezone.localdate())
            period = (first, nxt - DAY)
        rows = request.query_params.get("rows") == "1"
        return Response(profit_data(company, *period, request.membership, rows=rows))


MONTHS = 6


def _month_back(first, n: int):
    """Первый день месяца за n месяцев до first."""
    index = first.year * 12 + first.month - 1 - n
    return first.replace(year=index // 12, month=index % 12 + 1)


def months_data(company, today) -> dict:
    """Прибыль за последние шесть месяцев и за те же дни прошлого месяца (для сравнения «+12%»).

    Считает finance.summary.period_money - та же цифра, что в карточке «Деньги»."""
    from apps.finance.summary import BASE_CURRENCY_CODE, period_money

    current = today.replace(day=1)
    months, currency = [], BASE_CURRENCY_CODE
    for n in range(MONTHS - 1, -1, -1):
        first = _month_back(current, n)
        month = period_money(company, first, _month_back(first, -1) - DAY)
        currency = month.get("currency") or currency
        months.append((first, month))
    # столбцы в одной валюте; месяц без курса к ней не показываем суммой в тенге
    rows = [
        {
            "month": first.isoformat()[:7],
            "profit": _s(
                m["diff_kzt"] if (m.get("currency") or BASE_CURRENCY_CODE) == currency else ZERO
            ),
        }
        for first, m in months
    ]
    before = _month_back(current, 1)
    same = min(before + (today - current), current - DAY)
    return {
        "currency": currency, "months": rows,
        "prev_same_days": {
            "to": same.isoformat(), "profit": _s(period_money(company, before, same)["diff_kzt"]),
        },
    }  # fmt: skip


class ProfitMonthsView(APIView):
    """GET /api/dashboard/profit-months/ - график прибыли на дашборде."""

    def get_permissions(self):
        return [ModuleRequired("finance")(), permission_required("finance.view")()]

    def get(self, request):
        company = Company.objects.get(pk=request.membership.company_id)
        return Response(months_data(company, timezone.localdate()))
