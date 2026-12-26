"""Счёт «с НДС» сходится до копейки; прежний расчёт складывается с новым в основной валюте."""

from datetime import date
from decimal import Decimal as D

import pytest

from apps.core.models import Company
from apps.core.tenancy import tenant_context
from apps.finance import summary
from apps.finance.models import CompanyFinancialSettings
from apps.finance.tests.helpers import add_line, cur, make_order, set_rate, vat

pytestmark = pytest.mark.django_db
INV = "/api/finance/invoices/"


def body(company, order, items, **extra):
    return {
        "direction": "out", "party": order.client_id, "order": order.pk, "price_mode": "gross",
        "currency": cur(company).pk, "vat_rate": vat(company, "16").pk, "items": items, **extra,
    }  # fmt: skip


def totals(r):
    t = r.data["totals"]
    return t["net"], t["vat"], t["gross"]


def test_gross_total_is_exact(admin_client, company):
    """Три позиции по 100,01 с НДС: итог ровно 300,03, а не пересчёт из округлённых сумм."""
    order = make_order(company)
    lines = [add_line(company, order, income=100) for _ in range(3)]
    items = [{"title": "Р", "amount_net": "86.22", "amount_gross": "100.01", "line": ln.pk}
             for ln in lines]  # fmt: skip
    r = admin_client.post(INV, body(company, order, items), format="json")
    assert r.status_code == 201, r.content
    assert [i["amount_gross"] for i in r.data["items"]] == ["100.01"] * 3
    done = admin_client.post(f"{INV}{r.data['id']}/issue/", {}, format="json")
    assert totals(done) == ("258.65", "41.38", "300.03")


def test_net_mode_drops_gross(admin_client, company):
    order = make_order(company)
    line = add_line(company, order, income=100)
    items = [{"title": "Р", "amount_net": "100", "amount_gross": "116", "line": line.pk}]
    r = admin_client.post(INV, body(company, order, items, price_mode="net"), format="json")
    assert r.status_code == 201 and r.data["items"][0]["amount_gross"] is None


def _usd(company, start):
    with tenant_context(company.id):
        CompanyFinancialSettings.objects.update(base_currency=cur(company, "USD"))
    Company.objects.filter(pk=company.pk).update(full_profit_from=start)
    company.refresh_from_db()


@pytest.mark.parametrize("start", [date(2026, 6, 1), date(2026, 5, 15)])
def test_old_part_is_converted_to_base(company, start):
    """Период до границы (весь или часть) в тенге переводится в доллары по курсу своего дня."""
    _usd(company, start)
    order = make_order(company)
    add_line(company, order, income=50000, expense=10000, day=date(2026, 5, 10))
    with tenant_context(company.id):
        period = (date(2026, 5, 1), date(2026, 5, 31))
        empty = summary.period_money(company, *period)
        # курса нет: целиком прежний период остаётся в тенге, со смешанным не складываем
        whole = start > date(2026, 5, 31)
        assert empty["diff_kzt"] == (D(40000) if whole else D(0))
        assert empty.get("currency") == (None if whole else "USD")
        set_rate(company, "USD", 500)
        money = summary.period_money(company, *period)
    assert (money["currency"], money["income_kzt"], money["diff_kzt"]) == ("USD", D(100), D(80))
