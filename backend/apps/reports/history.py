"""Журнал денег отчёта: каждая правка офиса записывается «было - стало»."""

from apps.core.audit import services as audit

from .models import TripReport


def _sum(amount, currency) -> str:
    return f"{amount:.2f} {currency.code}"


def state(report: TripReport) -> dict:
    """Все суммы отчёта одним набором {что: значение}; разница двух наборов - запись журнала."""
    out: dict[str, object] = {"Статус": report.get_status_display()}
    for x in report.lines.select_related("currency", "category"):
        name = x.note or (x.category.name if x.category_id else "Расход")
        liters = f", {x.liters:g} л" if x.liters is not None else ""
        out[f"Строка {x.pk}: {name}"] = f"{_sum(x.amount, x.currency)}{liters}"
    for m in report.moves.select_related("currency", "to_currency"):
        swap = f" → {_sum(m.to_amount, m.to_currency)}" if m.to_currency_id else ""
        out[f"{m.get_kind_display()} {m.pk}"] = _sum(m.amount, m.currency) + swap
    for e in report.cash_entries.select_related("currency", "to_currency"):
        swap = f" → {_sum(e.to_amount, e.to_currency)}" if e.to_currency_id else ""
        out[f"{e.get_kind_display()} {e.pk}"] = _sum(e.amount, e.currency) + swap
    for key, label in (("received", "Получено"), ("remaining", "Остаток"), ("days", "Дни")):
        for code, value in ((report.trip_data or {}).get(key) or {}).items():
            out[f"{label} {code}"] = str(value)
    for key, value in (report.sheet_header or {}).items():
        out[f"Лист: {key}"] = value
    out["Принято как есть"] = ", ".join(report.resolved or [])
    return out


def log(report: TripReport, before: dict, user, note: str = "") -> None:
    changes = audit.diff(before, state(report))
    if note:
        changes["Комментарий"] = note
    if changes:
        audit.log("update", report, user, changes)
