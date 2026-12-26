from datetime import date
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.handbooks.models import HandbookValue
from apps.ocr.expenses_transfer import category_for

from . import moves as money_moves
from . import trip_data
from .models import ReportField, ReportLine, ReportMove, TripReport

MAX_FIELDS = 40
MAX_LINES = 200
MAX_TEXT = 1000

DEFAULT_FIELDS = [
    ("cargo_intact", "Груз сдан без повреждений", ReportField.YESNO, True),
    ("downtime_hours", "Простой, часов", ReportField.NUMBER, False),
    ("remarks", "Замечания по рейсу", ReportField.TEXT, False),
]


# --- форма-конструктор ------------------------------------------------------------


def ensure_fields() -> list[ReportField]:
    """Форма компании; при первом обращении создаётся набор по умолчанию."""
    from .models import ReportingSettings

    rows = list(ReportField.objects.all())
    cfg = ReportingSettings.objects.first()
    if cfg is None:
        cfg = ReportingSettings.objects.create()
    if rows and not cfg.form_seeded:
        ReportingSettings.objects.filter(pk=cfg.pk).update(form_seeded=True)
    if not rows and not cfg.form_seeded:
        ReportingSettings.objects.filter(pk=cfg.pk).update(form_seeded=True)
        for i, (code, label, kind, required) in enumerate(DEFAULT_FIELDS):
            rows.append(
                ReportField.objects.create(
                    code=code,
                    label=label,
                    kind=kind,
                    required=required,
                    position=i,
                    is_system=True,
                )  # fmt: skip
            )
    return rows


def active_fields() -> list[ReportField]:
    return [f for f in ensure_fields() if f.is_active]


def field_json(f: ReportField) -> dict:
    return {**f.as_schema(), "id": f.pk, "is_active": f.is_active, "is_system": f.is_system,
            "position": f.position}  # fmt: skip


@transaction.atomic
def save_fields(items) -> list[ReportField]:
    """Полная замена формы списком полей [{code, label, kind, required, options, is_active}].
    Пропавшие из списка поля удаляются, в том числе поля набора по умолчанию (старые отчёты хранят
    снимок формы, их это не затрагивает); пустую форму заново не наполняют."""
    if not isinstance(items, list) or len(items) > MAX_FIELDS:
        raise ValidationError({"fields": f"Не больше {MAX_FIELDS} полей"})
    existing = {f.code: f for f in ensure_fields()}
    kept: set[str] = set()
    for pos, item in enumerate(items):
        code = str(item.get("code") or "").strip().lower()
        label = str(item.get("label") or "").strip()
        kind = item.get("kind") or ReportField.TEXT
        if not label:
            raise ValidationError({"fields": f"Поле {pos + 1}: укажите название"})
        if kind not in {k for k, _ in ReportField.KINDS}:
            raise ValidationError({"fields": f"Поле «{label}»: неизвестный тип"})
        if not code:
            code = f"f{pos + 1}_{int(timezone.now().timestamp())}"[:40]
        if not code.replace("_", "").replace("-", "").isalnum():
            raise ValidationError({"fields": f"Поле «{label}»: код только из букв и цифр"})
        if code in kept:
            raise ValidationError({"fields": f"Код «{code}» повторяется"})
        options = [str(o).strip() for o in (item.get("options") or []) if str(o).strip()][:20]
        if kind == ReportField.CHOICE and len(options) < 2:
            raise ValidationError({"fields": f"Поле «{label}»: укажите хотя бы два варианта"})
        data = {
            "label": label[:120], "kind": kind, "required": bool(item.get("required")),
            "options": options if kind == ReportField.CHOICE else [], "position": pos,
            "is_active": bool(item.get("is_active", True)),
        }  # fmt: skip
        row = existing.get(code)
        if row is None:
            ReportField.objects.create(code=code, **data)
        else:
            for k, v in data.items():
                setattr(row, k, v)
            row.save()
        kept.add(code)
    for code, row in existing.items():
        if code in kept:
            continue
        row.delete()
    return ensure_fields()


# --- значения и строки ---


def _clean_value(field: ReportField | dict, value):
    f = field if isinstance(field, dict) else field.as_schema()
    if value is None or value == "":
        return None
    kind = f["kind"]
    try:
        if kind == ReportField.NUMBER:
            return str(Decimal(str(value).replace(",", ".")))
        if kind == ReportField.YESNO:
            if isinstance(value, str):
                return value.lower() in ("1", "true", "yes", "да")
            return bool(value)
        if kind == ReportField.DATE:
            return date.fromisoformat(str(value)).isoformat()
        if kind == ReportField.CHOICE:
            if str(value) not in f["options"]:
                raise ValueError
            return str(value)
    except (ValueError, InvalidOperation):
        raise ValidationError({"values": f"Поле «{f['label']}»: неверное значение"}) from None
    return str(value).strip()[:MAX_TEXT]


def clean_values(values) -> dict:
    if not isinstance(values, dict):
        raise ValidationError({"values": "Ожидается объект"})
    out = {}
    for f in active_fields():
        if f.code in values:
            cleaned = _clean_value(f, values[f.code])
            if cleaned is not None:
                out[f.code] = cleaned
    return out


def _handbook(handbook: str, code) -> HandbookValue | None:
    return HandbookValue.objects.filter(
        handbook__code=handbook, code=str(code or ""), is_active=True
    ).first()


def clean_lines(lines) -> list[dict]:
    if not isinstance(lines, list) or len(lines) > MAX_LINES:
        raise ValidationError({"lines": f"Не больше {MAX_LINES} строк"})
    out = []
    for i, item in enumerate(lines, 1):
        if not isinstance(item, dict):
            raise ValidationError({"lines": f"Строка {i}: неверная запись"})
        err = lambda msg, i=i: ValidationError({"lines": f"Строка {i}: {msg}"})  # noqa: E731
        kind = item.get("kind") or ReportLine.EXPENSE
        if kind not in (ReportLine.EXPENSE, ReportLine.FUEL):
            raise err("неизвестный вид")
        fuel_card = kind == ReportLine.FUEL and item.get("fuel_card") is True
        try:
            amount = Decimal(0) if fuel_card else Decimal(str(item.get("amount")).replace(",", "."))
        except InvalidOperation:
            raise err("укажите сумму") from None
        if not amount.is_finite() or amount < 0 or amount > Decimal("999999999"):
            raise err("неверная сумма")
        currency = _handbook("currency", item.get("currency") or ("KZT" if fuel_card else ""))
        if currency is None:
            raise err("выберите валюту")
        note = str(item.get("note") or "").strip()[:255]
        code = "FUEL" if kind == "fuel" else item.get("category")
        if not code and note:  # водитель пишет словами, статью подбираем сами
            code = category_for(note)
        category = _handbook("expense_category", code)
        if category is None:
            raise err("выберите категорию")
        liters = None
        raw_id = item.get("id")
        if kind == ReportLine.FUEL and raw_id and item.get("liters") in (None, ""):
            pass  # строка листа: литры могли не прочитаться, офис увидит это в сверке
        elif kind == ReportLine.FUEL:
            try:
                liters = Decimal(str(item.get("liters")).replace(",", "."))
            except InvalidOperation:
                raise err("укажите литры") from None
            if not liters.is_finite() or liters <= 0 or liters > Decimal(99999):
                raise err("литры должны быть больше нуля")
        try:
            spent_on = date.fromisoformat(str(item.get("spent_on") or ""))
        except ValueError:
            raise err("формат даты ГГГГ-ММ-ДД") from None
        out.append(
            {
                "id": int(raw_id) if str(raw_id or "").isdigit() else None,
                "kind": kind,
                "category": category,
                "amount": amount,
                "currency": currency,
                "liters": liters,
                "spent_on": spent_on,
                "note": note,
                "country": trip_data._country(item.get("country")),
                "city": str(item.get("city") or "").strip()[:80],
                "fuel_card": fuel_card,
                "reefer": kind == ReportLine.FUEL and item.get("reefer") is True,
                "driver_confirmed": item.get("confirmed") in (True, "true", 1, "1"),
            }  # fmt: skip
        )
    return out


def line_json(line: ReportLine) -> dict:
    return {
        "id": line.pk, "kind": line.kind, "category": line.category.code if line.category else "",
        "category_name": line.category.name if line.category else "",
        "amount": str(line.amount), "currency": line.currency.code,
        "liters": str(line.liters) if line.liters is not None else None,
        "spent_on": line.spent_on.isoformat(), "note": line.note,
        "transferred": line.expense_id is not None, "source": line.source,
        "read_value": line.read_value or {}, "flags": line.flags or [],
        "driver_edited": line.driver_edited, "driver_confirmed": line.driver_confirmed,
        "country": line.country, "city": line.city, "fuel_card": line.fuel_card,
        "reefer": line.reefer,
    }  # fmt: skip


def _differs_from_read(line: ReportLine) -> bool:
    """Правка водителя: значение строки листа отличается от прочитанного Gemini."""
    read = line.read_value or {}

    def num(v):
        try:
            return Decimal(str(v)) if v not in (None, "") else None
        except InvalidOperation:
            return None

    return (
        num(read.get("amount")) != line.amount
        or num(read.get("liters")) != line.liters
        or (read.get("spent_on") or None) != line.spent_on.isoformat()
        or (read.get("currency") or None) != line.currency.code
    )


# --- жизненный цикл отчёта ---

EDITABLE = (TripReport.DRAFT, TripReport.REJECTED)


def get_or_create_report(trip, driver) -> TripReport:
    report, _ = TripReport.objects.get_or_create(trip=trip, defaults={"driver": driver})
    return report


@transaction.atomic
def save_draft(
    report: TripReport, *, values=None, lines=None, known_docs=None, moves=None, data=None
) -> TripReport:
    """known_docs - документы отчёта, которые клиент видел, собирая строки. Строки листа, которого
    клиент не видел (фото загрузилось позже, черновик из офлайн-очереди), не удаляются."""
    if report.status not in EDITABLE:
        raise ValidationError({"detail": "Отчёт уже отправлен на проверку"})
    if values is not None:
        report.values = clean_values(values)
        report.save(update_fields=["values", "updated_at"])
    if data is not None:
        report.trip_data = trip_data.clean(data)
        report.save(update_fields=["trip_data", "updated_at"])
    known = None
    if isinstance(known_docs, list):
        known = {int(x) for x in known_docs if str(x).isdigit()}
    if moves is not None:
        money_moves.save(report, moves, known)
        report.save(update_fields=["updated_at"])
    if lines is not None:
        cleaned = clean_lines(lines)
        existing = {
            line.pk: line
            for line in report.lines.select_related("currency").exclude(source=ReportLine.PERDIEM)
        }
        if any(line.expense_id for line in existing.values()):
            raise ValidationError({"lines": "Часть строк уже перенесена в учёт, правка закрыта"})
        kept: set[int] = set()
        for i, item in enumerate(cleaned):  # по одной: company ставит TenantModel.save
            line_id = item.pop("id")
            line = existing.get(line_id) if line_id else None
            if line is None or line_id in kept:
                item["driver_confirmed"] = False  # «Верно» - только у строк листа
                ReportLine.objects.create(report=report, position=i, **item)
                continue
            for key, value in item.items():
                setattr(line, key, value)
            line.position = i
            line.driver_edited = line.source == ReportLine.SHEET and _differs_from_read(line)
            line.driver_confirmed = line.source == ReportLine.SHEET and line.driver_confirmed
            line.save()
            kept.add(line.pk)
        drop = [
            pk for pk, line in existing.items()
            if pk not in kept and (
                known is None or line.source != ReportLine.SHEET or line.source_doc_id in known
            )
        ]  # fmt: skip
        report.lines.filter(pk__in=drop).delete()
        report.save(update_fields=["updated_at"])
    return report


def _trip_done(report: TripReport) -> None:
    """Отчёт закрывает рейс: пока машина едет, расходы и пробег ещё меняются."""
    if not report.trip.status.is_final:
        raise ValidationError({"detail": "Рейс ещё не завершён. Сначала завершите рейс"})


@transaction.atomic
def submit(report: TripReport) -> TripReport:
    if report.status not in EDITABLE:
        raise ValidationError({"detail": "Отчёт уже отправлен на проверку"})
    _trip_done(report)
    fields = active_fields()
    missing = [f.label for f in fields if f.required and f.code not in (report.values or {})]
    if missing:
        raise ValidationError({"values": "Заполните: " + ", ".join(missing)})
    from . import cash, checks

    cash.clear(report)
    trip_data.sync_per_diem(report)
    cash.auto_match(report)
    report.schema = [f.as_schema() for f in fields]
    report.checks = checks.run(report)
    report.status = TripReport.SUBMITTED
    report.submitted_at = timezone.now()
    report.review_note = ""
    report.resolved = []
    report.save()
    return report


def issued_changed(trip, user) -> None:
    """Деньги «на рейс» выдали или убрали, когда отчёт уже на проверке: найденное системой по
    прежним суммам (обмен, доплата своими) считается заново, решения офиса остаются."""
    from . import cash, checks, history

    report = TripReport.objects.select_for_update().filter(trip=trip).first()
    if report is None or report.status != TripReport.SUBMITTED:
        return
    before = history.state(report)
    report.cash_entries.filter(auto=True).delete()
    cash.auto_match(report)
    report.checks = checks.run(report)
    report.save(update_fields=["checks", "updated_at"])
    history.log(report, before, user)


def _lock(report: TripReport) -> None:
    TripReport.objects.select_for_update().get(pk=report.pk)
    report.refresh_from_db()


MONEY_QUESTIONS = ("cash_remaining", "cash_empty", "cash_unreceived")


def _money_decided(report: TripReport) -> None:
    """Принять можно, только когда по каждой валюте решено, куда ушли деньги. Экран следит за этим
    сам, но окно могло устареть: пришёл остаток прошлого рейса или решение отменил другой."""
    left = [c["title"] for c in checks_for_office(report) if c["code"] in MONEY_QUESTIONS and not c["resolved"]]
    if left:
        raise ValidationError({"detail": "Сначала решите: " + "; ".join(left)})


@transaction.atomic
def review(report: TripReport, *, accept: bool, user, note: str = "", leave=None) -> TripReport:
    from . import cash, history

    _lock(report)  # вторая одновременная приёмка ждёт первую и видит, что отчёт уже принят
    if report.status != TripReport.SUBMITTED:
        raise ValidationError({"detail": "Проверять можно только отчёт на проверке"})
    note = (note or "").strip()[:500]
    if not accept and not note:
        raise ValidationError({"note": "Укажите, что исправить"})
    if not accept and report.lines.filter(expense__status="active").exists():
        raise ValidationError({"note": "Расходы отчёта уже в учёте, вернуть его водителю нельзя"})
    if accept:
        _trip_done(report)
        _money_decided(report)
    before = history.state(report)
    report.status = TripReport.ACCEPTED if accept else TripReport.REJECTED
    if accept:
        cash.settle(report, leave, user)
        report.checks = checks_for_office(report)  # принятый отчёт хранит разобранные замечания
    else:
        cash.clear(report)
        report.lines.filter(source=ReportLine.PERDIEM, expense__isnull=True).delete()
        report.returns_count += 1
    report.reviewed_by, report.reviewed_at, report.review_note = user, timezone.now(), note
    report.save()
    history.log(report, before, user, note)
    if accept:
        money_moves.claim_carry(report.driver_id or report.trip.driver_id)
    return report


def transfer_to_expenses(report: TripReport, *, company, user, perms) -> list[int]:
    """Создаёт расходы по ещё не перенесённым строкам ПРИНЯТОГО отчёта (на рейс отчёта)."""
    from apps.finance import expenses as expense_service

    if report.status != TripReport.ACCEPTED:
        raise ValidationError({"detail": "Переносить можно только принятый отчёт"})
    created = []
    with transaction.atomic():
        for line in report.lines.select_related("category", "currency").select_for_update(
            of=("self",)
        ):
            if line.expense_id or not line.amount:
                continue  # топливная карта: водитель денег не платил, счёт придёт от АЗС
            title = line.note or line.category.name
            if line.kind == ReportLine.FUEL:
                liters = f", {line.liters:g} л" if line.liters else ""
                title = f"Топливо{liters}" + (f": {line.note}" if line.note else "")
            expense = expense_service.create_expense(
                company, title=title[:255], category=line.category, amount=line.amount,
                currency=line.currency, expense_date=line.spent_on, user=user, perms=perms,
                trip=report.trip,
            )  # fmt: skip
            line.expense = expense
            line.save(update_fields=["expense"])
            created.append(expense.pk)
    return created


def auto_accept(report: TripReport, *, company) -> bool:
    """Автоприёмка (настройка компании, по умолчанию выключена): отчёт без единого замечания
    сверки принимается и переносится в учёт сам. Не вышло (закрыт период, нет модуля финансов) -
    отчёт остаётся на проверке у офиса."""
    from apps.finance.errors import FinanceError
    from apps.forwarding.trips.resources import effective_modules

    from .accounting import get_settings

    if not get_settings().auto_accept or report.checks or report.status != TripReport.SUBMITTED:
        return False
    if "finance" not in effective_modules(company.pk):
        return False
    try:
        with transaction.atomic():
            review(report, accept=True, user=None, note="Принят автоматически: замечаний нет")
            transfer_to_expenses(report, company=company, user=None, perms=())
    except (ValidationError, FinanceError):
        report.refresh_from_db()
        return False
    return True


def checks_for_office(report: TripReport) -> list[dict]:
    """Сверка по текущим данным; замечания, принятые офисом «как есть», помечены resolved."""
    from . import checks

    done = set(report.resolved or [])
    return [{**c, "resolved": c.get("resolved", False) or c.get("key") in done} for c in checks.run(report)]


def _number(value):
    try:
        d = Decimal(str(value).replace("\u00a0", "").replace(" ", "").replace(",", "."))
    except InvalidOperation:
        raise ValidationError({"value": "Введите число"}) from None
    if not d.is_finite() or d < 0 or d > Decimal("999999999"):
        raise ValidationError({"value": "Введите число от 0 до 999 999 999"})
    return int(d) if d == d.to_integral_value() else float(d)


@transaction.atomic
def apply_fix(report: TripReport, data, user=None) -> None:
    """Правка офисом: set {target: header|line|cash, ...value}, cash (чем объяснена разница
    наличных), undo_cash, delete_line, resolve (ключ замечания)."""
    from . import cash, history

    _lock(report)  # два одновременных решения по одной разнице не должны объяснить её дважды
    if report.status != TripReport.SUBMITTED:
        raise ValidationError({"detail": "Править можно только отчёт на проверке"})
    before = history.state(report)
    fix = data.get("set")
    if fix and not isinstance(fix, dict):
        raise ValidationError({"set": "Неверный запрос"})
    if fix:
        if fix.get("target") == "header":
            key = fix.get("key")
            if key not in ("start_odometer_km", "end_odometer_km", "remaining_fuel_tractor_l",
                           "remaining_fuel_reefer_l", "reefer_engine_hours"):
                raise ValidationError({"set": "Это поле шапки править нельзя"})
            header = dict(report.sheet_header or {})
            header[key] = _number(fix.get("value"))
            report.sheet_header = header
        elif fix.get("target") == "line":
            line = report.lines.filter(pk=fix.get("line")).first()
            if line is None or line.expense_id:
                raise ValidationError({"set": "Строка не найдена или уже в учёте"})
            field = fix.get("field")
            if field == "amount":
                line.amount = Decimal(str(_number(fix.get("value"))))
            elif field == "liters":
                line.liters = Decimal(str(_number(fix.get("value"))))
                if line.liters > 99999:
                    raise ValidationError({"value": "Слишком много литров"})
            elif field == "currency":
                line.currency = _handbook("currency", fix.get("value"))
                if line.currency is None:
                    raise ValidationError({"value": "Выберите валюту"})
            else:
                raise ValidationError({"set": "Это поле строки править нельзя"})
            line.save()
        elif fix.get("target") == "days":  # дни в странах: по ним считаются суточные
            days = {**trip_data.days_of(report), str(fix.get("key") or ""): fix.get("value")}
            clean = trip_data.clean({**(report.trip_data or {}), "days": days}, zero_days=True)
            report.trip_data = {**(report.trip_data or {}), "days": clean["days"]}
            trip_data.sync_per_diem(report)
        elif fix.get("target") == "move":
            move = report.moves.filter(pk=fix.get("move"), unsure=True).first()
            currency = _handbook("currency", fix.get("value"))
            if move is None or currency is None:
                raise ValidationError({"set": "Запись не найдена"})
            move.currency, move.unsure = currency, False
            move.save(update_fields=["currency", "unsure"])
        elif fix.get("target") == "cash":
            if fix.get("key") not in cash.KEYS:
                raise ValidationError({"set": "Это поле шапки править нельзя"})
            cash.set_header(report, fix["key"], fix.get("currency"), fix.get("value"))
        else:
            raise ValidationError({"set": "Неизвестная цель правки"})
    if data.get("undo_cash"):
        cash.remove_entry(report, data["undo_cash"])
    if data.get("cash"):
        cash.add_entry(report, data["cash"], user)
    if data.get("delete_line"):
        line = report.lines.filter(pk=data["delete_line"]).first()
        if line is not None and not line.expense_id:
            line.delete()
    if data.get("delete_move"):  # перевод, записанный дважды; остаток прошлого рейса так не убрать
        report.moves.filter(pk=data["delete_move"], kind=ReportMove.TRANSFER).delete()
    key = data.get("resolve")
    if str(key or "").startswith("cash_in:"):
        # «наличных не было» возможно, только когда и остаток нулевой
        row = cash.balances(report).get(str(key).removeprefix("cash_in:"))
        if row is None or row.remaining:
            raise ValidationError({"resolve": "Остаток не ноль: укажите, сколько получено"})
    if key and not str(key).startswith("cash:"):  # разница денег закрывается только решением
        report.resolved = sorted({*(report.resolved or []), str(key)})
    report.save()
    history.log(report, before, user)
