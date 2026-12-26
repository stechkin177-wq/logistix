"""Рассылка уведомлений: правила компании, получатели, личные настройки, запись в центр.

Сбой уведомления никогда не ломает основное действие: создание идёт в savepoint, ошибки пишутся
в журнал. Модуль должен быть включён у компании, иначе ничего не делается."""

import logging
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from apps.core.models import Membership
from apps.core.tenancy import get_current_company_id

from . import events
from .models import Notification, NotificationPreference, NotificationRule, SentMarker

logger = logging.getLogger(__name__)

#: письма в Telegram, отложенные до сохранения (планировщик): сначала отметка, потом отправка
_outbox: ContextVar[list | None] = ContextVar("notifications_outbox", default=None)


@contextmanager
def collect_deliveries():
    """Внутри блока сообщения в Telegram не уходят, а складываются в возвращённый список."""
    box: list = []
    token = _outbox.set(box)
    try:
        yield box
    finally:
        _outbox.reset(token)


def module_enabled(company_id: int) -> bool:
    from apps.forwarding.trips.resources import effective_modules

    return "notifications" in effective_modules(company_id)


def ensure_rules() -> dict[str, NotificationRule]:
    """Правила компании по всем событиям каталога (недостающие создаются по умолчанию)."""
    rules = {r.event: r for r in NotificationRule.objects.all()}
    for code, event in events.EVENTS.items():
        if code not in rules:
            rules[code] = NotificationRule.objects.create(
                event=code,
                channel_app=event.default_app,
                channel_telegram=event.default_telegram,
            )
    return rules


def office_users(permission: str):
    """Пользователи компании с активным членством, чья роль даёт право."""
    company_id = get_current_company_id()
    members = Membership.objects.filter(
        company_id=company_id, is_active=True, user__is_active=True
    ).select_related("user", "role")
    return [
        m.user for m in members if m.role is not None and permission in (m.role.permissions or [])
    ]


def _channels_for(user, rule: NotificationRule) -> tuple[bool, bool]:
    pref = NotificationPreference.objects.filter(user=user).first()
    app = rule.channel_app and (pref.channel_app if pref else True)
    telegram = rule.channel_telegram and (pref.channel_telegram if pref else True)
    return app, telegram


def notify(event_code: str, recipients, params: dict, *, link: str = "", actor=None) -> int:
    """Создаёт уведомления получателям (кроме инициатора действия). Возвращает их число."""
    company_id = get_current_company_id()
    event = events.EVENTS.get(event_code)
    if event is None or company_id is None:
        return 0
    try:
        with transaction.atomic():
            if not module_enabled(company_id):
                return 0
            rule = ensure_rules()[event_code]
            if not rule.enabled:
                return 0
            title, body = events.render(event, params)
            created = 0
            seen = set()
            recipients = [u for u in recipients if u is not None]
            staff = set(
                Membership.objects.filter(
                    company_id=company_id, is_active=True, user_id__in=[u.pk for u in recipients]
                ).values_list("user_id", flat=True)
            )
            for user in recipients:
                if user.pk not in staff or user.pk in seen or (actor is not None and user.pk == actor.pk):
                    continue
                seen.add(user.pk)
                app, telegram = _channels_for(user, rule)
                if app:
                    Notification.objects.create(
                        user=user, event=event_code, title=title[:255], body=body[:500],
                        params=params, link=link[:200],
                    )  # fmt: skip
                if telegram:
                    from . import bot

                    box = _outbox.get()
                    if box is None:
                        bot.deliver(user, event_code, title, body, link)
                    else:
                        box.append((user, event_code, title, body, link))
                if app or telegram:
                    created += 1
            return created
    except Exception:  # noqa: BLE001 - уведомление не должно ронять основное действие
        logger.exception("Уведомление %s не создано", event_code)
        return 0


def notify_once(key: str, event_code: str, recipients, params: dict, *, link: str = "") -> int:
    """Разовое уведомление: 1, если ушло сейчас. Метка ставится, только когда получатель есть:
    событие выключено или адресатов нет - напомним, когда их включат."""
    if SentMarker.objects.filter(key=key).exists():
        return 0
    if not notify(event_code, recipients, params, link=link):
        return 0
    SentMarker.objects.get_or_create(key=key)
    return 1


def served(company_ids=None):
    """Компании, которых обслуживает планировщик: подтверждены и не заблокированы вручную."""
    from apps.core.models import Company

    qs = Company.objects.filter(review="approved").exclude(subscription__status="blocked")
    if company_ids is not None:
        qs = qs.filter(pk__in=company_ids)
    return qs.order_by("id").values_list("id", flat=True)


# --- события предметной области (вызываются из рейсов и распознавания) ---------------------------


def _route(trip) -> str:
    from apps.drivers.mobile import _route_of  # маршрут из остановок рейса

    return _route_of(trip)


def trip_assigned(trip) -> None:
    driver = trip.driver
    if driver is None or driver.user_id is None:
        return
    notify(
        "trip.assigned", [driver.user],
        {"number": trip.number, "route": _route(trip)}, link="/driver",
    )  # fmt: skip


def trip_status_changed(trip, actor) -> None:
    driver = trip.driver
    if driver is None or driver.user_id is None:
        return
    notify(
        "trip.status_changed", [driver.user],
        {"number": trip.number, "route": _route(trip), "status": trip.status.name},
        link="/driver", actor=actor,
    )  # fmt: skip


def report_uploaded(doc, doc_type_name: str) -> None:
    if doc.driver is None:
        return
    notify(
        "report.uploaded", office_users("ocr.update"),
        {
            "driver": doc.driver.full_name,
            "doc_type": doc_type_name,
            "number": doc.trip.number if doc.trip_id else "",
            "trip_line": f"Рейс {doc.trip.number}" if doc.trip_id else "",
        },
        link="/reports?tab=docs", actor=doc.uploaded_by,
    )  # fmt: skip


def report_reviewed(doc, doc_type_name: str, actor) -> None:
    driver = doc.driver
    if driver is None or driver.user_id is None:
        return
    notify(
        "report.reviewed", [driver.user],
        {
            "doc_type": doc_type_name,
            "number": doc.trip.number if doc.trip_id else "",
            "trip_line": f"Рейс {doc.trip.number}" if doc.trip_id else "",
        },
        link=f"/driver/trips/{doc.trip_id}/report" if doc.trip_id else "/driver", actor=actor,
    )  # fmt: skip


def mark_read(user, ids=None) -> int:
    qs = Notification.objects.filter(user=user, read_at__isnull=True)
    if ids is not None:
        qs = qs.filter(pk__in=ids)
    return qs.update(read_at=timezone.now())


# --- ежедневные напоминания (вызывает планировщик) ---------------------------------------------

REMINDER_AFTER = timedelta(hours=20)  # первое напоминание - на следующий день после рейса
REMINDER_WINDOW = timedelta(days=60)  # старые рейсы не тревожим


def send_report_reminders(now=None, company_ids=None) -> int:
    """Отчёты по рейсам (настройки отчётности компании): водителю - на следующий день после
    завершения и за день до срока; офису - когда срок вышел. Каждое - один раз на рейс; сданный
    или принятый отчёт не напоминается. Выполняется по компаниям с модулем уведомлений."""
    from apps.core.tenancy import tenant_context
    from apps.forwarding.models import Trip
    from apps.reports.accounting import get_settings

    now = now or timezone.now()
    sent = 0
    for company_id in served(company_ids):
        with tenant_context(company_id):
            if not module_enabled(company_id):
                continue
            cfg = get_settings()
            if not (cfg.remind_driver or cfg.notify_office_overdue):
                continue
            trips = (
                Trip.objects.filter(
                    status__code="COMPLETED",
                    completed_at__lte=now - REMINDER_AFTER,
                    completed_at__gte=now - REMINDER_WINDOW,
                    driver__isnull=False,
                )
                .exclude(reports__status__in=["submitted", "accepted"])
                .select_related("driver__user")
                .order_by("id")
            )
            due = timedelta(days=cfg.report_due_days)
            for trip in trips:
                deadline = trip.completed_at + due
                user = trip.driver.user
                context = {"number": trip.number, "trip_id": trip.pk,
                           "driver": trip.driver.full_name}  # fmt: skip
                link = f"/driver/trips/{trip.pk}/report"
                plan = []
                if cfg.remind_driver and user is not None:
                    plan.append(("report.reminder", [user], link))
                    if deadline - timedelta(days=1) <= now < deadline:
                        plan.append(("report.due_soon", [user], link))
                if cfg.notify_office_overdue and now >= deadline:
                    plan.append(("trip_report.overdue", office_users("ocr.update"), "/reports"))
                for event, users, href in plan:
                    sent += notify_once(f"{event}:{trip.pk}", event, users, context, link=href)
    return sent
