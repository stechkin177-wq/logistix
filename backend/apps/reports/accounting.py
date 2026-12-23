"""Рейсовый учёт: расходы рейсов, зарплата и авансы водителей, рейтинг по данным рейсов.

Деньги в учёт не пишутся: расходы читаются из finance.Expense, зарплата считается по ставкам за
закрытые рейсы периода, авансы вычитаются. Пробег рейса - официальные показания (MileageReading)."""

from collections import defaultdict
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db.models import Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.fleet.models import MileageReading
from apps.forwarding.models import Trip

from . import cash
from .models import DriverAdvance, DriverRate, ReportingSettings, ReportLine, TripReport

CENT = Decimal("0.01")


def get_settings() -> ReportingSettings:
    obj, _ = ReportingSettings.objects.get_or_create()
    return obj


def parse_period(params) -> tuple[date, date]:
    """?from=&to= (ГГГГ-ММ-ДД); по умолчанию с начала текущего месяца по сегодня."""
    today = timezone.localdate()
    try:
        start = date.fromisoformat(params.get("from") or "") if params.get("from") else None
        end = date.fromisoformat(params.get("to") or "") if params.get("to") else None
    except ValueError:
        raise ValidationError({"period": "Формат даты ГГГГ-ММ-ДД"}) from None
    start = start or today.replace(day=1)
    end = end or today
    if end < start:
        raise ValidationError({"period": "Конец периода раньше начала"})
    if (end - start).days > 366:
        raise ValidationError({"period": "Период не больше года"})
    return start, end


def _money(x) -> float:
    return float(Decimal(x or 0).quantize(Decimal("0.01")))


def trips_km(trips) -> dict[int, dict]:
    """По рейсам: официальный пробег тягача (конец минус начало), дата выезда."""
    ids = [t.pk for t in trips]
    vehicles = {t.pk: t.vehicle_id for t in trips}
    start: dict[int, MileageReading] = {}
    end: dict[int, MileageReading] = {}
    for r in MileageReading.objects.filter(trip_id__in=ids):
        if r.vehicle_id != vehicles.get(r.trip_id):
            continue
        (start if r.source == MileageReading.TRIP_START else end)[r.trip_id] = r
    out = {}
    for pk in ids:
        s, e = start.get(pk), end.get(pk)
        km = max(0, e.odometer_km - s.odometer_km) if s and e else 0
        out[pk] = {"km": km, "started_at": s.recorded_at if s else None}
    return out


def _completed_trips(start: date, end: date):
    return list(
        Trip.objects.filter(
            driver__isnull=False, completed_at__date__gte=start, completed_at__date__lte=end
        ).select_related("driver", "vehicle")
    )


# --- расходы рейсов ---


def trip_costs(start: date, end: date) -> list[dict]:
    from apps.finance.models import Expense

    rows: dict[int, dict] = {}
    expenses = Expense.objects.filter(
        status="active", trip__isnull=False, expense_date__gte=start, expense_date__lte=end
    ).select_related("trip", "trip__driver", "currency", "category")
    for e in expenses:
        row = rows.setdefault(e.trip_id, _cost_row(e.trip))
        cur = e.currency.code
        row["expenses"][cur] = row["expenses"].get(cur, 0) + _money(e.amount)
        cat = e.category.name if e.category_id else "-"
        row["categories"][cat] = row["categories"].get(cat, 0) + _money(e.amount)
    # строки отчётов водителей, ещё не перенесённые в учёт
    lines = ReportLine.objects.filter(
        expense__isnull=True,
        report__status__in=[TripReport.SUBMITTED, TripReport.ACCEPTED],
        spent_on__gte=start,
        spent_on__lte=end,
    ).select_related("report__trip", "report__trip__driver", "currency")
    for ln in lines:
        trip = ln.report.trip
        row = rows.setdefault(trip.pk, _cost_row(trip))
        cur = ln.currency.code
        row["pending"][cur] = row["pending"].get(cur, 0) + _money(ln.amount)
    km = trips_km([r.pop("_trip") for r in rows.values()])
    for pk, row in rows.items():
        row["km"] = km[pk]["km"]
        if row["km"] and len(row["expenses"]) == 1:
            ((cur, total),) = row["expenses"].items()
            row["per_km"] = {"currency": cur, "value": round(total / row["km"], 2)}
    return sorted(rows.values(), key=lambda r: r["trip_number"])


def _cost_row(trip) -> dict:
    return {
        "_trip": trip, "trip_id": trip.pk, "trip_number": trip.number,
        "driver_name": trip.driver.full_name if trip.driver_id else trip.driver_name,
        "expenses": {}, "pending": {}, "categories": {}, "km": 0, "per_km": None,
    }  # fmt: skip


# --- зарплата и авансы ---


def _convert(company, amount: Decimal, currency, target, on: date):
    """(сумма в валюте ставки, курс на дату); нет курса - (None, None), сумма не вычитается."""
    from apps.finance.errors import FinanceError
    from apps.finance.fx import resolve_rate

    try:
        rate = resolve_rate(company, currency, target, on)[0]
    except FinanceError:
        return None, None
    return (amount * rate).quantize(CENT, rounding=ROUND_HALF_UP), rate


def _trip_rows(trips, rate: DriverRate | None) -> tuple[list[dict], set[date], int]:
    """Рейсы водителя с начислением; дни - календарные: день на стыке двух рейсов один раз."""
    km = trips_km(trips)
    accepted = set(
        TripReport.objects.filter(trip__in=trips, status=TripReport.ACCEPTED)
        .values_list("trip_id", flat=True)
    )  # fmt: skip
    rows, all_days, total = [], set(), 0
    for t in sorted(trips, key=lambda x: (x.completed_at, x.pk)):
        info = km[t.pk]
        done = timezone.localtime(t.completed_at).date()
        began = timezone.localtime(info["started_at"]).date() if info["started_at"] else done
        days = {began + timedelta(days=i) for i in range(max(0, (done - began).days) + 1)} | {done}
        issues = []
        if rate and rate.per_km and not info["km"]:
            issues.append("no_km")
        if rate and rate.per_day and not info["started_at"]:
            issues.append("no_start")
        if t.pk not in accepted:
            issues.append("no_report")
        rows.append({
            "trip_id": t.pk, "trip_number": t.number, "completed_on": done.isoformat(),
            "km": info["km"], "days": len(days - all_days), "issues": issues,
        })  # fmt: skip
        all_days |= days
        total += info["km"]
    return rows, all_days, total


def payroll(start: date, end: date) -> list[dict]:
    """Зарплата за период: начислено по ставкам - авансы - недостачи + свои деньги водителя.

    Удержания в другой валюте пересчитываются в валюту ставки по курсу компании на их дату."""
    rates = {r.driver_id: r for r in DriverRate.objects.select_related("currency")}
    trips = _completed_trips(start, end)
    by_driver: dict[int, list] = defaultdict(list)
    drivers = {}
    for t in trips:
        by_driver[t.driver_id].append(t)
        drivers[t.driver_id] = t.driver
    held: dict[int, list[dict]] = defaultdict(list)
    for a in DriverAdvance.objects.filter(given_on__gte=start, given_on__lte=end).select_related(
        "driver", "currency", "trip"
    ):
        drivers[a.driver_id] = a.driver
        held[a.driver_id].append({
            "kind": "advance", "id": a.pk, "date": a.given_on, "amount": a.amount,
            "currency": a.currency, "note": a.note,
            "trip_number": a.trip.number if a.trip_id else "",
        })  # fmt: skip
    for e in cash.salary_entries(trips):
        trip = e.report.trip
        held[trip.driver_id].append({
            "kind": e.kind, "id": e.pk, "amount": e.amount, "currency": e.currency, "note": "",
            "date": timezone.localtime(trip.completed_at).date(), "trip_number": trip.number,
        })  # fmt: skip
    return sorted(
        (_payroll_row(d, by_driver[pk], rates.get(pk), held[pk]) for pk, d in drivers.items()),
        key=lambda r: r["driver_name"],
    )


def _payroll_row(driver, trips, rate: DriverRate | None, held: list[dict]) -> dict:
    rows, days, km = _trip_rows(trips, rate)
    accrued = None
    if rate:
        accrued = rate.per_km * km + rate.per_day * len(days) + rate.per_trip * len(rows)
        accrued = accrued.quantize(CENT, rounding=ROUND_HALF_UP)
        for row in rows:
            row["amount"] = _money(
                rate.per_km * row["km"] + rate.per_day * row["days"] + rate.per_trip
            )
    sums = {"advance": Decimal(0), "shortage": Decimal(0), "own": Decimal(0)}
    by_currency: dict[str, dict[str, Decimal]] = {k: defaultdict(Decimal) for k in sums}
    missing: dict[str, Decimal] = defaultdict(Decimal)  # нет курса: в расчёт не вошло
    items = []
    for h in sorted(held, key=lambda x: (x["date"], x["kind"], x["id"])):
        code = h["currency"].code
        by_currency[h["kind"]][code] += h["amount"]
        value = fx = None
        if rate:
            value, fx = _convert(driver.company, h["amount"], h["currency"], rate.currency, h["date"])
            if value is None:
                missing[code] += h["amount"]
            else:
                sums[h["kind"]] += value
        items.append({
            **h, "date": h["date"].isoformat(), "amount": _money(h["amount"]), "currency": code,
            "converted": None if value is None else _money(value),
            "rate": None if fx is None or fx == 1 else str(fx.normalize()),
        })  # fmt: skip
    to_pay = accrued - sums["advance"] - sums["shortage"] + sums["own"] if rate else None
    money = lambda x: _money(x) if rate else None  # noqa: E731
    return {
        "driver_id": driver.pk, "driver_name": driver.full_name,
        "trips": len(rows), "km": km, "days": len(days),
        "currency": rate.currency.code if rate else None, "rate": rate_json(driver, rate),
        "accrued": money(accrued),
        "advances": {c: _money(v) for c, v in by_currency["advance"].items()},
        "shortages": {c: _money(v) for c, v in by_currency["shortage"].items()},
        "own": {c: _money(v) for c, v in by_currency["own"].items()},
        "advances_total": money(sums["advance"]), "shortages_total": money(sums["shortage"]),
        "own_total": money(sums["own"]), "to_pay": money(to_pay),
        "no_rate_for": {c: _money(v) for c, v in missing.items()},
        "trip_rows": rows, "held": items,
        "issues": sum(1 for r in rows if r["issues"]) + (1 if missing else 0),
    }  # fmt: skip


def rate_json(driver, rate: DriverRate | None) -> dict:
    return {
        "driver_id": driver.pk, "driver_name": driver.full_name,
        "per_km": str(rate.per_km) if rate else "0", "per_day": str(rate.per_day) if rate else "0",
        "per_trip": str(rate.per_trip) if rate else "0",
        "currency": rate.currency.code if rate else "",
    }  # fmt: skip


def advance_json(a: DriverAdvance) -> dict:
    return {
        "id": a.pk, "driver_id": a.driver_id, "driver_name": a.driver.full_name,
        "trip_id": a.trip_id, "trip_number": a.trip.number if a.trip_id else "",
        "amount": str(a.amount), "currency": a.currency.code,
        "given_on": a.given_on.isoformat(), "note": a.note,
    }  # fmt: skip


# --- рейтинг ---


def rating(start: date, end: date) -> list[dict]:
    cfg = get_settings()
    now = timezone.now()
    trips = _completed_trips(start, end)
    km = trips_km(trips)
    reports = {r.trip_id: r for r in TripReport.objects.filter(trip__in=trips)}
    liters = dict(
        ReportLine.objects.filter(report__trip__in=trips, kind=ReportLine.FUEL)
        .values_list("report__trip_id")
        .annotate(s=Sum("liters"))
    )
    by_driver: dict[int, dict] = {}
    for t in trips:
        d = by_driver.setdefault(
            t.driver_id,
            {"driver_id": t.driver_id, "driver_name": t.driver.full_name, "trips": 0, "km": 0,
             "evaluated": 0, "on_time": 0, "clean": 0, "fuel_l": 0.0},
        )  # fmt: skip
        d["trips"] += 1
        d["km"] += km[t.pk]["km"]
        d["fuel_l"] += float(liters.get(t.pk) or 0)
        deadline = t.completed_at + timedelta(days=cfg.report_due_days)
        rep = reports.get(t.pk)
        submitted = rep is not None and rep.submitted_at is not None
        if not submitted and now <= deadline:
            continue  # срок сдачи ещё не вышел
        d["evaluated"] += 1
        if submitted and rep.submitted_at <= deadline:
            d["on_time"] += 1
        if submitted and rep.returns_count == 0:
            d["clean"] += 1
    total_w = cfg.weight_on_time + cfg.weight_clean
    out = []
    for d in by_driver.values():
        n = d["evaluated"]
        score = None
        if n and total_w:
            score = round(
                (cfg.weight_on_time * d["on_time"] / n + cfg.weight_clean * d["clean"] / n)
                / total_w * 100
            )  # fmt: skip
        d["score"] = score
        d["l_per_100km"] = (
            round(d["fuel_l"] / d["km"] * 100, 1) if d["km"] and d["fuel_l"] else None
        )
        out.append(d)
    return sorted(out, key=lambda r: (r["score"] is None, -(r["score"] or 0), r["driver_name"]))
