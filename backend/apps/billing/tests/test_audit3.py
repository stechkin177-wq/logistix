"""Платформа: сроки, оплаты, блокировка, лимиты месяца - случаи, найденные проверкой."""

from datetime import datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from apps.billing import plans, subscriptions
from apps.billing.dashboard import platform_dashboard
from apps.billing.models import BillingEvent, MonthlyUsage, Plan, Subscription
from apps.billing.plans import PlanError
from apps.billing.services import effective_status
from apps.core.tenancy import tenant_context

pytestmark = pytest.mark.django_db
ALMATY = ZoneInfo("Asia/Almaty")


def plan(code, billing_type="monthly", price="10000", **extra):
    row = plans.create_plan(
        code=code, name=code, billing_type=billing_type, price=price, modules=["logistics"], **extra
    )
    return plans.publish(row)


@pytest.fixture
def on_plan(company):
    """Компания на месячном тарифе за 10 000 с периодом до конца месяца оплаты."""
    row = plan("m10")
    subscriptions.change_plan(company, row, period="restart")
    return company, row


def test_blocked_company_is_not_opened_by_renewal(on_plan):
    company, row = on_plan
    subscriptions.set_blocked(company, True, reason="долг")
    for act in (
        lambda: subscriptions.renew(company),
        lambda: subscriptions.change_plan(company, plan("m20"), period="restart"),
    ):
        with pytest.raises(PlanError) as e:
            act()
        assert e.value.detail["code"] == "company_blocked"
    sub = subscriptions.set_blocked(company, False, reason="оплатили")
    assert sub.status == Subscription.ACTIVE
    subscriptions.renew(company)


def test_waiting_company_cannot_be_renewed(on_plan):
    company, _ = on_plan
    type(company).objects.filter(pk=company.pk).update(review="pending")
    with pytest.raises(PlanError):
        subscriptions.renew(company)


def test_lifetime_and_dated_plans_need_a_new_period(on_plan):
    company, row = on_plan
    forever = plan("forever", "lifetime", "0")
    assert subscriptions.preview_change(company, forever)["needs_restart"] is True
    with pytest.raises(PlanError):
        subscriptions.change_plan(company, forever)
    subscriptions.change_plan(company, forever, period="restart")
    with pytest.raises(PlanError):  # назад «с сохранением» - срок был бы пустым
        subscriptions.change_plan(company, row)
    assert subscriptions.change_plan(company, row, period="restart").ends_at is not None


def test_billing_type_is_locked_once_companies_are_on_the_plan(on_plan):
    _, row = on_plan
    with pytest.raises(PlanError):
        plans.update_plan(row, billing_type="lifetime")
    plans.update_plan(row, billing_type="monthly", price="12000")


@pytest.mark.parametrize("price", ["NaN", "Infinity", "1e30", "-1", "1.234"])
def test_bad_price_is_400(price):
    with pytest.raises(PlanError) as e:
        plans.create_plan(code="bad", name="bad", price=price)
    assert e.value.status_code == 400


def test_month_is_counted_by_local_calendar_and_from_the_start_day():
    row = Plan(billing_type=Plan.MONTHLY)
    start = datetime(2027, 3, 1, 2, 0, tzinfo=ALMATY).astimezone(ZoneInfo("UTC"))
    assert subscriptions.period_end(row, start) == datetime(2027, 4, 1, 2, 0, tzinfo=ALMATY)
    jan = datetime(2027, 1, 31, 12, 0, tzinfo=ALMATY)
    assert subscriptions.period_end(row, jan, 3) == datetime(2027, 4, 30, 12, 0, tzinfo=ALMATY)


def test_grace_and_readonly_days_come_from_the_plan(on_plan):
    company, row = on_plan
    plans.update_plan(row, grace_days=1, readonly_days=2)
    sub = Subscription.objects.select_related("plan").get(company=company)
    end = sub.ends_at
    assert effective_status(sub, end + timedelta(hours=23)) == "grace"
    assert effective_status(sub, end + timedelta(days=2)) == "readonly"
    assert effective_status(sub, end + timedelta(days=4)) == "blocked"


def test_revenue_counts_only_marked_payments_once(on_plan):
    company, row = on_plan
    assert platform_dashboard()["revenue"]["period"] == 0
    subscriptions.renew(company, periods=2, paid=True)
    assert platform_dashboard()["revenue"]["period"] == Decimal("20000")
    period = company.subscription.periods.order_by("-id").first()
    subscriptions.mark_paid(company, period.pk, True)  # повтор ничего не удваивает
    assert platform_dashboard()["revenue"]["period"] == Decimal("20000")
    subscriptions.mark_paid(company, period.pk, False)
    assert platform_dashboard()["revenue"]["period"] == 0
    assert BillingEvent.objects.filter(action="unpaid").count() == 1


def test_regular_income_uses_the_price_of_the_period(on_plan):
    company, row = on_plan
    assert platform_dashboard()["revenue"]["mrr"] == Decimal("10000")
    plans.update_plan(row, price="500000")
    assert platform_dashboard()["revenue"]["mrr"] == Decimal("10000")
    usd = plan("usd", price="100", currency="USD")
    subscriptions.change_plan(company, usd, period="restart", paid=True)
    revenue = platform_dashboard()["revenue"]
    assert revenue["mrr"] == 0
    assert revenue["other"] == [
        {"currency": "USD", "mrr": Decimal("100.00"), "period": Decimal("100.00")}
    ]


def test_spent_recognitions_are_not_returned_by_deletion(on_plan):
    from apps.billing import limits
    from apps.ocr.models import ScannedDocument

    company, _ = on_plan
    with tenant_context(company.pk):
        for _ in range(2):
            ScannedDocument.objects.create().delete()
    assert limits.usage(company.pk, "max_ocr_per_month") == 2
    assert MonthlyUsage.objects.get().used == 2
    assert timezone.now().date() >= MonthlyUsage.objects.get().month
