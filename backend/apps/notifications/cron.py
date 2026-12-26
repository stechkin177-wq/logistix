"""Ежедневный проход планировщика: каждая компания - отдельно.

У компании своя транзакция: сбой одной не лишает напоминаний остальных. Сначала сохраняются
уведомления и отметки «отправлено», и только потом уходят сообщения в Telegram, поэтому
оборванный проход не рассылает то же самое второй раз."""

import logging
import time

from django.db import transaction
from django.utils import timezone

from apps.core.tenancy import tenant_context

from . import services

logger = logging.getLogger(__name__)

BUDGET = 240  # секунд: у функции предел 300


def _company(company_id: int, now, total: dict) -> list:
    from apps.board.reminders import send_still_free_reminders

    from .deadlines import send_deadline_reminders

    ids = [company_id]
    with transaction.atomic(), services.collect_deliveries() as box:
        sent = services.send_report_reminders(now, ids)
        board = send_still_free_reminders(now, ids)
        deadlines = send_deadline_reminders(ids)
    total["sent"] += sent
    total["board_sent"] += board
    total["deadlines_sent"] += deadlines
    return box


def _deliver(company_id: int, box: list, stop: float) -> None:
    from . import bot

    for row in box:
        if time.monotonic() > stop:
            logger.warning("Планировщик: время вышло, часть сообщений в Telegram не отправлена")
            return
        with transaction.atomic(), tenant_context(company_id):
            bot.deliver(*row)


def run_reminders(now=None, budget: float = BUDGET) -> dict:
    now = now or timezone.now()
    stop = time.monotonic() + budget
    ids = list(services.served())
    # каждый день начинаем с другой компании: при нехватке времени страдают не одни и те же
    shift = now.toordinal() % len(ids) if ids else 0
    total = {"sent": 0, "board_sent": 0, "deadlines_sent": 0, "failed": 0, "skipped": 0}
    queue = ids[shift:] + ids[:shift]
    for n, company_id in enumerate(queue):
        if time.monotonic() > stop:
            total["skipped"] = len(queue) - n
            logger.warning("Планировщик: время вышло, компаний осталось %s", total["skipped"])
            break
        try:
            _deliver(company_id, _company(company_id, now, total), stop)
        except Exception:  # noqa: BLE001 - одна компания не останавливает остальные
            total["failed"] += 1
            logger.exception("Планировщик: напоминания компании %s не отправлены", company_id)
    return total
