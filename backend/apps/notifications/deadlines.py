"""«Что делать без меня»: напоминания о сроках ТО, документов, страховок машин и документов
водителей. Включается настройкой компании auto_deadline_reminders, запускается ежедневно.

Каждое напоминание приходит один раз на каждый срок предупреждения (например, за 30, 7 и 1 день)
и затем «просрочено» (метка SentMarker), чтобы ежедневный запуск не повторял одно и то же.
"""

import hashlib

from django.utils.dateformat import format as date_format

from apps.core.tenancy import get_current_company_id

from .services import module_enabled, notify_once, office_users, served

STATE_WORD = {"due_soon": "скоро", "overdue": "просрочено"}


def _when(item) -> str:
    parts = []
    if item.get("due_date"):
        parts.append(f"срок {date_format(item['due_date'], 'd.m.Y')}")
    if item.get("due_km"):
        parts.append(f"на {item['due_km']} км")
    word = STATE_WORD[item["state"]]
    return f"{word}: {', '.join(parts)}" if parts else word


def _send_once(raw: str, event: str, recipients, params: dict, link: str) -> int:
    key = "deadline:" + hashlib.sha1(raw.encode()).hexdigest()  # ключ метки до 80 символов
    return notify_once(key, event, recipients, params, link=link)


def _step(item) -> str:
    """Второй и следующие сроки предупреждения - отдельные напоминания."""
    return f":{item['step']}" if item.get("step") is not None else ""


def send_for_company() -> int:
    """Напоминания текущей компании (в tenant_context). Возвращает число новых напоминаний."""
    from apps.drivers.reminders import reminders as driver_reminders
    from apps.fleet.services import reminders as fleet_reminders
    from apps.forwarding.trips.resources import effective_modules

    modules = effective_modules(get_current_company_id())
    sent = 0
    if "fleet" in modules:
        people = office_users("fleet.update")
        for item in fleet_reminders():
            key = (
                f"v{item['vehicle']}:{item['type']}:{item['title']}:"
                f"{item['due_date'] or ''}:{item['due_km'] or ''}:{item['state']}{_step(item)}"
            )
            sent += _send_once(
                key, "deadline.soon", people,
                {"subject": item["plate"], "title": item["title"], "when": _when(item)},
                f"/vehicles/{item['vehicle']}",
            )  # fmt: skip
    if "drivers" in modules:
        people = office_users("drivers.update")
        for item in driver_reminders():
            key = f"d{item['driver']}:{item['title']}:{item['due_date']}:{item['state']}{_step(item)}"
            sent += _send_once(
                key, "deadline.driver_soon", people,
                {"subject": item["full_name"], "title": item["title"], "when": _when(item)},
                f"/drivers/{item['driver']}",
            )  # fmt: skip
    return sent


def send_deadline_reminders(company_ids=None) -> int:
    """По компаниям, где включены модуль уведомлений и правило «Напоминать о сроках»."""
    from apps.core.models import Company
    from apps.core.tenancy import tenant_context

    sent = 0
    companies = Company.objects.filter(auto_deadline_reminders=True, pk__in=served(company_ids))
    for company_id in companies.values_list("id", flat=True):
        with tenant_context(company_id):
            if module_enabled(company_id):
                sent += send_for_company()
    return sent
