"""Движения по расчётам с контрагентом за период: основа акта сверки.

Только чтение. Клиент (расчёты с покупателем): выставленный счёт - дебет, оплата - кредит;
положительное сальдо - клиент должен нам. Перевозчик (расчёты с поставщиком): полученный счёт -
кредит, оплата - дебет; положительное сальдо - мы должны перевозчику. Считаются только
выставленные (issued) неудалённые счета и оплаты по ним в одной валюте; суммы - с НДС.
"""

from datetime import date
from decimal import Decimal

from django.db.models import Sum

from .errors import FinanceError
from .models import Invoice, Payment
from .money import ZERO

ROLE_CLIENT = "client"
ROLE_CARRIER = "carrier"


def role_of(party) -> str:
    return ROLE_CARRIER if type(party).__name__ == "Carrier" else ROLE_CLIENT


def _direction(role: str) -> tuple[str, str]:
    return ("in", "carrier_id") if role == ROLE_CARRIER else ("out", "client_id")


def _invoices(role: str, party_id: int):
    direction, field = _direction(role)
    return Invoice.objects.filter(direction=direction, status="issued", **{field: party_id})


def party_currencies(role: str, party_id: int) -> list[str]:
    """Валюты, в которых у контрагента есть выставленные счета (по алфавиту)."""
    return sorted(
        _invoices(role, party_id).order_by().values_list("currency__code", flat=True).distinct()
    )


def resolve_currency(role: str, party_id: int, currency: str | None) -> str:
    """Заданная валюта или единственная валюта счетов контрагента; иначе - понятная ошибка."""
    code = (currency or "").strip().upper()
    if code:
        return code
    codes = party_currencies(role, party_id)
    if len(codes) == 1:
        return codes[0]
    if not codes:
        raise FinanceError(
            "reconcile_no_currency", "У контрагента нет выставленных счетов: укажите валюту акта."
        )
    raise FinanceError(
        "reconcile_currency_required",
        f"У контрагента счета в нескольких валютах ({', '.join(codes)}): укажите валюту акта.",
    )


def _sum(qs, field: str) -> Decimal:
    return qs.order_by().aggregate(t=Sum(field))["t"] or ZERO


def _invoice_title(invoice: Invoice) -> str:
    title = f"Счёт № {invoice.number}" if invoice.number else f"Счёт #{invoice.pk}"
    if invoice.direction == "in" and invoice.external_number:
        title += f" (№ {invoice.external_number} контрагента)"
    return title


def build_ledger(party, *, date_from: date, date_to: date, currency: str | None = None) -> dict:
    """{role, currency, opening, rows[], turnover_debit, turnover_credit, closing}.

    Все суммы - Decimal; сальдо со знаком в сторону «естественной» задолженности контрагента
    (см. docstring модуля). Строка: date, document, debit, credit, balance.
    """
    if date_from > date_to:
        raise FinanceError("reconcile_period", "Начало периода позже его конца.")
    role = role_of(party)
    code = resolve_currency(role, party.pk, currency)
    invoices = _invoices(role, party.pk).filter(currency__code=code)
    payments = Payment.objects.filter(
        invoice__direction=_direction(role)[0],
        invoice__status="issued",
        invoice__deleted_at__isnull=True,
        invoice__currency__code=code,
        **{f"invoice__{_direction(role)[1]}": party.pk},
    )
    inv_before = invoices.filter(issue_date__lt=date_from)
    pay_before = payments.filter(date__lt=date_from)
    opening = _sum(inv_before, "total_gross") - _sum(pay_before, "amount")

    events = []  # (дата, порядок: счета раньше оплат, id, документ, начислено, оплачено)
    for inv in invoices.filter(issue_date__gte=date_from, issue_date__lte=date_to):
        events.append((inv.issue_date, 0, inv.pk, _invoice_title(inv), inv.total_gross, ZERO))
    for pay in payments.filter(date__gte=date_from, date__lte=date_to).select_related("invoice"):
        title = f"Оплата по счёту № {pay.invoice.number}" if pay.invoice.number else "Оплата"
        if pay.payment_ref:
            title += f" ({pay.payment_ref})"
        events.append((pay.date, 1, pay.pk, title, ZERO, pay.amount))
    events.sort(key=lambda e: e[:3])

    rows, balance = [], opening
    charged = paid = ZERO
    for day, _order, _pk, title, accrual, payment in events:
        balance += accrual - payment
        charged += accrual
        paid += payment
        # клиент: счёт - дебет; перевозчик: счёт - кредит, оплата - дебет
        debit, credit = (accrual, payment) if role == ROLE_CLIENT else (payment, accrual)
        rows.append(
            {"date": day, "document": title, "debit": debit, "credit": credit, "balance": balance}
        )
    turnover_debit, turnover_credit = (charged, paid) if role == ROLE_CLIENT else (paid, charged)
    return {
        "role": role,
        "currency": code,
        "opening": opening,
        "rows": rows,
        "turnover_debit": turnover_debit,
        "turnover_credit": turnover_credit,
        "closing": balance,
    }
