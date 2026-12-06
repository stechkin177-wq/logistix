"""Движения по расчётам с контрагентом (основа акта сверки): сальдо, обороты, валюты."""

from datetime import date
from decimal import Decimal

import pytest

from apps.core.tenancy import tenant_context
from apps.finance.counterparty_ledger import build_ledger, party_currencies
from apps.finance.errors import FinanceError
from apps.finance.tests.helpers import (
    issue_invoice,
    make_carrier,
    make_client,
    make_order,
    pay_invoice,
    set_rate,
)

pytestmark = pytest.mark.django_db

D = Decimal


def test_client_ledger_opening_rows_and_closing(company):
    client = make_client(company)
    order = make_order(company, client)
    old = issue_invoice(company, order=order, amount="1000", day=date(2026, 3, 10))
    pay_invoice(company, old, "400", day=date(2026, 3, 20))  # до периода: входит в сальдо
    inv = issue_invoice(company, order=order, amount="2000", day=date(2026, 4, 5))
    pay_invoice(company, inv, "500", day=date(2026, 4, 20))
    issue_invoice(company, order=order, amount="999", day=date(2026, 6, 1))  # после периода
    with tenant_context(company.id):
        ledger = build_ledger(client, date_from=date(2026, 4, 1), date_to=date(2026, 4, 30))
    assert ledger["role"] == "client" and ledger["currency"] == "KZT"
    assert ledger["opening"] == D("600")
    assert [(r["debit"], r["credit"], r["balance"]) for r in ledger["rows"]] == [
        (D("2000"), D("0"), D("2600")),
        (D("0"), D("500"), D("2100")),
    ]
    assert ledger["rows"][0]["document"].startswith("Счёт № ")
    assert ledger["rows"][1]["document"].startswith("Оплата по счёту № ")
    assert (ledger["turnover_debit"], ledger["turnover_credit"]) == (D("2000"), D("500"))
    assert ledger["closing"] == D("2100")


def test_carrier_ledger_invoice_is_credit_payment_is_debit(company):
    carrier = make_carrier(company)
    inv = issue_invoice(
        company, direction="in", carrier=carrier, amount="3000", day=date(2026, 4, 2)
    )
    pay_invoice(company, inv, "1000", day=date(2026, 4, 9))
    with tenant_context(company.id):
        ledger = build_ledger(carrier, date_from=date(2026, 4, 1), date_to=date(2026, 4, 30))
    assert ledger["role"] == "carrier"
    assert [(r["debit"], r["credit"], r["balance"]) for r in ledger["rows"]] == [
        (D("0"), D("3000"), D("3000")),
        (D("1000"), D("0"), D("2000")),
    ]
    assert (ledger["turnover_debit"], ledger["turnover_credit"]) == (D("1000"), D("3000"))
    assert ledger["closing"] == D("2000")  # мы должны перевозчику


def test_drafts_and_other_parties_are_ignored(company):
    client, other = make_client(company), make_client(company, "ТОО Другой")
    issue_invoice(company, order=make_order(company, other), amount="777", day=date(2026, 4, 3))
    with tenant_context(company.id):
        ledger = build_ledger(
            client, date_from=date(2026, 4, 1), date_to=date(2026, 4, 30), currency="KZT"
        )
    assert ledger["rows"] == [] and ledger["opening"] == 0 and ledger["closing"] == 0


def test_currency_must_be_explicit_when_several(company):
    client = make_client(company)
    set_rate(company, "USD", 500)
    issue_invoice(company, order=make_order(company, client), amount="10", day=date(2026, 4, 3))
    issue_invoice(
        company,
        order=make_order(company, client, currency="USD"),
        amount="20",
        currency="USD",
        day=date(2026, 4, 4),
    )
    with tenant_context(company.id):
        assert party_currencies("client", client.pk) == ["KZT", "USD"]
        with pytest.raises(FinanceError) as exc:
            build_ledger(client, date_from=date(2026, 4, 1), date_to=date(2026, 4, 30))
        assert exc.value.detail.code == "reconcile_currency_required"
        usd = build_ledger(
            client, date_from=date(2026, 4, 1), date_to=date(2026, 4, 30), currency="usd"
        )
    assert usd["currency"] == "USD" and usd["closing"] == D("20")


def test_period_order_is_validated(company):
    client = make_client(company)
    with tenant_context(company.id), pytest.raises(FinanceError) as exc:
        build_ledger(client, date_from=date(2026, 5, 1), date_to=date(2026, 4, 1), currency="KZT")
    assert exc.value.detail.code == "reconcile_period"
