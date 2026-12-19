"""«Что делать без меня»: черновик счёта клиенту после завершения рейса."""

from decimal import Decimal as D

from apps.core.models import Company
from apps.core.tenancy import tenant_context
from apps.finance.models import CompanyFinancialSettings, Invoice
from apps.finance.tests.helpers import add_line, vat
from apps.finance.tests.p2_helpers import move, new_trip, order_with_cargos


def _setup(company, auto=True):
    Company.objects.filter(pk=company.pk).update(auto_invoice_after_trip=auto)
    CompanyFinancialSettings.all_objects.filter(company=company).update(
        default_vat_rate=vat(company, "16")
    )
    company.refresh_from_db()
    order, ids = order_with_cargos(company, 2)
    add_line(company, order, income="150000", title="Фрахт")
    return order, ids


def _out(order):
    with tenant_context(order.company_id):
        return list(Invoice.objects.filter(order=order, direction="out"))


def test_draft_after_last_trip_completed(company):
    order, ids = _setup(company)
    first = new_trip(company, [ids[0]])
    second = new_trip(company, [ids[1]])
    move(company, first, "COMPLETED")
    assert _out(order) == []  # второй рейс ещё не завершён: заказ не готов
    move(company, second, "COMPLETED")
    [inv] = _out(order)
    assert inv.status == "draft"  # только черновик: не выставлен и не отправлен
    with tenant_context(company.id):
        assert [i.amount_net for i in inv.items.all()] == [D("150000.00")]
    move(company, second, "IN_PROGRESS")
    move(company, second, "COMPLETED")
    assert len(_out(order)) == 1  # повторное завершение второго черновика не делает


def test_rule_off_no_draft(company):
    order, ids = _setup(company, auto=False)
    trip = new_trip(company, ids)
    move(company, trip, "COMPLETED")
    assert _out(order) == []


def test_no_vat_default_skips_without_breaking_trip(company):
    order, ids = _setup(company)
    CompanyFinancialSettings.all_objects.filter(company=company).update(default_vat_rate=None)
    trip = new_trip(company, ids)
    done = move(company, trip, "COMPLETED")
    assert done.status.code == "COMPLETED" and _out(order) == []
