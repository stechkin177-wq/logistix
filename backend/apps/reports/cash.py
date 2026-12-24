"""Остаток наличных по отчёту: расчёт по каждой валюте, поиск причины разницы и решения офиса.

Баланс валюты = получено + обмен (приход) + свои деньги водителя - обмен (расход) - сдано в кассу
- недостача - расходы отчёта - остаток на листе. Ноль - сошлось. Больше нуля - денег не хватает
(куда ушли?), меньше нуля - потрачено или осталось больше, чем было (откуда?).
Решение офиса - запись ReportCashEntry; «расход без чека» - ещё и обычная строка отчёта.
Авансы здесь не участвуют: они вычитаются при расчёте зарплаты."""

from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation

from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.handbooks.models import HandbookValue

from .models import ReportCashEntry, ReportLine, TripReport

TOLERANCE = Decimal("1")
AUTO_RATE = Decimal("0.03")  # обе разницы сошлись по курсу с точностью 3 % - закрываем сами
HINT_RATE = Decimal("0.15")  # до 15 % (курс обменника) - только предлагаем
CENT = Decimal("0.01")
KEYS = ("cash_received", "cash_remaining")
E = ReportCashEntry


def number(value) -> Decimal | None:
    """Число листа или формы; не число, бесконечность и пустое - None."""
    if value in (None, "") or isinstance(value, bool):
        return None
    try:
        out = Decimal(str(value).replace("\u00a0", "").replace(" ", "").replace(",", "."))
    except InvalidOperation:
        return None
    return out if out.is_finite() else None


def money(value: Decimal) -> str:
    """12500.50 -> «12 500,5»; пробел неразрывный: сумма не рвётся на две строки."""
    text = f"{value.quantize(CENT):,.2f}".rstrip("0").rstrip(".")
    return text.replace(",", "\u00a0").replace(".", ",")


@dataclass
class Balance:
    code: str
    received: Decimal | None = None
    remaining: Decimal | None = None
    spent: Decimal = Decimal(0)
    adjust: Decimal = Decimal(0)  # обмен, касса, недостача, свои деньги
    entries: list = field(default_factory=list)

    @property
    def known(self) -> bool:
        """Сверять можно, только когда на листе есть и «получено», и «остаток»."""
        return self.received is not None and self.remaining is not None

    @property
    def diff(self) -> Decimal:
        got = self.received or Decimal(0)
        return got + self.adjust - self.spent - (self.remaining or Decimal(0))


def _header_cash(report: TripReport, key: str) -> dict[str, Decimal]:
    value = (report.sheet_header or {}).get(key)
    if not isinstance(value, dict):
        return {}
    return {str(c): n for c, v in value.items() if (n := number(v)) is not None}


def balances(report: TripReport, lines=None, entries=None) -> dict[str, Balance]:
    out: dict[str, Balance] = {}

    def at(code: str) -> Balance:
        return out.setdefault(code, Balance(code))

    for code, value in _header_cash(report, "cash_received").items():
        at(code).received = value
    for code, value in _header_cash(report, "cash_remaining").items():
        at(code).remaining = value
    for line in lines if lines is not None else report.lines.select_related("currency"):
        at(line.currency.code).spent += line.amount
    for e in entries if entries is not None else entries_of(report):
        row = at(e.currency.code)
        row.entries.append(e)
        if e.kind == E.EXPENSE:
            continue  # уже учтён строкой отчёта
        row.adjust += e.amount if e.kind == E.OWN else -e.amount
        if e.kind == E.EXCHANGE:
            other = at(e.to_currency.code)
            other.adjust += e.to_amount
            other.entries.append(e)
    return out


def entries_of(report: TripReport) -> list[ReportCashEntry]:
    return list(report.cash_entries.select_related("currency", "to_currency"))


def entry_text(e: ReportCashEntry) -> str:
    left = f"{money(e.amount)}\u00a0{e.currency.code}"
    if e.kind == E.EXCHANGE:
        return f"Обмен: {left} → {money(e.to_amount)} {e.to_currency.code}"
    return f"{e.get_kind_display()}: {left}"


def entry_json(e: ReportCashEntry) -> dict:
    return {
        "id": e.pk, "kind": e.kind, "text": entry_text(e), "auto": e.auto,
        "amount": str(e.amount), "currency": e.currency.code,
    }  # fmt: skip


# --- поиск причины ---


def _rate(report: TripReport, source, target, on) -> Decimal | None:
    from apps.finance.errors import FinanceError
    from apps.finance.fx import resolve_rate

    try:
        return resolve_rate(report.company, source, target, on)[0]
    except FinanceError:
        return None


def _day(report: TripReport, lines):
    days = [x.spent_on for x in lines]
    if days:
        return max(days)
    done = report.trip.completed_at
    return timezone.localtime(done).date() if done else timezone.localdate()


def _exchange_guess(code: str, bal: dict[str, Balance], rate_of) -> dict | None:
    """Обмен, который объясняет разницу валюты: у другой валюты разница обратного знака."""
    row = bal[code]
    best = None
    for other in bal.values():
        if other.code == code or row.diff * other.diff >= 0 or abs(other.diff) <= TOLERANCE:
            continue
        rate = rate_of(code, other.code)
        if not rate:
            continue
        worth = (abs(row.diff) * rate).quantize(CENT)
        gap = abs(worth - abs(other.diff)) / worth if worth else Decimal(1)
        if other.known and gap <= HINT_RATE:
            amount = abs(other.diff)  # обе суммы известны по листу: курс считаем по факту
        elif not other.known and abs(other.diff) >= worth and row.diff > 0:
            # расходы в другой валюте без наличных на листе: часть могла быть оплачена обменом
            amount, gap = worth, Decimal(1)
        else:
            continue
        if best is None or gap < best["gap"]:
            best = {"other": other.code, "amount": amount, "rate": rate, "gap": gap,
                    "sure": other.known and gap <= AUTO_RATE}  # fmt: skip
    return best


def _misread_currency(row: Balance, lines) -> ReportLine | None:
    """Единственная строка в другой валюте ровно на недостающую сумму: перепутана валюта."""
    if row.diff <= 0:
        return None
    same = [
        x for x in lines
        if x.currency.code != row.code and abs(x.amount - row.diff) <= TOLERANCE and not x.expense_id
    ]  # fmt: skip
    return same[0] if len(same) == 1 else None


def _rates(report: TripReport, lines):
    currencies = {v.code: v for v in HandbookValue.objects.filter(handbook__code="currency")}
    day = _day(report, lines)

    def rate_of(source: str, target: str) -> Decimal | None:
        a, b = currencies.get(source), currencies.get(target)
        return _rate(report, a, b, day) if a and b else None

    return rate_of


def _suggest(row: Balance, bal, lines, rate_of) -> list[dict]:
    line = _misread_currency(row, lines)
    if line is not None:
        name = line.note or (line.category.name if line.category_id else "Расход")
        return [{
            "text": f"Строка «{name}» {money(line.amount)} записана в {line.currency.code}. "
                    f"Сумма точно равна разнице: похоже, это {row.code}.",
            "label": f"Да, это {money(line.amount)} {row.code}",
            "body": {"set": {"target": "line", "line": line.pk, "field": "currency",
                             "value": row.code}},
        }]  # fmt: skip
    guess = _exchange_guess(row.code, bal, rate_of)
    if guess is None:
        return []
    size, other = abs(row.diff), guess["other"]
    mine, theirs = f"{money(size)}\u00a0{row.code}", f"{money(guess['amount'])}\u00a0{other}"
    known = bal[other].known
    if known:
        text = (
            f"Одновременно {'лишние' if row.diff > 0 else 'не хватает'} {theirs}. "
            "Похоже, водитель менял деньги."
        )
    else:
        got = bal[other].received
        cash_note = f"получено {money(got)}" if got is not None else "«получено» на листе пусто"
        text = (
            f"В отчёте расходы {money(bal[other].spent)} {other}, а {cash_note}. "
            f"Похоже, часть оплачена из {row.code}: {mine} ≈ {theirs}."
        )
    swap = f"{mine} → {theirs}" if row.diff > 0 else f"{theirs} → {mine}"
    return [{
        "text": text, "label": f"Да, обмен {swap}",
        "body": {"cash": {"kind": E.EXCHANGE, "currency": row.code, "amount": str(size),
                          "other_currency": other, "other_amount": str(guess["amount"])}},
    }]  # fmt: skip


def _ask_remaining(row: Balance) -> dict:
    """Деньги получены, а остаток на листе пуст: без него недостача прошла бы незаметно."""
    code, left = row.code, row.diff
    message = f"Получено {money(row.received)} − расходы {money(row.spent)}"
    if row.adjust:
        message += f" {'+' if row.adjust > 0 else '−'} учтено ниже {money(abs(row.adjust))}"
    return {
        "code": "cash_empty", "level": "warning", "key": f"cash:{code}", "resolved": False,
        "title": f"Какой остаток {code}?",
        "message": f"{message} = {money(left)} {code}. На листе остаток не указан.",
        "cash": {
            "currency": code, "diff": str(left.quantize(CENT)), "received": str(row.received),
            "remaining": None, "entries": [entry_json(e) for e in row.entries], "hints": [],
        },
    }  # fmt: skip


def _transfers(report: TripReport) -> dict[str, Decimal]:
    """Переводы с листа по валютам: ими водитель тоже мог получить деньги."""
    from apps.ocr.currency import written

    from .sheet import active_documents

    out: dict[str, Decimal] = {}
    for doc in active_documents(report):
        for item in ((doc.sheet or {}).get("raw") or {}).get("transfers") or []:
            if not isinstance(item, dict):
                continue
            code, amount = written(item.get("currency")), number(item.get("amount"))
            if code and amount and amount > 0:
                out[code] = out.get(code, Decimal(0)) + amount
    return out


def _ask_received(row: Balance, transfer: Decimal | None) -> dict:
    """Остаток на листе есть, а «получено» пусто: сверять не с чем, недостача не видна."""
    code, need = row.code, -row.diff
    message = f"Расходы {money(row.spent)} + остаток {money(row.remaining)}"
    if row.adjust:
        message += f" {'−' if row.adjust > 0 else '+'} учтено ниже {money(abs(row.adjust))}"
    message += f" = {money(need)} {code}. На листе не указано, сколько водитель получил."
    if transfer:
        message += f" Есть переводы: {money(transfer)} {code}."
    return {
        "code": "cash_unreceived", "level": "warning", "key": f"cash_in:{code}", "resolved": False,
        "title": f"Сколько {code} получил водитель?", "message": message,
        "cash": {
            "currency": code, "diff": str(row.diff.quantize(CENT)), "received": None,
            "remaining": str(row.remaining), "transfer": str(transfer) if transfer else None,
            "entries": [entry_json(e) for e in row.entries], "hints": [],
        },
    }  # fmt: skip


def checks(report: TripReport, lines) -> list[dict]:
    """Замечание на каждую валюту, где остаток не сошёлся или разница уже объяснена."""
    bal = balances(report, lines)
    out: list[dict] = []
    rate_of = transfers = None
    for code, row in bal.items():
        if row.received is not None and row.remaining is None and abs(row.diff) > TOLERANCE:
            out.append(_ask_remaining(row))
            continue
        if row.received is None and row.remaining is not None and abs(row.diff) > TOLERANCE:
            transfers = _transfers(report) if transfers is None else transfers
            out.append(_ask_received(row, transfers.get(code)))
            continue
        if not row.known:
            continue
        open_ = abs(row.diff) > TOLERANCE
        if not open_ and not row.entries:
            continue
        size = f"{money(abs(row.diff))}\u00a0{code}"
        formula = f"Получено {money(row.received)} − расходы {money(row.spent)}"
        if row.adjust:
            formula += f" {'+' if row.adjust > 0 else '−'} учтено ниже {money(abs(row.adjust))}"
        expected = row.received - row.spent + row.adjust
        formula += f" = {money(expected)}, на листе остаток {money(row.remaining)} {code}."
        if not open_:
            title = f"Остаток {code} сошёлся"
            message = "; ".join(entry_text(e) for e in row.entries)
        elif row.diff > 0:
            title, message = f"Куда ушли {size}?", formula
        else:
            title, message = f"Откуда лишние {size}?", formula
        hints: list[dict] = []
        if open_:
            rate_of = rate_of or _rates(report, lines)
            hints = _suggest(row, bal, lines, rate_of)
        out.append({
            "code": "cash_remaining", "level": "warning", "key": f"cash:{code}",
            "title": title, "message": message, "resolved": not open_,
            "cash": {
                "currency": code, "diff": str(row.diff.quantize(CENT)),
                "received": str(row.received), "remaining": str(row.remaining),
                "entries": [entry_json(e) for e in row.entries], "hints": hints,
            },
        })  # fmt: skip
    return out


# --- решения ---


def auto_match(report: TripReport) -> None:
    """При сдаче отчёта: обмен, где обе разницы по листу сошлись по курсу, записывается сам.
    Офис видит его в замечании и может отменить; второй раз сам он не запишется."""
    lines = list(report.lines.select_related("currency", "category"))
    bal = balances(report, lines)
    rate_of = None
    for code, row in bal.items():
        if not row.known or row.diff <= TOLERANCE or _misread_currency(row, lines):
            continue
        rate_of = rate_of or _rates(report, lines)
        guess = _exchange_guess(code, bal, rate_of)
        if guess and guess["sure"]:
            E.objects.create(
                report=report, kind=E.EXCHANGE, amount=row.diff, currency=_currency(code),
                to_amount=guess["amount"], to_currency=_currency(guess["other"]), auto=True,
            )  # fmt: skip
            return auto_match(report)


def _currency(code) -> HandbookValue:
    value = HandbookValue.objects.filter(
        handbook__code="currency", code=str(code or ""), is_active=True
    ).first()
    if value is None:
        raise ValidationError({"currency": "Выберите валюту"})
    return value


def _positive(value, name: str) -> Decimal:
    amount = number(value)
    if amount is None or amount <= 0 or amount > Decimal("999999999"):
        raise ValidationError({name: "Введите сумму больше нуля"})
    return amount.quantize(CENT)


def add_entry(report: TripReport, data: dict, user) -> None:
    """Решение по разнице валюты. Сумма - вся разница или её часть, но не больше."""
    if not isinstance(data, dict):
        raise ValidationError({"cash": "Неверный запрос"})
    currency = _currency(data.get("currency"))
    lines = list(report.lines.select_related("currency", "category"))
    row = balances(report, lines).get(currency.code)
    if row is None or not row.known or abs(row.diff) <= TOLERANCE:
        raise ValidationError({"cash": "Разницы по этой валюте уже нет"})
    amount = _positive(data.get("amount"), "amount")
    if amount > abs(row.diff):
        raise ValidationError({"amount": f"Не больше разницы: {money(abs(row.diff))}"})
    kind, lack = data.get("kind"), row.diff > 0
    allowed = (E.EXPENSE, E.EXCHANGE, E.HANDOVER, E.SHORTAGE) if lack else (E.EXCHANGE, E.OWN)
    if kind not in allowed:
        raise ValidationError({"kind": "Это решение не подходит к разнице"})
    entry = E(report=report, kind=kind, amount=amount, currency=currency, created_by=user)
    if kind == E.EXCHANGE:
        other = _currency(data.get("other_currency"))
        if other.pk == currency.pk:
            raise ValidationError({"other_currency": "Выберите другую валюту"})
        other_amount = _positive(data.get("other_amount"), "other_amount")
        entry.to_currency, entry.to_amount = other, other_amount
        if not lack:  # деньги пришли из другой валюты
            entry.currency, entry.amount = other, other_amount
            entry.to_currency, entry.to_amount = currency, amount
    elif kind == E.EXPENSE:
        category = HandbookValue.objects.filter(
            handbook__code="expense_category", code="OTHER", is_active=True
        ).first()
        if category is None:
            raise ValidationError({"kind": "В справочнике расходов нет категории «Прочее»"})
        entry.line = ReportLine.objects.create(
            report=report, category=category, amount=amount, currency=currency,
            spent_on=_day(report, lines), note="Расход без чека", position=len(lines),
        )  # fmt: skip
    entry.save()


def remove_entry(report: TripReport, pk) -> None:
    entry = report.cash_entries.filter(pk=pk).first() if str(pk).isdigit() else None
    if entry is None:
        raise ValidationError({"cash": "Запись не найдена"})
    if entry.line_id and entry.line.expense_id and entry.line.expense.status == "active":
        raise ValidationError({"cash": "Этот расход уже в учёте: сначала аннулируйте его"})
    if entry.line_id:
        entry.line.delete()  # запись уходит вместе со строкой
    else:
        entry.delete()


def clear(report: TripReport) -> None:
    """Отчёт вернулся водителю: решения офиса сбрасываются, лист придёт исправленным."""
    report.lines.filter(cash_entry__isnull=False).delete()
    report.cash_entries.all().delete()


def set_header(report: TripReport, key: str, currency: str, value) -> None:
    amount = number(value)
    if amount is None or amount < 0 or amount > Decimal("999999999"):
        raise ValidationError({"value": "Введите сумму"})
    header = dict(report.sheet_header or {})
    current = header.get(key)
    header[key] = {**(current if isinstance(current, dict) else {}),
                   _currency(currency).code: float(amount)}  # fmt: skip
    report.sheet_header = header


def salary_entries(trips) -> list[ReportCashEntry]:
    """Недостачи (удержать) и свои деньги водителя (вернуть) из принятых отчётов этих рейсов."""
    return list(
        E.objects.filter(
            report__trip__in=trips, report__status=TripReport.ACCEPTED,
            kind__in=[E.SHORTAGE, E.OWN],
        ).select_related("currency", "report__trip")
    )  # fmt: skip
