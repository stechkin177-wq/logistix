"""Рассылка уведомлений: правила компании, получатели, личные настройки, запись в центр.

Сбой уведомления никогда не ломает основное действие: создание идёт в savepoint, ошибки пишутся
в журнал. Модуль должен быть включён у компании, иначе ничего не делается."""

import logging

from django.db import transaction
from django.utils import timezone

from apps.core.models import Membership
from apps.core.tenancy import get_current_company_id

from . import events
from .models import Notification, NotificationPreference, NotificationRule

logger = logging.getLogger(__name__)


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
            for user in recipients:
                if user is None or user.pk in seen or (actor is not None and user.pk == actor.pk):
                    continue
                seen.add(user.pk)
                app, telegram = _channels_for(user, rule)
                if app:
                    Notification.objects.create(
                        user=user, event=event_code, title=title[:255], body=body[:500],
                        params=params, link=link[:200],
                    )  # fmt: skip
                    created += 1
                if telegram:
                    from . import bot

                    bot.deliver(user, event_code, title, body, link)
            return created
    except Exception:  # noqa: BLE001 - уведомление не должно ронять основное действие
        logger.exception("Уведомление %s не создано", event_code)
        return 0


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
        link="/ocr", actor=doc.uploaded_by,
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
        link="/driver/report", actor=actor,
    )  # fmt: skip


def mark_read(user, ids=None) -> int:
    qs = Notification.objects.filter(user=user, read_at__isnull=True)
    if ids is not None:
        qs = qs.filter(pk__in=ids)
    return qs.update(read_at=timezone.now())
