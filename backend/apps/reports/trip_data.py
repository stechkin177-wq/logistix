"""Данные рейса, которые водитель вводит с телефона: даты, страны по датам, дни в каждой стране,
топливо в баках, сколько денег осталось. Плюс суточные: дни в стране x норма компании.

Суточные считает система при сдаче отчёта (строки source="perdiem"); водитель сумм не видит."""

from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.handbooks.models import HandbookValue

from .models import ReportingSettings, ReportLine, TripReport

MAX_ROUTE = 60
MAX_MONEY = Decimal("999999999")
PER_DIEM_WORDS = ("командиров", "суточн")


def countries() -> list[dict]:
    cfg = ReportingSettings.objects.first() or ReportingSettings.objects.create()
    return cfg.countries or []


def _day(value, name: str) -> str | None:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(str(value)).isoformat()
    except ValueError:
        raise ValidationError({"trip_data": f"{name}: дата в формате ГГГГ-ММ-ДД"}) from None


def _decimal(value, name: str, top=MAX_MONEY) -> str | None:
    if value in (None, ""):
        return None
    try:
        number = Decimal(str(value).replace("\u00a0", "").replace(" ", "").replace(",", "."))
    except InvalidOperation:
        number = None
    if number is None or not number.is_finite() or number < 0 or number > top:
        raise ValidationError({"trip_data": f"{name}: введите число"})
    return str(number)


def _country(value) -> str:
    code = str(value or "").strip().upper()[:2]
    if code and not code.isalpha():
        raise ValidationError({"trip_data": "Неизвестная страна"})
    return code


def clean(data, *, zero_days=False) -> dict:
    """zero_days - офис явно поставил стране 0 дней: это решение, а не пустое поле."""
    if not isinstance(data, dict):
        raise ValidationError({"trip_data": "Ожидается объект"})
    out: dict = {}
    for key, name in (("departed_on", "Дата выезда"), ("arrived_on", "Дата приезда")):
        if day := _day(data.get(key), name):
            out[key] = day
    if out.get("departed_on", "") > out.get("arrived_on", "9999"):
        raise ValidationError({"trip_data": "Дата приезда раньше даты выезда"})
    for key, name in (("fuel_left", "Топливо в баке"), ("fuel_left_reefer", "Топливо рефа")):
        if (value := _decimal(data.get(key), name, Decimal(99999))) is not None:
            out[key] = value
    route = data.get("route")
    if isinstance(route, list):
        steps = []
        for x in route[:MAX_ROUTE]:
            if isinstance(x, dict) and _country(x.get("country")) and (day := _day(x.get("on"), "Страна")):
                steps.append({"country": _country(x["country"]), "on": day})
        out["route"] = sorted(steps, key=lambda x: x["on"])
    days = data.get("days")
    if isinstance(days, dict):
        out["days"] = {}
        for code, value in days.items():
            number = _decimal(value, "Дни в стране", Decimal(366))
            if number is not None and _country(code) and (zero_days or Decimal(number) > 0):
                if Decimal(number) != int(Decimal(number)):
                    raise ValidationError({"trip_data": "Дни в стране: целое число"})
                out["days"][_country(code)] = int(Decimal(number))
    remaining = data.get("remaining")
    if isinstance(remaining, dict):
        known = set(
            HandbookValue.objects.filter(handbook__code="currency", is_active=True)
            .values_list("code", flat=True)
        )  # fmt: skip
        out["remaining"] = {
            code: amount for code, value in remaining.items()
            if code in known and (amount := _decimal(value, "Остаток денег")) is not None
        }  # fmt: skip
    return out


def period(report: TripReport) -> tuple[date | None, date | None]:
    """Выезд и приезд: что ввёл водитель, иначе отметки рейса."""
    from .accounting import trips_km

    data = report.trip_data or {}
    trip = report.trip
    start = date.fromisoformat(data["departed_on"]) if data.get("departed_on") else None
    end = date.fromisoformat(data["arrived_on"]) if data.get("arrived_on") else None
    if start is None and (moment := trips_km([trip])[trip.pk]["started_at"]):
        start = timezone.localtime(moment).date()
    if end is None and trip.completed_at:
        end = timezone.localtime(trip.completed_at).date()
    return start, end


def route_days(route: list[dict], start: date | None, end: date | None) -> dict[str, int]:
    """Дни по странам из смен страны: день пересечения границы - уже в новой стране."""
    steps = [(date.fromisoformat(x["on"]), x["country"]) for x in route or []]
    if not steps or end is None:
        return {}
    steps[0] = (start or steps[0][0], steps[0][1])
    out: dict[str, int] = {}
    for i, (day, code) in enumerate(steps):
        until = steps[i + 1][0] if i + 1 < len(steps) else end + timedelta(days=1)
        if (count := (until - day).days) > 0:
            out[code] = out.get(code, 0) + count
    return out


def is_per_diem(line: ReportLine) -> bool:
    return any(w in line.note.lower() for w in PER_DIEM_WORDS)


def sheet_days(report: TripReport) -> dict[str, int]:
    """Дни из клеток «кол-во» у командировочных на листе."""
    from .sheet import active_documents

    out: dict[str, int] = {}
    for doc in active_documents(report):
        for item in ((doc.sheet or {}).get("raw") or {}).get("main_expenses") or []:
            if not isinstance(item, dict):
                continue
            name, code = str(item.get("category") or "").lower(), str(item.get("country") or "")
            try:
                count = int(Decimal(str(item.get("count"))))
            except (InvalidOperation, ValueError, OverflowError):
                continue
            if code and 0 < count <= 366 and any(w in name for w in PER_DIEM_WORDS):
                out[code.upper()[:2]] = count
    return out


def days_of(report: TripReport) -> dict[str, int]:
    data = report.trip_data or {}
    if data.get("days"):
        return data["days"]
    return route_days(data.get("route") or [], *period(report)) or sheet_days(report)


def norms(report: TripReport) -> list[dict]:
    """Суточные по норме: {code, name, days, rate, currency, amount} для стран рейса."""
    days, out = days_of(report), []
    for row in countries():
        try:
            rate = Decimal(str(row.get("amount") or 0))
        except InvalidOperation:
            continue
        count = days.get(row.get("code"), 0)
        if rate > 0 and count:
            out.append({
                "code": row["code"], "name": row["name"], "days": count, "rate": rate,
                "currency": row["currency"], "amount": rate * count,
            })  # fmt: skip
    return out


def sync_per_diem(report: TripReport) -> None:
    """Пересчитывает строки суточных. Если командировочные уже записаны (лист, водитель) в той же
    валюте, свою строку не добавляем: их сверяет checks.per_diem."""
    report.lines.filter(source=ReportLine.PERDIEM, expense__isnull=True).delete()
    written = {
        x.currency.code for x in report.lines.select_related("currency")
        if x.source != ReportLine.PERDIEM and is_per_diem(x)
    } | set(
        report.lines.filter(source=ReportLine.PERDIEM).values_list("currency__code", flat=True)
    )  # fmt: skip
    category = HandbookValue.objects.filter(
        handbook__code="expense_category", code="DRIVER", is_active=True
    ).first()
    currencies = {
        v.code: v for v in HandbookValue.objects.filter(handbook__code="currency", is_active=True)
    }
    if category is None:
        return
    end = period(report)[1] or timezone.localdate()
    for i, n in enumerate(norms(report)):
        currency = currencies.get(n["currency"])
        if currency is None or n["currency"] in written:
            continue
        ReportLine.objects.create(
            report=report, category=category, amount=n["amount"], currency=currency,
            spent_on=end, note=f"Командировочные: {n['name']}, {n['days']} дн. по {n['rate'].normalize():f}",
            country=n["code"], source=ReportLine.PERDIEM, position=9000 + i,
        )  # fmt: skip
