"""Мини-дашборд «Доходы/Расходы» и видимость расходов по тарифу (F10)."""

from datetime import date
from decimal import Decimal as D

import pytest

from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import tenant_context
from apps.finance import expenses as ex
from apps.finance.api import ledger
from apps.finance.models import Expense
from apps.finance.tests.helpers import cur, first_user
from apps.finance.tests.p2_helpers import enable_new, new_trip, order_with_cargos
from apps.forwarding.models import Trip

pytestmark = pytest.mark.django_db


def _category(company):
    with tenant_context(company.id):
        return HandbookValue.objects.get(handbook__code="expense_category", code="FUEL")


def _make(company, title, amount, trip=None, day=date(2026, 7, 10)):
    e = ex.create_expense(
        company,
        title=title,
        category=_category(company),
        amount=D(amount),
        currency=cur(company, "KZT"),
        expense_date=day,
        user=first_user(company),
        perms=("finance.adjust_closed",),
        adjust_reason="тест",
        trip=trip,
    )
    return e


@pytest.fixture
def data(company):
    enable_new(company)
    _, ids = order_with_cargos(company, 1)
    trip = new_trip(company, ids, carrier=False)
    _make(company, "Офис", "100")
    _make(company, "Топливо рейса", "300", trip=trip)
    _, ids2 = order_with_cargos(company, 1)
    ctrip = new_trip(company, ids2, price="500")
    with tenant_context(company.id):
        e = ex.create_carrier_expense(
            Trip.objects.get(pk=ctrip.pk),
            user=first_user(company),
            perms=("finance.adjust_closed",),
            adjust_reason="тест",
            expense_date=date(2026, 7, 10),
        )
        Expense.objects.filter(pk=e.pk).update(title="Перевозчику")
    return trip


@pytest.mark.parametrize(
    ("modules", "scopes", "titles"),
    [
        ({"finance", "forwarding"}, ["other", "carrier"], {"Офис", "Перевозчику"}),
        ({"finance", "fleet"}, ["other", "trip"], {"Офис", "Топливо рейса"}),
        (
            {"finance", "forwarding", "drivers"},
            ["other", "carrier", "trip"],
            {"Офис", "Топливо рейса", "Перевозчику"},
        ),
    ],
)
def test_scope_by_modules(admin_client, data, monkeypatch, modules, scopes, titles):
    monkeypatch.setattr(ledger, "_modules", lambda: modules)
    r = admin_client.get("/api/finance/incomes/summary/")
    assert r.status_code == 200, r.content
    assert sorted(r.data["scopes"]) == sorted(scopes)
    rows = admin_client.get("/api/finance/expenses/").data["results"]
    assert {x["title"] for x in rows} == titles
    # фильтр по виду: чужой для тарифа вид не отдаёт ничего лишнего
    only = admin_client.get("/api/finance/expenses/?scope=other").data["results"]
    assert [x["title"] for x in only] == ["Офис"]


def test_summary_totals_and_period(admin_client, data, monkeypatch):
    monkeypatch.setattr(ledger, "_modules", lambda: {"finance", "forwarding", "fleet"})
    r = admin_client.get("/api/finance/incomes/summary/")
    assert D(r.data["expense"]) == D("900")
    assert D(r.data["difference"]) == D("-900")
    assert D(r.data["expense_by_scope"]["carrier"]) == D("500")
    r = admin_client.get("/api/finance/incomes/summary/?date_from=2026-08-01")
    assert D(r.data["expense"]) == D("0")
