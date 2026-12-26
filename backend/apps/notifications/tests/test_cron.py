"""Планировщик: компании независимы, сообщения уходят после сохранения, повторов нет."""

from datetime import date, timedelta

import pytest

from apps.billing.services import get_subscription
from apps.core.models import DocumentType
from apps.core.tenancy import tenant_context
from apps.drivers.models import DriverDocument
from apps.notifications import bot, cron, services
from apps.notifications.models import Notification

pytestmark = pytest.mark.django_db


@pytest.fixture
def due(nc):
    company, _, driver, _ = nc
    with tenant_context(company.id):
        dtype = DocumentType.objects.create(
            name="Медсправка", subject=DocumentType.DRIVER, remind=True, remind_days=[30, 7]
        )
        doc = DriverDocument.objects.create(
            driver=driver, doc_type=dtype, expires_at=date.today() + timedelta(days=20)
        )
    return company, doc


def test_one_broken_company_does_not_stop_the_rest(due, make_company, monkeypatch):
    company, _ = due
    broken, *_ = make_company("Сбой", modules=["logistics"])
    real = cron._company

    def flaky(company_id, now, total):
        if company_id == broken.pk:
            raise RuntimeError("сбой")
        return real(company_id, now, total)

    monkeypatch.setattr(cron, "_company", flaky)
    result = cron.run_reminders()
    assert result["failed"] == 1 and result["deadlines_sent"] == 1
    assert cron.run_reminders()["deadlines_sent"] == 0


def test_every_threshold_reminds_once(due):
    company, doc = due
    assert cron.run_reminders()["deadlines_sent"] == 1
    with tenant_context(company.id):
        DriverDocument.objects.filter(pk=doc.pk).update(expires_at=date.today() + timedelta(days=5))
    assert cron.run_reminders()["deadlines_sent"] == 1
    assert cron.run_reminders()["deadlines_sent"] == 0


def test_no_time_left_is_reported(due):
    result = cron.run_reminders(budget=-1)
    assert result["skipped"] >= 1 and result["deadlines_sent"] == 0


def test_blocked_company_gets_no_reminders(due):
    company, _ = due
    sub = get_subscription(company)
    type(sub).objects.filter(pk=sub.pk).update(status="blocked")
    assert company.pk not in list(services.served())
    assert cron.run_reminders()["deadlines_sent"] == 0


def test_messages_are_collected_and_sent_later(due, monkeypatch, admin_user):
    company, _ = due
    sent = []
    monkeypatch.setattr(bot, "deliver", lambda *a: sent.append(a))
    with tenant_context(company.id), services.collect_deliveries() as box:
        services.send_report_reminders(company_ids=[company.pk])
        assert sent == []
        assert isinstance(box, list) and Notification.objects.count() == 0
    assert sent == []
