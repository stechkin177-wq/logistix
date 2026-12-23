"""Рейсовый учёт: расходы рейсов, зарплата и авансы водителей, рейтинг по данным рейсов.

Деньги в учёт не пишутся: расходы читаются из finance.Expense, зарплата считается по ставкам за
закрытые рейсы периода, авансы вычитаются. Пробег рейса - официальные показания (MileageReading)."""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from django.db.models import Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.fleet.models import MileageReading
from apps.forwarding.models import Trip

from . import cash
from .models import DriverAdvance, DriverRate, ReportingSettings, ReportLine, TripReport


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


def payroll(start: date, end: date) -> list[dict]:
    rates = {r.driver_id: r for r in DriverRate.objects.select_related("currency")}
    trips = _completed_trips(start, end)
    km = trips_km(trips)
    stats: dict[int, dict] = defaultdict(lambda: {"trips": 0, "km": 0, "days": 0})
    drivers = {}
    for t in trips:
        s = stats[t.driver_id]
        info = km[t.pk]
        s["trips"] += 1
        s["km"] += info["km"]
        began = info["started_at"].date() if info["started_at"] else t.completed_at.date()
        s["days"] += max(1, (t.completed_at.date() - began).days + 1)
        drivers[t.driver_id] = t.driver
    advances: dict[int, dict[str, float]] = defaultdict(dict)
    for a in DriverAdvance.objects.filter(given_on__gte=start, given_on__lte=end).select_related(
        "driver", "currency"
    ):
        drivers[a.driver_id] = a.driver
        cur = a.currency.code
        advances[a.driver_id][cur] = advances[a.driver_id].get(cur, 0) + _money(a.amount)
    # недостачи и свои деньги водителя - из решений офиса по принятым отчётам этих рейсов
    cash_effect = cash.salary_effect(trips)
    out = []
    for did, driver in drivers.items():
        s = stats[did]
        rate = rates.get(did)
        accrued = None
        currency = None
        if rate:
            currency = rate.currency.code
            accrued = _money(
                rate.per_km * s["km"] + rate.per_day * s["days"] + rate.per_trip * s["trips"]
            )
        adv = advances.get(did, {})
        short = {c: _money(v) for c, v in cash_effect.get(did, {}).items() if v}
        out.append({
            "driver_id": did, "driver_name": driver.full_name, **s, "currency": currency,
            "accrued": accrued, "advances": adv, "shortages": short,
            "to_pay": round(accrued - adv.get(currency, 0) - short.get(currency, 0), 2) if rate else None,
        })  # fmt: skip
    return sorted(out, key=lambda r: r["driver_name"])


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
