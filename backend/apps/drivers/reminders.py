"""Напоминания по документам водителей: тип документа задаёт, напоминать ли и за сколько дней."""

import re

from apps.fleet.services import company_today, remind_step

from .models import Driver, DriverDocument

LICENSE = "Водительские права"
LICENSE_STEPS = (30, 7, 1)  # срок прав из карточки водителя: своего типа документа у него нет
UNTYPED_STEPS = (30,)
LICENSE_NAME = re.compile(r"водительск|жүргізуші куәлігі|driving licen", re.I)


def _row(driver, title, due, steps, today) -> dict | None:
    step = remind_step(due, today, steps)
    if due >= today and step is None:
        return None
    overdue = due < today
    return {
        "state": "overdue" if overdue else "due_soon", "driver": driver.pk,
        "full_name": driver.full_name, "title": title, "due_date": due,
        # какой по счёту срок предупреждения наступил (None - первый)
        "step": None if overdue or step == max(steps) else step,
    }  # fmt: skip


def reminders() -> list[dict]:
    today = company_today()
    out = []
    docs = DriverDocument.objects.filter(
        driver__deleted_at__isnull=True, expires_at__isnull=False
    ).exclude(driver__status=Driver.INACTIVE)
    covered = {}  # права внесены и документом - второй раз по карточке не напоминаем
    for doc in docs.select_related("driver", "doc_type").order_by("id"):
        kind = doc.doc_type
        if kind is not None and not (kind.remind and kind.remind_days):
            continue
        if doc.kind == DriverDocument.LICENSE or (kind and LICENSE_NAME.search(kind.name)):
            covered[doc.driver_id] = max(doc.expires_at, covered.get(doc.driver_id, doc.expires_at))
        title = kind.name if kind is not None else doc.get_kind_display()
        out.append(
            _row(doc.driver, title, doc.expires_at,
                 kind.remind_days if kind is not None else UNTYPED_STEPS, today)
        )  # fmt: skip
    for driver in Driver.objects.filter(license_expires__isnull=False).exclude(
        status=Driver.INACTIVE
    ):
        if driver.pk not in covered or covered[driver.pk] < driver.license_expires:
            out.append(_row(driver, LICENSE, driver.license_expires, LICENSE_STEPS, today))
    out = [r for r in out if r]
    out.sort(key=lambda r: (r["state"] != "overdue", r["due_date"], r["full_name"]))
    return out
