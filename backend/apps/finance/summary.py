"""Финансовые плитки дашборда (всё в тенге)."""

from datetime import timedelta

from apps.core.handbooks.models import HandbookValue
from apps.core.models import Company
from apps.core.tenancy import get_current_company_id
from apps.forwarding.dashboard import month_bounds
from apps.forwarding.finance_lines.services import margin_pct
from apps.forwarding.orders.services import BASE_CURRENCY_CODE

from . import debts, debts_base, operations
from .engine import use_new_engine
from .errors import FinanceError
from .fx import resolve_rate
from .models import Payment
from .money import ZERO, quantize_money
from .payments import payment_fx_difference
from .reports_new import base_currency_code


def old_summary(company, first, last) -> dict:
    """Прежний расчёт за период в основной валюте компании: он всегда считал в тенге, и сложить его
    с новой частью можно только после перевода (курс последнего дня). Нет курса - суммы в итог не
    входят, no_rate = {'KZT': прибыль}."""
    s = operations.journal_summary(
        company.pk, date_from=first, date_to=last, accounting_start=company.accounting_start
    )
    if s.get("currency"):  # новый учёт уже в основной валюте
        return {**s, "no_rate": {}}
    out = {**s, "currency": base_currency_code(company), "no_rate": {}}
    sums = kzt_to_base(company, [s["income_kzt"], s["expense_kzt"]], last)
    if sums is None:
        out |= {"income_kzt": ZERO, "expense_kzt": ZERO, "diff_kzt": ZERO}
        if s["income_kzt"] or s["expense_kzt"]:
            out["no_rate"] = {BASE_CURRENCY_CODE: s["diff_kzt"]}
            out["unconverted"] = s["unconverted"] + 1
        return out
    income, cost = sums
    return out | {"income_kzt": income, "expense_kzt": cost, "diff_kzt": income - cost}


def kzt_to_base(company, amounts, on):
    """Суммы в тенге -> основная валюта компании по курсу дня; None - курса нет."""
    code = base_currency_code(company)
    if code == BASE_CURRENCY_CODE:
        return list(amounts)
    values = HandbookValue.objects.filter(handbook__code="currency")
    try:  # тенге за единицу основной валюты: точнее, чем обратный курс
        rate, _source, _on = resolve_rate(
            company, values.get(code=code), values.get(code=BASE_CURRENCY_CODE), on
        )
    except FinanceError:
        return None
    return [quantize_money(a / rate) for a in amounts]


def period_money(company, first, last) -> dict:
    """Доход, расход и прибыль за [first, last] - одна и та же цифра в сводке и на графике."""
    from apps.reports.profit_month import period_totals, split_period

    full = period_totals(company, first, last)
    if full is None:  # раньше Company.full_profit_from - прежний расчёт
        s = old_summary(company, first, last)
        if s["no_rate"]:  # складывать не с чем: показываем в тенге, как считалось
            return operations.journal_summary(
                company.pk, date_from=first, date_to=last, accounting_start=company.accounting_start
            )
        return s
    old, _ = split_period(company, first, last)
    before = (
        old_summary(company, *old)
        if old
        else {"income_kzt": ZERO, "expense_kzt": ZERO, "diff_kzt": ZERO, "unconverted": 0}
    )
    return {
        "currency": full["currency"], "excluded": before.get("excluded"),
        "income_kzt": before["income_kzt"] + full["income"],
        "expense_kzt": before["expense_kzt"] + full["cost"],
        "diff_kzt": before["diff_kzt"] + full["profit"],
        "unconverted": before["unconverted"] + len(full["no_fx"]),
    }  # fmt: skip


def finance_summary(today, period=None) -> dict:
    """Финансовая сводка за период [первый день, последний день] (по умолчанию - текущий месяц).

    Доход, расход, прибыль, маржа и курсовая разница считаются за период; долги, просрочка и
    долг перевозчикам - на конец периода (для текущего - на сегодня)."""
    if period:
        first, last = period
        nxt = last + timedelta(days=1)
    else:
        first, nxt = month_bounds(today)
        last = nxt - timedelta(days=1)
    as_of = min(last, today)
    clients, carriers = debts.client_debts(as_of), debts.carrier_debts(as_of)
    company = Company.objects.get(pk=get_current_company_id())
    month = period_money(company, first, last)
    fx = ZERO
    for payment in Payment.objects.filter(
        invoice__status="issued", date__gte=first, date__lt=nxt
    ).select_related("invoice"):
        fx += payment_fx_difference(payment)
    out = {
        # currency - валюта итога месяца (базовая валюта компании при engine=new, иначе KZT);
        # долги и курсовая разница считаются в тенге (debts_currency), их перевод - отдельная задача
        "currency": month.get("currency") or BASE_CURRENCY_CODE,
        "debts_currency": BASE_CURRENCY_CODE,
        "excluded": month.get("excluded"),
        "client_debt_kzt": debts.total(clients, "balance_kzt"),
        "overdue_kzt": debts.total(clients, "overdue_kzt"),
        "payable_kzt": debts.total(carriers, "balance_kzt"),
        "period_from": first.isoformat(),
        "period_to": last.isoformat(),
        "income_kzt": month["income_kzt"],
        "expense_kzt": month["expense_kzt"],
        "month_profit_kzt": month["diff_kzt"],
        "month_margin_pct": margin_pct(month["income_kzt"], month["diff_kzt"]),
        "fx_difference_kzt": fx,
        "unconverted": month["unconverted"],
    }
    if use_new_engine(company.pk):
        # 1.4.14: долги/просрочка в базе, реализованная и нереализованная разницы - РАЗДЕЛЬНО
        out.update(debts_base.summary_extras(as_of, first, last))
    return out
