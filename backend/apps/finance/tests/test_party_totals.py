"""Сумма заказов клиента и рейсов перевозчика в базовой валюте (курс на дату заказа)."""

from datetime import date

from apps.core.tenancy import tenant_context
from apps.finance.models import CompanyFinancialSettings
from apps.finance.tests.helpers import cur, make_client, make_order, set_rate
from apps.forwarding.models import Carrier, Trip
from apps.forwarding.orders.models import Order
from apps.forwarding.tests.test_trips import make_cargos, svc_create


def _base_kzt(company):
    CompanyFinancialSettings.all_objects.filter(company=company).update(
        base_currency=cur(company, "KZT")
    )


def test_client_orders_total_converted_on_order_date(company, admin_client):
    _base_kzt(company)
    set_rate(company, "USD", "500", day=date(2026, 1, 1))
    set_rate(company, "USD", "520", day=date(2026, 3, 1))
    client = make_client(company, name="ТОО Сумма")
    make_order(company, client=client, currency="KZT", order_date=date(2026, 2, 1))
    usd = make_order(company, client=client, currency="USD", order_date=date(2026, 2, 10))
    late = make_order(company, client=client, currency="USD", order_date=date(2026, 3, 5))
    with tenant_context(company.id):
        Order.objects.filter(pk__in=[usd.pk, late.pk]).update(client_rate=100)
        Order.objects.filter(client=client, currency__code="KZT").update(client_rate=10000)
    body = admin_client.get("/api/clients/summary/").json()
    # 10 000 ₸ + 100 $ × 500 (курс на 10.02) + 100 $ × 520 (курс на 05.03)
    assert body["totals"][str(client.pk)] == "112000.00"
    assert body["totals_currency"] == "KZT" and body["totals_partial"] == []


def test_carrier_trips_total_and_missing_rate_marked_partial(company, admin_client):
    _base_kzt(company)
    with tenant_context(company.id):
        carrier = Carrier.objects.create(name="ИП Сумма")
    order, ids = make_cargos(company, 2, order_date=date(2026, 4, 1))
    kzt = svc_create(company, [ids[0]], carrier=carrier, data={"carrier_price": 70000})
    eur = svc_create(
        company, [ids[1]], carrier=carrier,
        data={"carrier_price": 100, "currency": cur(company, "EUR")},
    )  # fmt: skip
    assert kzt.pk != eur.pk
    body = admin_client.get("/api/carriers/summary/").json()
    assert body["totals"][str(carrier.pk)] == "70000.00"  # курса EUR нет: не придумываем
    assert body["totals_partial"] == [carrier.pk]
    with tenant_context(company.id):
        Trip.objects.filter(pk=eur.pk).delete()
    body = admin_client.get("/api/carriers/summary/").json()
    assert body["totals_partial"] == []
