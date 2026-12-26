"""Деньги рейса, кроме расходов: наличные, переводы на карту, обмен, остаток прошлого рейса."""

from datetime import date
from decimal import Decimal, InvalidOperation

from django.db.models import F, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.handbooks.models import HandbookValue

from .models import DriverAdvance, ReportCashEntry, ReportMove, TripReport

M = ReportMove
MAX_MOVES = 60
DRIVER_KINDS = (M.CASH, M.TRANSFER, M.EXCHANGE)


def move_json(m: ReportMove) -> dict:
    return {
        "id": m.pk, "kind": m.kind, "amount": str(m.amount), "currency": m.currency.code,
        "to_amount": str(m.to_amount) if m.to_amount is not None else None,
        "to_currency": m.to_currency.code if m.to_currency_id else None,
        "on": m.on.isoformat(), "note": m.note, "source": m.source, "unsure": m.unsure,
    }  # fmt: skip


ISSUED = "issued"  # выдано офисом «на рейс»: показывается среди записей, хранится авансом


def issued_of(report: TripReport) -> list[DriverAdvance]:
    """Деньги, которые офис выдал водителю на этот рейс."""
    return list(
        DriverAdvance.objects.filter(
            trip_id=report.trip_id, purpose=DriverAdvance.TRIP,
            driver_id=report.driver_id or report.trip.driver_id,
        ).select_related("currency")
    )  # fmt: skip


def issued_json(a: DriverAdvance) -> dict:
    return {
        "id": -a.pk, "kind": ISSUED, "amount": str(a.amount), "currency": a.currency.code,
        "to_amount": None, "to_currency": None, "on": a.given_on.isoformat(), "note": a.note,
        "source": M.SYSTEM, "unsure": False,
    }  # fmt: skip


def moves_of(report: TripReport) -> list[ReportMove]:
    return list(report.moves.select_related("currency", "to_currency"))


def clean(items) -> list[dict]:
    if not isinstance(items, list) or len(items) > MAX_MOVES:
        raise ValidationError({"moves": f"Не больше {MAX_MOVES} записей"})
    currencies = {
        v.code: v for v in HandbookValue.objects.filter(handbook__code="currency", is_active=True)
    }
    out = []

    def money(value):
        try:
            amount = Decimal(str(value).replace("\u00a0", "").replace(" ", "").replace(",", "."))
        except InvalidOperation:
            raise ValidationError({"moves": "Введите сумму"}) from None
        if not amount.is_finite() or amount <= 0 or amount > Decimal("999999999"):
            raise ValidationError({"moves": "Сумма должна быть больше нуля"})
        return amount.quantize(Decimal("0.01"))

    for item in items:
        if not isinstance(item, dict):
            raise ValidationError({"moves": "Неверная запись"})
        kind = item.get("kind")
        if kind in (M.CARRY, ISSUED):
            continue  # остаток прошлого рейса и деньги «на рейс» ведёт система
        if kind not in DRIVER_KINDS:
            raise ValidationError({"moves": "Неизвестный вид записи"})
        currency = currencies.get(item.get("currency"))
        if currency is None:
            raise ValidationError({"moves": "Выберите валюту"})
        try:
            on = date.fromisoformat(str(item.get("on") or ""))
        except ValueError:
            raise ValidationError({"moves": "Формат даты ГГГГ-ММ-ДД"}) from None
        to_currency = to_amount = None
        if kind == M.EXCHANGE:
            to_currency, to_amount = currencies.get(item.get("to_currency")), money(item.get("to_amount"))
            if to_currency is None or to_currency.pk == currency.pk:
                raise ValidationError({"moves": "Обмен: выберите две разные валюты"})
        raw_id = item.get("id")
        out.append({
            "id": int(raw_id) if str(raw_id or "").isdigit() else None, "kind": kind,
            "amount": money(item.get("amount")), "currency": currency, "to_amount": to_amount,
            "to_currency": to_currency, "on": on, "note": str(item.get("note") or "")[:255],
            "unsure": item.get("unsure") is True,
        })  # fmt: skip
    return out


def save(report: TripReport, items, known_docs=None) -> None:
    """Полная замена записей водителя. Записи листа, которого клиент не видел, и остаток прошлого
    рейса не удаляются."""
    existing = {m.pk: m for m in report.moves.exclude(kind=M.CARRY)}
    kept: set[int] = set()
    for item in clean(items):
        pk = item.pop("id")
        move = existing.get(pk) if pk not in kept else None
        if move is None:
            M.objects.create(report=report, **{**item, "unsure": False})
            continue
        for key, value in item.items():
            setattr(move, key, value)
        move.unsure = move.unsure and move.source == M.SHEET
        move.save()
        kept.add(move.pk)
    drop = [
        pk for pk, m in existing.items()
        if pk not in kept
        and (known_docs is None or m.source != M.SHEET or m.source_doc_id in known_docs)
    ]  # fmt: skip
    report.moves.filter(pk__in=drop).delete()


def import_sheet(report: TripReport, doc) -> None:
    """Переводы с листа - приход рейса. Такой же перевод, уже записанный водителем с телефона,
    второй раз не добавляется."""
    from apps.ocr import currency as money
    from apps.ocr import expenses_transfer

    from .cash import number

    report.moves.filter(source_doc=doc).delete()
    raw = (doc.sheet or {}).get("raw")
    rows = raw.get("transfers") if isinstance(raw, dict) else None
    if not isinstance(rows, list):
        return
    currencies = {
        v.code: v for v in HandbookValue.objects.filter(handbook__code="currency", is_active=True)
    }
    mine = [(m.currency.code, m.amount) for m in moves_of(report) if m.source == M.MANUAL]
    for i, item in enumerate(rows):
        amount = number(item.get("amount")) if isinstance(item, dict) else None
        if not amount or amount < 0 or amount > Decimal("999999999"):
            continue
        name = str(item.get("description") or "")
        code, by = money.detect(item.get("currency"), item.get("country"), [name])
        if by == money.UNKNOWN and (bank := money.of_bank(name)):
            code, by = bank, "bank"  # перевод на Kaspi - тенге, на Сбер - рубли
        unsure = by == money.UNKNOWN or code not in currencies
        currency = currencies.get(code) or currencies.get(money.DEFAULT)
        if currency is None:
            continue
        if (currency.code, amount) in mine:
            mine.remove((currency.code, amount))
            continue
        M.objects.create(
            report=report, kind=M.TRANSFER, amount=amount, currency=currency, note=name[:255],
            on=expenses_transfer.parse_date(item.get("date"), expenses_transfer.day_of(doc)),
            source=M.SHEET, source_doc=doc, source_path=f"transfers[{i}]", unsure=unsure,
        )  # fmt: skip


# --- остаток прошлого рейса ---


def _next_report(entry: ReportCashEntry) -> TripReport | None:
    """Отчёт, в который уходит остаток: следующий рейс водителя - завершённый, но ещё не принятый,
    или тот, в котором он сейчас. Рейс, из которого не выехали, ждёт выезда."""
    from apps.drivers.mobile import ACTIVE_CODES
    from apps.forwarding.models import Trip

    source = entry.report.trip
    since = source.completed_at or source.created_at
    trips = (
        Trip.objects.filter(driver_id=entry.report.driver_id or source.driver_id)
        .exclude(pk=source.pk)
        .exclude(reports__status=TripReport.ACCEPTED)
        .filter(
            Q(status__code="COMPLETED", completed_at__gt=since) | Q(status__code__in=ACTIVE_CODES)
        )
        .order_by(F("completed_at").asc(nulls_last=True), "created_at", "pk")
    )
    trip = trips.first()
    if trip is None:
        return None
    report, _ = TripReport.objects.get_or_create(trip=trip, defaults={"driver": trip.driver})
    return report


def _claim_issued(driver_id) -> None:
    """Деньги «на рейс», выданные без рейса, достаются рейсу, в котором водитель сейчас."""
    from apps.drivers.mobile import ACTIVE_CODES
    from apps.forwarding.models import Trip

    waiting = DriverAdvance.objects.filter(
        driver_id=driver_id, purpose=DriverAdvance.TRIP, trip__isnull=True
    )
    if waiting.exists():
        trip = (
            Trip.objects.filter(driver_id=driver_id, status__code__in=ACTIVE_CODES)
            .exclude(reports__status=TripReport.ACCEPTED)
            .order_by("-created_at", "-pk")
            .first()
        )
        if trip is not None:
            waiting.update(trip=trip)


def claim_carry(driver_id) -> None:
    """Остатки принятых рейсов, помеченные «на следующий рейс», становятся приходом следующего."""
    if not driver_id:
        return
    _claim_issued(driver_id)
    waiting = (
        ReportCashEntry.objects.filter(
            Q(report__driver_id=driver_id) | Q(report__driver__isnull=True, report__trip__driver_id=driver_id),
            kind=ReportCashEntry.CARRY, move__isnull=True, report__status=TripReport.ACCEPTED,
        )
        .select_related("report__trip", "currency")
        .order_by("report__trip__completed_at", "pk")
    )  # fmt: skip
    for entry in waiting:
        report = _next_report(entry)
        if report is None:
            continue
        M.objects.get_or_create(
            entry=entry,
            defaults={
                "report": report, "kind": M.CARRY, "amount": entry.amount,
                "currency": entry.currency, "on": timezone.localdate(), "source": M.SYSTEM,
                "note": entry.report.trip.number,
            },
        )  # fmt: skip
