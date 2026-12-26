"""Деньги рейса: расчёт по каждой валюте, поиск причины разницы и решения офиса.

Получено = остаток прошлого рейса + наличные + переводы на карту водителя (карта его личная,
поэтому считается вместе с наличными). Баланс валюты = получено + обмен (приход) + свои деньги
водителя - обмен (расход) - сдано в кассу - недостача - расходы отчёта - остаток. Ноль - сошлось.
Больше нуля - денег не хватает (куда ушли?). Меньше нуля и остатка нет - водитель тратил свои:
компания должна ему, долг при приёмке сам попадает в зарплату. Меньше нуля, а остаток есть -
лишние деньги (откуда?). Валюты друг с другом не зачитываются.
Данные с телефона (moves, trip_data) главнее прочитанных с листа. Решение офиса - запись
ReportCashEntry; «расход без чека» - ещё и обычная строка отчёта.
Деньги, выданные офисом «на рейс», входят в наличные. Авансы в счёт зарплаты здесь не участвуют:
они вычитаются при расчёте зарплаты."""

from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation

from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.handbooks.models import HandbookValue
from apps.ocr.expenses_transfer import plain_number

from . import moves as money_moves
from .models import ReportCashEntry, ReportLine, ReportMove, TripReport

# водитель округляет остаток: 7 798,39 ₽ записано как 7 800
TOLERANCES = {"KZT": Decimal("5"), "RUB": Decimal("5"), "CNY": Decimal("2")}
AUTO_RATE = Decimal("0.03")  # обе разницы сошлись по курсу с точностью 3 % - закрываем сами
HINT_RATE = Decimal("0.15")  # до 15 % (курс обменника) - только предлагаем
CENT = Decimal("0.01")
KEYS = ("cash_received", "cash_remaining")
E = ReportCashEntry
LEFT_KINDS = (E.CARRY, E.DESK)  # куда ушёл остаток: на баланс не влияют
number = plain_number  # число листа или формы; не число, бесконечность и пустое - None


def tolerance(code: str) -> Decimal:
    return TOLERANCES.get(code, Decimal("1"))


def money(value: Decimal) -> str:
    """12500.50 -> «12 500,5»; пробел неразрывный: сумма не рвётся на две строки."""
    text = f"{value.quantize(CENT):,.2f}".rstrip("0").rstrip(".")
    return text.replace(",", "\u00a0").replace(".", ",")


@dataclass
class Balance:
    code: str
    received: Decimal | None = None  # carry + cash + transfer; None - ничего не указано
    remaining: Decimal | None = None
    spent: Decimal = Decimal(0)
    carry: Decimal = Decimal(0)  # с прошлого рейса
    cash: Decimal | None = None  # наличные, вместе с выданными офисом на рейс
    issued: Decimal = Decimal(0)  # из них выдано офисом «на рейс»
    transfer: Decimal = Decimal(0)  # переводы на карту водителя
    swap: Decimal = Decimal(0)  # обмен, записанный водителем: пришло минус ушло
    tracked: bool = True  # False - в отчёте нет ни одной записи о деньгах, сверять нечего
    adjust: Decimal = Decimal(0)  # обмен, касса, недостача, свои деньги
    entries: list = field(default_factory=list)

    @property
    def known(self) -> bool:
        """Сверять можно, только когда есть и «получено», и «остаток»."""
        return self.tracked and self.received is not None and self.remaining is not None

    @property
    def expected(self) -> Decimal:
        """Сколько должно остаться."""
        return (self.received or Decimal(0)) + self.swap + self.adjust - self.spent

    @property
    def diff(self) -> Decimal:
        return self.expected - (self.remaining or Decimal(0))

    @property
    def open(self) -> bool:
        return abs(self.diff) > tolerance(self.code)

    @property
    def debt(self) -> bool:
        """Потрачено больше, чем было, и ничего не осталось: водитель платил своими."""
        return (
            self.known and self.diff < 0 and self.open
            and self.remaining <= tolerance(self.code)
        )  # fmt: skip

    @property
    def state(self) -> str:
        if not self.tracked:
            return "none"
        if self.received is None and not self.spent and not self.remaining:
            return "ok"
        if self.received is None:
            return "ask_received"
        if self.remaining is None:
            return "ask_remaining" if self.open else "ok"
        if not self.open:
            return "ok"
        return "lack" if self.diff > 0 else "debt" if self.debt else "excess"


def _header_cash(report: TripReport, key: str) -> dict[str, Decimal]:
    value = (report.sheet_header or {}).get(key)
    if not isinstance(value, dict):
        return {}
    return {str(c): n for c, v in value.items() if (n := number(v)) is not None}


def balances(report: TripReport, lines=None, entries=None) -> dict[str, Balance]:
    out: dict[str, Balance] = {}

    def at(code: str) -> Balance:
        return out.setdefault(code, Balance(code))

    data = report.trip_data or {}
    for code, value in _header_cash(report, "cash_received").items():
        at(code).cash = value
    typed: dict[str, Decimal] = {}  # наличные с телефона: те же деньги, что на листе, а не ещё одни
    for m in money_moves.moves_of(report):
        row = at(m.currency.code)
        if m.kind == ReportMove.EXCHANGE:
            row.swap -= m.amount
            at(m.to_currency.code).swap += m.to_amount
        elif m.kind == ReportMove.CARRY:
            row.carry += m.amount
        elif m.kind == ReportMove.TRANSFER:
            row.transfer += m.amount
        else:
            typed[row.code] = typed.get(row.code, Decimal(0)) + m.amount
    for a in money_moves.issued_of(report):
        at(a.currency.code).issued += a.amount
    for row in out.values():
        if row.code in typed:  # водитель записывает только то, чего офис не выдал
            row.cash = typed[row.code] + row.issued
        elif row.issued:  # на листе «получено» - всё вместе, второй раз не прибавляем
            row.cash = max(row.cash or Decimal(0), row.issued)
    for code, value in (data.get("received") or {}).items():  # офис указал, сколько всего получено
        row = at(code)
        row.cash = Decimal(value) - row.carry - row.transfer
    phone = data.get("remaining")
    left = {**_header_cash(report, "cash_remaining"),
            **{c: Decimal(v) for c, v in (phone or {}).items()}}  # fmt: skip
    for code, value in left.items():
        at(code).remaining = value
    for line in lines if lines is not None else report.lines.select_related("currency"):
        if line.amount:
            at(line.currency.code).spent += line.amount
    # отчёт без единой записи о деньгах - расходы просто перечислены, сверять нечего
    tracked = phone is not None or any(
        r.cash is not None or r.remaining is not None or r.carry or r.transfer or r.swap
        for r in out.values()
    )
    # с телефона есть расходы, а прихода нет вообще ни в одной валюте: скорее забыл записать, чем
    # ездил на свои - спрашиваем офис. «Не получал» - тогда это его деньги, долг компании
    silent = not any(r.cash is not None or r.carry or r.transfer or r.swap for r in out.values())
    said = set(report.resolved or [])
    for row in out.values():
        forgot = silent and row.spent > 0 and f"cash_in:{row.code}" not in said
        if row.cash is not None or row.carry or row.transfer:
            row.received = (row.cash or Decimal(0)) + row.carry + row.transfer
        elif row.swap or (phone is not None and not forgot):
            row.received = Decimal(0)
        # деньги не приходили - остаться им неоткуда
        if row.remaining is None and row.received is not None and row.received + row.swap <= 0:
            row.remaining = Decimal(0)
        row.tracked = tracked
    for e in entries if entries is not None else entries_of(report):
        if e.kind in LEFT_KINDS:
            continue
        row = at(e.currency.code)
        row.entries.append(e)
        if e.kind == E.EXPENSE:
            continue  # уже учтён строкой отчёта
        row.adjust += e.amount if e.kind in (E.OWN, E.TRANSFER) else -e.amount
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
        return resolve_rate(report.company, source, target, on, exact=True)[0]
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
        if other.code == code or row.diff * other.diff >= 0 or not other.open or not other.tracked:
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
        if x.currency.code != row.code and abs(x.amount - row.diff) <= 1 and x.amount and not x.expense_id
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
    """Деньги получены, а остаток не указан: без него недостача прошла бы незаметно."""
    code = row.code
    return {
        "code": "cash_empty", "level": "warning", "key": f"cash:{code}", "resolved": False,
        "title": f"Какой остаток {code}?",
        "message": f"{_formula(row)} = {money(row.diff)} {code}. Остаток не указан.",
        "cash": gap_json(row),
    }  # fmt: skip


def _transfers(report: TripReport) -> dict[str, Decimal]:
    """Переводы листа, прочитанного до того, как они стали записями отчёта (moves.import_sheet):
    подсказка офису, сколько водитель мог получить."""
    from apps.ocr.currency import written

    from .sheet import active_documents

    out: dict[str, Decimal] = {}
    if report.moves.filter(source=ReportMove.SHEET).exists():
        return out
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
    message = f"Расходы {money(row.spent)} + остаток {money(row.remaining or Decimal(0))}"
    if row.adjust:
        message += f" {'−' if row.adjust > 0 else '+'} учтено ниже {money(abs(row.adjust))}"
    message += f" = {money(need)} {code}. Не указано, сколько водитель получил."
    if transfer:
        message += f" Есть переводы: {money(transfer)} {code}."
    return {
        "code": "cash_unreceived", "level": "warning", "key": f"cash_in:{code}", "resolved": False,
        "title": f"Сколько {code} получил водитель?", "message": message,
        "cash": {**gap_json(row), "transfer": str(transfer) if transfer else None},
    }  # fmt: skip


def _formula(row: Balance) -> str:
    """Расчёт словами: «Получено 60 000 − расходы 32 000»; обмен и решения - отдельно."""
    text = f"Получено {money(row.received or Decimal(0))}"
    if row.carry:
        text += f" (с прошлого рейса {money(row.carry)})"
    if row.swap:
        text += f" {'+' if row.swap > 0 else '−'} обмен {money(abs(row.swap))}"
    text += f" − расходы {money(row.spent)}"
    if row.adjust:
        text += f" {'+' if row.adjust > 0 else '−'} учтено ниже {money(abs(row.adjust))}"
    return text


def _carry_twice(row: Balance) -> list[dict]:
    """Не хватает ровно остатка прошлого рейса или денег «на рейс»: водитель уже включил их в
    «получено»."""
    for part, name in ((row.carry, "остатку прошлого рейса"), (row.issued, "деньгам, выданным на рейс,")):
        own = (row.cash or Decimal(0)) - row.issued
        if not part or row.cash is None or abs(row.diff - part) > tolerance(row.code):
            continue
        if part == row.issued and part != row.carry and own <= 0:
            continue  # водитель ничего не записывал: это не повтор, а нехватка
        size, total = f"{money(part)} {row.code}", row.received - part
        return [{
            "text": f"Разница равна {name} {size}: похоже, водитель уже посчитал их в полученных.",
            "label": f"Да, получено всего {money(total)} {row.code}",
            "body": {"set": {"target": "cash", "key": "cash_received", "currency": row.code,
                             "value": str(total)}},
        }]  # fmt: skip
    return []


def gap_json(row: Balance, hints=()) -> dict:
    def text(value):
        return None if value is None else str(value.quantize(CENT))

    return {
        "currency": row.code, "diff": text(row.diff),
        "received": None if row.received is None else str(row.received),
        "remaining": None if row.remaining is None else str(row.remaining),
        "entries": [entry_json(e) for e in row.entries], "hints": list(hints),
    }  # fmt: skip


def checks(report: TripReport, lines) -> list[dict]:
    """Замечание на каждую валюту, где остаток не сошёлся или разница уже объяснена."""
    bal = balances(report, lines)
    out: list[dict] = []
    rate_of = transfers = None
    for code, row in bal.items():
        state = row.state
        if state == "none" or (state == "ok" and not row.entries):
            continue
        if state == "ask_remaining":
            out.append(_ask_remaining(row))
            continue
        if state == "ask_received":
            transfers = _transfers(report) if transfers is None else transfers
            out.append(_ask_received(row, transfers.get(code)))
            continue
        size = f"{money(abs(row.diff))}\u00a0{code}"
        formula = f"{_formula(row)} = {money(row.expected)}, остаток {money(row.remaining or Decimal(0))} {code}."
        hints: list[dict] = []
        if state != "ok":
            rate_of = rate_of or _rates(report, lines)
            hints = _carry_twice(row) or _suggest(row, bal, lines, rate_of)
        item = {
            "code": "cash_remaining", "level": "warning", "key": f"cash:{code}",
            "resolved": state == "ok", "cash": gap_json(row, hints),
        }
        if state == "ok":
            title = f"Остаток {code} сошёлся"
            formula = "; ".join(entry_text(e) for e in row.entries)
        elif state == "lack":
            title = f"Куда ушли {size}?"
        elif state == "excess":
            title = f"Откуда лишние {size}?"
        else:
            # решения не требует: при приёмке долг сам попадёт в зарплату
            title = f"Водитель потратил своих {size}"
            item.update(code="cash_debt", level="info", resolved=True)
        out.append({**item, "title": title, "message": formula})
    return out


# --- решения ---


def auto_match(report: TripReport) -> None:
    """При сдаче отчёта: обмен, где обе разницы по листу сошлись по курсу, записывается сам.
    Офис видит его в замечании и может отменить; второй раз сам он не запишется."""
    lines = list(report.lines.select_related("currency", "category"))
    bal = balances(report, lines)
    rate_of = None
    for code, row in bal.items():
        if not row.known or not row.open or row.diff < 0 or _misread_currency(row, lines):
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
    amount = typed(value)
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
    if row is None or not row.known or not row.open:
        raise ValidationError({"cash": "Разницы по этой валюте уже нет"})
    amount = _positive(data.get("amount"), "amount")
    if amount > abs(row.diff):
        raise ValidationError({"amount": f"Не больше разницы: {money(abs(row.diff))}"})
    kind, lack = data.get("kind"), row.diff > 0
    allowed = (E.EXPENSE, E.EXCHANGE, E.HANDOVER, E.SHORTAGE) if lack else (E.EXCHANGE, E.OWN, E.TRANSFER)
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
    if "received" in (report.trip_data or {}):
        report.trip_data = {k: v for k, v in report.trip_data.items() if k != "received"}
        report.save(update_fields=["trip_data", "updated_at"])


def typed(value) -> Decimal | None:
    """Число, набранное человеком: и точка, и запятая - копейки («12.500» = 12,5), как во всех полях
    сайта. Точку между тысячами понимаем только на распознанном листе (number)."""
    try:
        amount = Decimal(str(value).replace("\u00a0", "").replace(" ", "").replace(",", "."))
    except InvalidOperation:
        return None
    return amount.quantize(CENT) if amount.is_finite() and abs(amount) < Decimal("1e12") else None


def set_header(report: TripReport, key: str, currency: str, value) -> None:
    """Офис исправил «получено» (всего, с переводами и остатком прошлого рейса) или «остаток».
    Данные с телефона главнее шапки листа, поэтому правка ложится туда, откуда взято число."""
    amount = typed(value)
    if amount is None or amount < 0 or amount > Decimal("999999999"):
        raise ValidationError({"value": "Введите сумму"})
    code = _currency(currency).code
    data = dict(report.trip_data or {})
    if key == "cash_received" and (
        report.moves.filter(currency__code=code).exists()
        or any(a.currency.code == code for a in money_moves.issued_of(report))
    ):
        report.trip_data = {**data, "received": {**(data.get("received") or {}), code: str(amount)}}
        return
    if key == "cash_remaining" and code in (data.get("remaining") or {}):
        report.trip_data = {**data, "remaining": {**data["remaining"], code: str(amount)}}
        return
    header = dict(report.sheet_header or {})
    current = header.get(key)
    header[key] = {**(current if isinstance(current, dict) else {}), code: float(amount)}
    report.sheet_header = header


# --- приёмка ---


def _split_left(row: Balance, choice) -> dict[str, Decimal]:
    """Остаток валюты: сколько уходит в следующий рейс и сколько сдано в кассу. Без указания
    офиса весь остаток переходит в следующий рейс."""
    total = row.remaining
    if not choice:
        return {E.CARRY: total, E.DESK: Decimal(0)}
    if not isinstance(choice, dict):
        raise ValidationError({"leave": "Неверный запрос"})
    parts = {}
    for key in (E.CARRY, E.DESK):
        value = typed(choice[key]) if choice.get(key) not in (None, "") else None
        if choice.get(key) not in (None, "") and (value is None or value < 0):
            raise ValidationError({"leave": f"{row.code}: введите сумму"})
        parts[key] = value
    if parts[E.CARRY] is None:
        parts[E.CARRY] = total - (parts[E.DESK] or Decimal(0))
    if parts[E.DESK] is None:
        parts[E.DESK] = total - parts[E.CARRY]
    if min(parts.values()) < 0 or sum(parts.values()) != total:
        raise ValidationError({
            "leave": f"{row.code}: на следующий рейс и в кассу вместе должно быть {money(total)}"
        })  # fmt: skip
    return parts


def settle(report: TripReport, leave=None, user=None, *, only_decided=False) -> None:
    """Приёмка: долг водителю записывается (и сам попадает в зарплату), остаток по каждой валюте
    уходит в следующий рейс или в кассу. Повторная приёмка правит прежние записи, дублей нет."""
    if leave is not None and not isinstance(leave, dict):
        raise ValidationError({"leave": "Неверный запрос"})
    leave = leave or {}
    old = {(e.kind, e.currency.code): e for e in entries_of(report) if e.kind in LEFT_KINDS}
    for row in balances(report).values():
        if row.state == "debt":
            E.objects.create(
                report=report, kind=E.OWN, amount=-row.diff, currency=_currency(row.code),
                auto=True, created_by=user,
            )  # fmt: skip
        if row.state in ("none", "ask_remaining", "ask_received") or not row.remaining:
            continue
        if only_decided and row.code not in leave:
            continue
        for kind, amount in _split_left(row, leave.get(row.code)).items():
            if amount <= 0:
                continue
            entry = old.pop((kind, row.code), None)
            if entry is None:
                E.objects.create(
                    report=report, kind=kind, amount=amount, currency=_currency(row.code),
                    created_by=user,
                )  # fmt: skip
            elif entry.amount != amount:
                entry.amount = amount
                entry.save(update_fields=["amount"])
                ReportMove.objects.filter(entry=entry).exclude(
                    report__status=TripReport.ACCEPTED
                ).update(amount=amount)
    for entry in old.values():
        entry.delete()


def decided(report: TripReport) -> dict:
    """Прежнее решение офиса об остатке - в виде leave для settle()."""
    out: dict[str, dict] = {}
    for e in entries_of(report):
        if e.kind in LEFT_KINDS:
            out.setdefault(e.currency.code, {})[e.kind] = str(e.amount)
    return out


def money_rows(report: TripReport) -> list[dict]:
    """Таблица «Деньги рейса» для офиса: по строке на валюту."""
    order = list(
        HandbookValue.objects.filter(handbook__code="currency").order_by("order", "id")
        .values_list("code", flat=True)
    )  # fmt: skip
    left = {(e.kind, e.currency.code): e.amount for e in entries_of(report) if e.kind in LEFT_KINDS}
    own: dict[str, Decimal] = {}
    for e in entries_of(report):
        if e.kind == E.OWN:
            own[e.currency.code] = own.get(e.currency.code, Decimal(0)) + e.amount
    rows = [r for r in balances(report).values() if r.state != "none"]

    def text(value):
        return None if value is None else str(value.quantize(CENT))

    return [
        {
            "currency": r.code, "carry": text(r.carry), "cash": text(r.cash),
            "issued": text(r.issued),
            "transfer": text(r.transfer), "exchange": text(r.swap), "spent": text(r.spent),
            "adjust": text(r.adjust), "expected": text(r.expected), "remaining": text(r.remaining),
            "diff": text(r.diff), "state": r.state,
            "next_trip": text(left.get((E.CARRY, r.code))), "desk": text(left.get((E.DESK, r.code))),
            "own": text(own.get(r.code)),
        }
        for r in sorted(rows, key=lambda r: order.index(r.code) if r.code in order else 99)
    ]  # fmt: skip


def salary_entries(trips) -> list[ReportCashEntry]:
    """Недостачи (удержать) и свои деньги водителя (вернуть) из принятых отчётов этих рейсов."""
    return list(
        E.objects.filter(
            report__trip__in=trips, report__status=TripReport.ACCEPTED,
            kind__in=[E.SHORTAGE, E.OWN],
        ).select_related("currency", "report__trip")
    )  # fmt: skip
