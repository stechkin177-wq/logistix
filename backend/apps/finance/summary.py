"""Финансовые плитки дашборда (всё в тенге)."""

from datetime import timedelta

from apps.core.models import Company
from apps.core.tenancy import get_current_company_id
from apps.forwarding.dashboard import month_bounds
from apps.forwarding.finance_lines.services import margin_pct
from apps.forwarding.orders.services import BASE_CURRENCY_CODE

from . import debts, debts_base, operations
from .engine import use_new_engine
from .models import Payment
from .money import ZERO
from .payments import payment_fx_difference


def period_money(company, first, last) -> dict:
    """Доход, расход и прибыль за [first, last] - одна и та же цифра в сводке и на графике."""
    month = operations.journal_summary(
        company.pk,
        date_from=first,
        date_to=last,
        accounting_start=company.accounting_start,
    )
    from apps.reports.profit_month import period_totals, split_period

    full = period_totals(company, first, last)
    if full is not None:  # с Company.full_profit_from - полная прибыль, раньше - прежний расчёт
        old, _ = split_period(company, first, last)
        before = (
            operations.journal_summary(
                company.pk, date_from=old[0], date_to=old[1],
                accounting_start=company.accounting_start,
            )
            if old
            else {"income_kzt": ZERO, "expense_kzt": ZERO, "diff_kzt": ZERO, "unconverted": 0}
        )  # fmt: skip
        month = {
            "currency": full["currency"], "excluded": before.get("excluded"),
            "income_kzt": before["income_kzt"] + full["income"],
            "expense_kzt": before["expense_kzt"] + full["cost"],
            "diff_kzt": before["diff_kzt"] + full["profit"],
            "unconverted": before["unconverted"] + len(full["no_fx"]),
        }  # fmt: skip
    return month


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
