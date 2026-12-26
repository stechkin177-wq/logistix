"""Зарплата водителей по месяцам: начислено - авансы - недостачи + свои деньги - выплаты.

Остаток переходит из месяца в месяц:
- выплаченный месяц передаёт дальше разницу «к выплате - выплачено» (и долг, и недоплату);
- невыплаченный передаёт только долг водителя, а плюс ждёт выплаты в своём месяце.
Месяцы всегда считаются заново, поэтому недостача или аванс, внесённые в уже выплаченный месяц,
сами попадают в следующий. Ставка действует с указанного месяца и прошлые не пересчитывает; у
выплаченного месяца она заморожена в выплате."""

from collections import defaultdict
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.audit import services as audit
from apps.core.handbooks.models import HandbookValue
from apps.drivers.models import Driver
from apps.forwarding.models import Trip

from . import cash
from .accounting import _money, rate_json, trips_km
from .models import DriverAdvance, DriverPayout, DriverRate, TripReport

CENT = Decimal("0.01")
ZERO = Decimal(0)
KINDS = ("advance", "shortage", "own", "carry")


def parse_month(value) -> date:
    """ГГГГ-ММ (или дата в месяце) -> первое число; пусто - текущий месяц."""
    if not value:
        return timezone.localdate().replace(day=1)
    try:
        return date.fromisoformat(f"{str(value)[:7]}-01")
    except ValueError:
        raise ValidationError({"month": "Формат месяца ГГГГ-ММ"}) from None


def next_month(month: date) -> date:
    return (month + timedelta(days=32)).replace(day=1)


class _Rates:
    """Курсы компании на дату; одинаковые запросы не повторяются."""

    def __init__(self):
        self._seen: dict = {}

    def convert(self, company, amount: Decimal, currency, target, on: date):
        """(сумма в валюте ставки, курс); нет курса - (None, None), сумма в расчёт не входит."""
        from apps.finance.errors import FinanceError
        from apps.finance.fx import resolve_rate

        key = (currency.pk, target.pk, on)
        if key not in self._seen:
            try:
                self._seen[key] = resolve_rate(company, currency, target, on, exact=True)[0]
            except FinanceError:
                self._seen[key] = None
        rate = self._seen[key]
        if rate is None:
            return None, None
        return (amount * rate).quantize(CENT, rounding=ROUND_HALF_UP), rate


class RateBook:
    """Ставки водителей по месяцам: у месяца - последняя, начавшая действовать не позже него."""

    def __init__(self, driver_ids=None):
        rows = DriverRate.objects.select_related("currency").order_by("since")
        if driver_ids is not None:
            rows = rows.filter(driver_id__in=driver_ids)
        self._rows: dict[int, list[DriverRate]] = defaultdict(list)
        for r in rows:
            self._rows[r.driver_id].append(r)

    def on(self, driver_id: int, day: date) -> DriverRate | None:
        found = None
        for r in self._rows.get(driver_id, ()):
            if r.since > day:
                break
            found = r
        return found


def set_rate(driver: Driver, since: date, values: dict, user) -> DriverRate:
    """Ставка с месяца since. Первая ставка водителя действует и на прошлые месяцы."""
    Driver.all_objects.select_for_update().get(pk=driver.pk)
    known = DriverRate.objects.filter(driver=driver)
    if not known.exists():
        since = DriverRate.ALWAYS
    rate = known.filter(since=since).first()
    before = audit.snapshot(rate) if rate else {}
    if rate is None:
        rate = DriverRate(driver=driver, since=since)
    for key, value in values.items():
        setattr(rate, key, value)
    rate.save()
    changes = audit.diff(before, audit.snapshot(rate))
    if changes:
        audit.log("update" if before else "create", rate, user, changes)
    return rate


def _local_day(moment) -> date:
    return timezone.localtime(moment).date()


def payroll(month: date, driver_id: int | None = None, *, everyone: bool = False) -> list[dict]:
    """Расчёт за месяц по водителям: с начала истории, чтобы долг дошёл до этого месяца.

    everyone - показать и работающих водителей без рейсов: ставку задают заранее."""
    month = month.replace(day=1)
    last = next_month(month) - timedelta(days=1)
    only = {} if driver_id is None else {"driver_id": driver_id}
    rates = RateBook(None if driver_id is None else [driver_id])
    trips = list(
        Trip.objects.filter(driver__isnull=False, completed_at__date__lte=last, **only)
        .select_related("driver", "vehicle")
        .order_by("completed_at", "pk")
    )  # fmt: skip
    km = _basis(trips)
    accepted = set(
        TripReport.objects.filter(trip__in=trips, status=TripReport.ACCEPTED)
        .values_list("trip_id", flat=True)
    )  # fmt: skip
    drivers: dict[int, Driver] = {}
    # водитель -> месяц -> рейсы / удержания / выплата
    done: dict = defaultdict(lambda: defaultdict(list))
    held: dict = defaultdict(lambda: defaultdict(list))
    paid: dict = defaultdict(dict)
    for t in trips:
        drivers[t.driver_id] = t.driver
        done[t.driver_id][_local_day(t.completed_at).replace(day=1)].append(t)
    for a in DriverAdvance.objects.filter(
        purpose=DriverAdvance.SALARY, given_on__lte=last, **only
    ).select_related(
        "driver", "currency", "trip"
    ):
        drivers[a.driver_id] = a.driver
        held[a.driver_id][a.given_on.replace(day=1)].append({
            "kind": "advance", "id": a.pk, "date": a.given_on, "amount": a.amount,
            "currency": a.currency, "note": a.note,
            "trip_number": a.trip.number if a.trip_id else "",
        })  # fmt: skip
    for e in cash.salary_entries(trips):
        trip = e.report.trip
        day = _local_day(trip.completed_at)
        held[trip.driver_id][day.replace(day=1)].append({
            "kind": e.kind, "id": e.pk, "amount": e.amount, "currency": e.currency, "note": "",
            "date": day, "trip_number": trip.number,
        })  # fmt: skip
    for p in DriverPayout.objects.filter(month__lte=month, **only).select_related(
        "driver", "currency"
    ):
        drivers[p.driver_id] = p.driver
        paid[p.driver_id][p.month] = p

    idle = set()
    if everyone:
        for d in Driver.objects.exclude(status=Driver.INACTIVE):
            drivers.setdefault(d.pk, d)
            idle.add(d.pk)

    fx = _Rates()
    out = []
    for pk, driver in drivers.items():
        months = sorted({*done[pk], *held[pk], *paid[pk]} - {month})
        days: set[date] = set()  # оплаченные дни: стык двух рейсов - один раз, и на стыке месяцев
        carry, missing = None, {}
        for m in [*months, month]:
            payout = paid[pk].get(m)
            rate = payout or rates.on(pk, m)  # у выплаты та же четвёрка полей, что у ставки
            items = list(held[pk][m])
            if carry:
                items.append(carry)
            row, left = _month_row(
                driver, _trip_rows(done[pk][m], rate, km, accepted, days), rate, items, payout, fx,
                missing,
            )  # fmt: skip
            shown = bool(row["trip_rows"] or items or payout or pk in idle)
            carry = _carry(left, rate, payout, m) or (carry if rate is None else None)
        if shown:
            out.append(row)
    return sorted(out, key=lambda r: (r["driver_name"], r["driver_id"]))


def _basis(trips) -> dict[int, dict]:
    """Пробег и даты рейсов. Даты из сданного отчёта важнее отметок «Выехал» и «Завершил»:
    их проверил офис, а кнопку могли нажать на день позже."""
    out = trips_km(trips)
    reports = TripReport.objects.filter(
        trip__in=trips, status__in=[TripReport.SUBMITTED, TripReport.ACCEPTED]
    )
    for trip_id, data in reports.values_list("trip_id", "trip_data"):
        for key in ("departed_on", "arrived_on"):
            if value := (data or {}).get(key):
                out[trip_id][key] = date.fromisoformat(value)
    return out


def _accrual(rate, row: dict) -> Decimal:
    return rate.per_km * row["km"] + rate.per_day * row["days"] + rate.per_trip


def trip_accruals(driver_ids) -> dict[int, dict]:
    """{рейс: {rate, amount, row}} - начисление за каждый завершённый рейс водителей.

    Те же строки, ставки и общие дни, что в payroll(): прибыль рейса и «Зарплата» не расходятся."""
    ids = {pk for pk in driver_ids if pk}
    if not ids:
        return {}
    trips = list(
        Trip.objects.filter(driver_id__in=ids, completed_at__isnull=False)
        .only("pk", "number", "driver_id", "vehicle_id", "completed_at", "company_id")
        .order_by("completed_at", "pk")
    )  # fmt: skip
    rates = RateBook(ids)
    paid = {
        (p.driver_id, p.month): p
        for p in DriverPayout.objects.filter(driver_id__in=ids).select_related("currency")
    }
    km = _basis(trips)
    done: dict = defaultdict(lambda: defaultdict(list))
    for t in trips:
        done[t.driver_id][_local_day(t.completed_at).replace(day=1)].append(t)
    out = {}
    for driver_id, months in done.items():
        days: set[date] = set()
        for month in sorted(months):
            rate = paid.get((driver_id, month)) or rates.on(driver_id, month)
            for row in _trip_rows(months[month], rate, km, set(), days):
                out[row["trip_id"]] = {
                    "rate": rate, "row": row, "amount": _accrual(rate, row) if rate else None,
                }  # fmt: skip
    return out


def _carry(left: Decimal | None, rate, payout, month: date) -> dict | None:
    """Что уходит в следующий месяц: после выплаты - вся разница, без неё - только долг."""
    if not left or (payout is None and left > 0):
        return None
    return {
        "kind": "carry", "id": 0, "date": next_month(month) - timedelta(days=1),
        "amount": left, "currency": rate.currency, "note": "", "trip_number": "",
    }  # fmt: skip


def _trip_rows(trips, rate, km: dict, accepted: set, paid_days: set) -> list[dict]:
    """Рейсы месяца; дни - календарные, каждый день водителя оплачивается один раз."""
    rows = []
    for t in trips:
        info = km[t.pk]
        done = _local_day(t.completed_at)
        last = info.get("arrived_on") or done
        began = info.get("departed_on") or (
            _local_day(info["started_at"]) if info["started_at"] else last
        )
        days = {began + timedelta(days=i) for i in range(max(0, (last - began).days) + 1)} | {last}
        issues = []
        if rate and rate.per_km and not info["km"]:
            issues.append("no_km")
        if rate and rate.per_day and not (info["started_at"] or info.get("departed_on")):
            issues.append("no_start")
        if t.pk not in accepted:
            issues.append("no_report")
        rows.append({
            "trip_id": t.pk, "trip_number": t.number, "completed_on": done.isoformat(),
            "km": info["km"], "days": len(days - paid_days), "issues": issues,
        })  # fmt: skip
        paid_days |= days
    return rows


def _month_row(driver, rows, rate, held, payout, fx: _Rates, missing: dict) -> tuple[dict, Decimal | None]:
    """(строка расчёта, остаток после выплаты).

    missing - суммы без курса, не вошедшие в расчёт: копятся по месяцам, потому что от них
    зависит и перенесённый остаток."""
    accrued = ZERO
    if rate:
        for row in rows:
            amount = _accrual(rate, row)
            accrued += amount
            row["amount"] = _money(amount)
    sums = dict.fromkeys(KINDS, ZERO)
    by_currency: dict[str, dict[str, Decimal]] = {k: defaultdict(Decimal) for k in KINDS}
    items = []
    for h in sorted(held, key=lambda x: (x["date"], x["kind"], x["id"])):
        code = h["currency"].code
        by_currency[h["kind"]][code] += h["amount"]
        value = used = None
        if rate:
            value, used = fx.convert(
                driver.company, h["amount"], h["currency"], rate.currency, h["date"]
            )
            if value is None:
                missing[code] = missing.get(code, ZERO) + abs(h["amount"])
            else:
                sums[h["kind"]] += value
        items.append({
            **h, "date": h["date"].isoformat(), "amount": _money(h["amount"]), "currency": code,
            "converted": None if value is None else _money(value),
            "rate": None if used is None or used == 1 else f"{used:.6f}".rstrip("0").rstrip("."),
        })  # fmt: skip
    to_pay = accrued - sums["advance"] - sums["shortage"] + sums["own"] + sums["carry"]
    left = to_pay - payout.amount if payout else to_pay
    money = lambda x: _money(x) if rate else None  # noqa: E731
    return {
        "driver_id": driver.pk, "driver_name": driver.full_name,
        "trips": len(rows), "km": sum(r["km"] for r in rows), "days": sum(r["days"] for r in rows),
        "currency": rate.currency.code if rate else None, "rate": rate_json(driver, rate),
        "accrued": money(accrued),
        "advances": {c: _money(v) for c, v in by_currency["advance"].items()},
        "shortages": {c: _money(v) for c, v in by_currency["shortage"].items()},
        "own": {c: _money(v) for c, v in by_currency["own"].items()},
        "advances_total": money(sums["advance"]), "shortages_total": money(sums["shortage"]),
        "own_total": money(sums["own"]), "carry_total": money(sums["carry"]),
        "to_pay": money(to_pay), "left": money(left),
        "payout": payout and {
            "id": payout.pk, "amount": _money(payout.amount), "paid_on": payout.paid_on.isoformat(),
        },
        "no_rate_for": {c: _money(v) for c, v in missing.items()},
        "trip_rows": rows, "held": items,
        "issues": sum(1 for r in rows if r["issues"]) + (1 if missing else 0),
    }, left if rate else None  # fmt: skip


def trip_preview(report) -> dict:
    """Окно приёмки: начисление за рейс, долг водителю, недостача и авансы этого рейса в счёт
    зарплаты; to_pay - сколько выдать после всех вычетов. Долг ещё не принятого отчёта -
    расчётный: записью он станет при приёмке."""
    trip = report.trip
    found = trip_accruals([trip.driver_id]).get(trip.pk) or {}
    rate = found.get("rate")
    debts: dict[str, Decimal] = defaultdict(Decimal)
    lacks: dict[str, Decimal] = defaultdict(Decimal)
    given: dict[str, Decimal] = defaultdict(Decimal)
    for e in cash.entries_of(report):
        if e.kind in ("own", "shortage"):
            (debts if e.kind == "own" else lacks)[e.currency.code] += e.amount
    if report.status != TripReport.ACCEPTED:
        for row in cash.balances(report).values():
            if row.state == "debt":
                debts[row.code] -= row.diff
    total = found.get("amount")
    day = _local_day(trip.completed_at) if trip.completed_at else timezone.localdate()
    currencies = {v.code: v for v in HandbookValue.objects.filter(handbook__code="currency")}
    fx, parts = _Rates(), []
    for a in DriverAdvance.objects.filter(
        trip=trip, driver_id=trip.driver_id, purpose=DriverAdvance.SALARY
    ).select_related("currency"):
        given[a.currency.code] += a.amount
        parts.append((-a.amount, a.currency, a.given_on))
    parts += [(v, currencies[c], day) for c, v in debts.items()]
    parts += [(-v, currencies[c], day) for c, v in lacks.items()]
    for amount, currency, on in parts:
        if total is None:
            break
        value = fx.convert(report.company, amount, currency, rate.currency, on)[0]
        total = None if value is None else total + value
    pair = lambda sums: [{"amount": _money(v), "currency": c} for c, v in sums.items() if v]  # noqa: E731
    return {
        "amount": None if found.get("amount") is None else _money(found["amount"]),
        "currency": rate.currency.code if rate else None,
        "debts": pair(debts), "shortages": pair(lacks), "advances": pair(given),
        "to_pay": None if total is None else _money(total),
        "km": found["row"]["km"] if found else 0, "days": found["row"]["days"] if found else 0,
        "issues": [x for x in found["row"]["issues"] if x != "no_report"] if found else [],
    }  # fmt: skip


@transaction.atomic
def pay(driver: Driver, month: date, amount: Decimal, paid_on: date, expected, user) -> DriverPayout:
    """Отметить месяц выплаченным. expected - «к выплате», которое видел человек: расчёт мог
    измениться, пока окно было открыто, и платить по старой сумме нельзя."""
    today = timezone.localdate()
    if month > today:
        raise ValidationError({"month": "Этот месяц ещё не начался"})
    if paid_on > today:
        raise ValidationError({"paid_on": "Дата выплаты ещё не наступила"})
    if paid_on < month:
        raise ValidationError({"paid_on": "Дата выплаты раньше начала месяца"})
    Driver.all_objects.select_for_update().get(pk=driver.pk)
    rate = RateBook([driver.pk]).on(driver.pk, month)
    row = next(iter(payroll(month, driver.pk)), None)
    if row and row["payout"]:
        raise ValidationError({"detail": "Этот месяц уже выплачен"})
    if row is None or row["to_pay"] is None or row["to_pay"] <= 0:
        raise ValidationError({"detail": "За этот месяц нечего выплачивать"})
    if row["no_rate_for"]:
        codes = ", ".join(sorted(row["no_rate_for"]))
        raise ValidationError({"detail": f"Нет курса {codes}: удержание не вычтено. Укажите курс"})
    if Decimal(str(row["to_pay"])) != expected:
        total = cash.money(Decimal(str(row["to_pay"])))
        raise ValidationError(
            {"detail": f"Расчёт изменился: к выплате {total} {row['currency']}. Проверьте ещё раз"}
        )
    try:
        with transaction.atomic():
            payout = DriverPayout.objects.create(
                driver=driver, month=month, amount=amount, paid_on=paid_on, calculated=expected,
                per_km=rate.per_km, per_day=rate.per_day, per_trip=rate.per_trip,
                currency=rate.currency, created_by=user,
            )  # fmt: skip
    except IntegrityError:
        raise ValidationError({"detail": "Этот месяц уже выплачен"}) from None
    audit.log("create", payout, user, audit.diff({}, audit.snapshot(payout)))
    return payout


@transaction.atomic
def undo(payout: DriverPayout, user) -> None:
    audit.log("delete", payout, user, audit.diff(audit.snapshot(payout), {}))
    payout.delete()
