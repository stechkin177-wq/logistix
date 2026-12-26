"""Подписки компаний (T4): начало, смена тарифа, продление, анализ последствий.

Правила (решения заказчика):
 - тариф читается как данные: ни названия, ни число, ни цены тарифов в логике не участвуют;
 - смена тарифа НЕ меняет ``CompanyModule``: модули, которые компания отключила вручную, сами не
   включаются, а новые возможности (модули, функции, лимиты) становятся доступны сразу, потому что
   всё читается из тарифа в момент обращения; подключать новые модули владелец выбирает сам;
 - понижение не удаляет данные: сверх нового лимита блокируется только создание новых объектов,
   просмотр, правка и экспорт существующего сохраняются (модули, которых нет в новом тарифе,
   закрываются, данные остаются);
 - цена периода фиксируется в неизменяемой записи ``SubscriptionPeriod`` при его начале:
   изменение цены тарифа записанные периоды не трогает; новая цена применяется при продлении
   (новая запись) или при смене тарифа с новым периодом (``restart``);
 - платёжные интеграции не подключены: оплату периода отмечает администратор платформы
   (``paid_at``), в выручку входят только отмеченные периоды;
 - продление и новый период не снимают ручную блокировку и не делаются до одобрения заявки.
"""

from __future__ import annotations

import calendar
from datetime import datetime, timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone
from rest_framework import status as http

from apps.core.audit import services as audit
from apps.core.tenancy import tenant_context

from . import events
from . import features as feature_catalog
from . import limits as limit_catalog
from .models import Plan, Subscription, SubscriptionPeriod
from .plans import PlanError

KEEP = "keep"  # текущий период и его цена сохраняются до его окончания
RESTART = "restart"  # новый период начинается сейчас по цене нового тарифа


def add_months(moment: datetime, months: int) -> datetime:
    """Сдвиг на календарные месяцы с усечением дня (31 января + 1 месяц = 28/29 февраля)."""
    index = moment.month - 1 + months
    year, month = moment.year + index // 12, index % 12 + 1
    day = min(moment.day, calendar.monthrange(year, month)[1])
    return moment.replace(year=year, month=month, day=day)


def period_end(plan: Plan, start: datetime, periods: int = 1) -> datetime | None:
    """Конец периода по виду оплаты тарифа; бессрочный - без конца.

    Месяцы считаются по местному календарю и сразу от начала: иначе день «съезжал» бы."""
    if plan.billing_type == Plan.LIFETIME:
        return None
    months = 1 if plan.billing_type == Plan.MONTHLY else 12
    return add_months(timezone.localtime(start), months * periods)


def _record(
    sub: Subscription, plan: Plan, reason: str, start, end, price, *, free=False, paid=False
):  # fmt: skip
    return SubscriptionPeriod.objects.create(
        subscription=sub, plan_code=plan.code, reason=reason, starts_at=start, ends_at=end,
        price=price, currency=plan.currency, is_free=free,
        paid_at=timezone.now() if paid and price else None,
    )  # fmt: skip


def _check_open(sub: Subscription) -> None:
    """Срок меняют только у работающей компании: блокировку снимают отдельно и с причиной."""
    if sub.status == Subscription.BLOCKED:
        raise PlanError("company_blocked", "Компания заблокирована: сначала снимите блокировку")
    if sub.company.review != sub.company.APPROVED:
        raise PlanError("company_not_approved", "Сначала подтвердите компанию")


def monthly_price(period: SubscriptionPeriod | None) -> Decimal:
    """Сколько период приносит в месяц: его цена, делённая на число месяцев."""
    if period is None or period.is_free or period.ends_at is None:
        return Decimal(0)
    start, end = timezone.localtime(period.starts_at), timezone.localtime(period.ends_at)
    months = (end.year - start.year) * 12 + end.month - start.month
    return period.price / max(1, months)


def current_period(sub: Subscription, now: datetime | None = None) -> SubscriptionPeriod | None:
    """Период, действующий сейчас (последний из начавшихся), иначе последний записанный."""
    now = now or timezone.now()
    periods = sub.periods.all()
    return periods.filter(starts_at__lte=now).order_by("-starts_at", "-id").first() or (
        periods.order_by("-starts_at", "-id").first()
    )


def start_subscription(company, plan: Plan, now: datetime | None = None) -> Subscription:
    """Подписка новой компании: бесплатный период тарифа (его срок - данные), иначе первый период.

    Без бесплатного периода первый период начинается сразу по цене тарифа; подтверждение оплаты
    вне системы (интеграции платежей не подключены).
    """
    now = now or timezone.now()
    free = plan.free_period_days > 0
    end = now + timedelta(days=plan.free_period_days) if free else period_end(plan, now)
    sub = Subscription.objects.create(
        company=company, plan=plan, status=Subscription.ACTIVE, is_free_period=free,
        starts_at=now, ends_at=end,
    )  # fmt: skip
    _record(sub, plan, SubscriptionPeriod.START, now, end, 0 if free else plan.price, free=free)
    return sub


def preview_change(company, new_plan: Plan) -> dict:
    """Что изменится у компании при переходе на тариф (без изменений в данных)."""
    from apps.core.module_services import enabled_module_codes

    sub = Subscription.objects.select_related("plan").get(company=company)
    period = current_period(sub)
    enabled = set(enabled_module_codes(company.pk))
    old_modules, new_modules = set(sub.plan.modules or []), set(new_plan.modules or [])
    lost_modules = sorted(enabled & old_modules - new_modules)
    gained_modules = sorted(new_modules - old_modules)
    old_f = feature_catalog.available_features(sub.plan, enabled & old_modules)
    new_f = feature_catalog.available_features(new_plan, enabled & new_modules)
    levels = {
        c: feature_catalog.BY_CODE[c]["levels"]
        for c in set(old_f) & set(new_f)
        if feature_catalog.BY_CODE[c]["kind"] == feature_catalog.LEVEL
    }
    lowered = sorted(
        f"{c}: {old_f[c]} → {new_f[c]}"
        for c, order in levels.items()
        if order.index(new_f[c]) < order.index(old_f[c])
    )
    left = sub.ends_at - timezone.now() if sub.ends_at else timedelta(0)
    exceeded, tightened = [], []
    for spec in limit_catalog.LIMITS:
        code = spec["code"]
        new_limit = limit_catalog.plan_limit(new_plan, code)
        used = limit_catalog.usage(company.pk, code)
        old_limit = limit_catalog.plan_limit(sub.plan, code)
        row = {"code": code, "name": spec["name"], "usage": used, "old_limit": old_limit,
               "new_limit": new_limit}  # fmt: skip
        if new_limit is not None and used is not None and used > new_limit:
            exceeded.append(row)  # данные остаются, блокируется только создание нового
        elif new_limit is not None and (old_limit is None or new_limit < old_limit):
            tightened.append(row)
    return {
        "from_plan": sub.plan.code,
        "to_plan": new_plan.code,
        "price": {
            "current_period": str(period.price) if period else None,
            "new": str(new_plan.price),
            "currency": new_plan.currency,
        },  # fmt: skip
        "lost_modules": lost_modules,  # закрываются, данные сохраняются
        "gained_modules": gained_modules,  # доступны, но сами не включаются
        "lost_features": [*sorted(set(old_f) - set(new_f)), *lowered],
        "gained_features": sorted(set(new_f) - set(old_f)),
        "limits_exceeded": exceeded,
        "limits_tightened": tightened,
        # новый период начнётся сегодня: столько дней текущего срока пропадёт
        "days_lost": 0 if sub.is_free_period else max(0, left.days),
        # бессрочный <-> со сроком: сохранить период нельзя, срок пришлось бы выдумать
        "needs_restart": _needs_restart(sub, new_plan),
    }


def _needs_restart(sub: Subscription, new_plan: Plan) -> bool:
    return (sub.plan.billing_type == Plan.LIFETIME or sub.ends_at is None) != (
        new_plan.billing_type == Plan.LIFETIME
    )


@transaction.atomic
def change_plan(
    company, new_plan: Plan, *, period: str = KEEP, paid: bool = False, user=None
) -> Subscription:
    """Смена тарифа компании. ``CompanyModule`` не затрагивается.

    keep - действующий период, его срок и цена не меняются (новая цена вступит при продлении);
    restart - новый период с этого момента по цене нового тарифа (без бесплатного периода).
    """
    if period not in (KEEP, RESTART):
        raise PlanError("period_invalid", "period: keep или restart", http.HTTP_400_BAD_REQUEST)
    if new_plan.archived_at is not None:
        raise PlanError("plan_archived", "Нельзя перевести компанию на архивный тариф")
    sub = Subscription.objects.select_for_update(of=("self",)).select_related("plan", "company")
    sub = sub.get(company=company)
    if sub.plan_id == new_plan.pk and period == KEEP:
        return sub
    if period == RESTART:
        _check_open(sub)
    elif _needs_restart(sub, new_plan):
        raise PlanError(
            "period_required", "Между бессрочным тарифом и тарифом со сроком нужен новый период"
        )
    impact = preview_change(company, new_plan)
    before = {"plan": sub.plan.code, "ends_at": sub.ends_at}
    sub.plan = new_plan
    if period == RESTART:
        now = timezone.now()
        sub.starts_at, sub.ends_at = now, period_end(new_plan, now)
        sub.is_free_period = False
        sub.status = Subscription.ACTIVE
        _record(sub, new_plan, SubscriptionPeriod.PLAN_CHANGE, now, sub.ends_at, new_plan.price,
                paid=paid)  # fmt: skip
    sub.save()
    with tenant_context(company.pk):
        audit.log(
            "update", sub, user,
            {"plan": [before["plan"], new_plan.code], "period": period,
             "limits_exceeded": [r["code"] for r in impact["limits_exceeded"]],
             "lost_modules": impact["lost_modules"]},
            object_type="billing.subscription", object_id=sub.pk,
        )  # fmt: skip
    events.record(
        events.BillingEvent.SUBSCRIPTION, company.pk, "change_plan",
        {"plan": [before["plan"], new_plan.code], "period": period,
         "limits_exceeded": [r["code"] for r in impact["limits_exceeded"]],
         "lost_modules": impact["lost_modules"]}, user,
    )  # fmt: skip
    return sub


@transaction.atomic
def renew(company, *, periods: int = 1, paid: bool = False, user=None) -> Subscription:
    """Продление: период продолжается с конца текущего (или с этого момента, если он истёк) по
    ТЕКУЩЕЙ цене тарифа; цена снимается заново. Бессрочная подписка не продлевается."""
    if not isinstance(periods, int) or isinstance(periods, bool) or not 1 <= periods <= 24:
        raise PlanError("periods_invalid", "periods: от 1 до 24", http.HTTP_400_BAD_REQUEST)
    sub = Subscription.objects.select_for_update(of=("self",)).select_related("plan", "company")
    sub = sub.get(company=company)
    _check_open(sub)
    if sub.plan.billing_type == Plan.LIFETIME:
        raise PlanError("lifetime_not_renewable", "Бессрочная подписка не продлевается")
    now = timezone.now()
    start = max(sub.ends_at, now) if sub.ends_at else now
    end = period_end(sub.plan, start, periods)
    before = {"ends_at": sub.ends_at}
    sub.ends_at, sub.is_free_period, sub.status = end, False, Subscription.ACTIVE
    sub.save()
    # новая запись по ТЕКУЩЕЙ цене тарифа; ранее записанные периоды остаются как были
    _record(sub, sub.plan, SubscriptionPeriod.RENEWAL, start, end, sub.plan.price * periods,
            paid=paid)  # fmt: skip
    with tenant_context(company.pk):
        audit.log(
            "update", sub, user,
            {"ends_at": [str(before["ends_at"]), str(end)], "periods": periods,
             "price": str(sub.plan.price * periods)},
            object_type="billing.subscription", object_id=sub.pk,
        )  # fmt: skip
    events.record(
        events.BillingEvent.SUBSCRIPTION, company.pk, "renew",
        {"ends_at": [str(before["ends_at"]), str(end)], "periods": periods,
         "price": str(sub.plan.price * periods)}, user,
    )  # fmt: skip
    return sub


@transaction.atomic
def mark_paid(company, period_id: int, paid: bool, *, user=None) -> None:
    """Отметка «оплата получена» у периода; отметку можно снять, если ошиблись."""
    period = SubscriptionPeriod.objects.select_for_update().filter(
        pk=period_id, subscription__company=company
    ).first()  # fmt: skip
    if period is None or period.is_free or not period.price:
        raise PlanError("period_not_payable", "Этот период не оплачивается", http.HTTP_404_NOT_FOUND)
    if bool(period.paid_at) == paid:
        return
    period.paid_at = timezone.now() if paid else None
    period.save(update_fields=["paid_at"])
    events.record(
        events.BillingEvent.SUBSCRIPTION, company.pk, "paid" if paid else "unpaid",
        {"price": f"{period.price} {period.currency}", "period": str(period.starts_at.date())},
        user,
    )  # fmt: skip


@transaction.atomic
def set_blocked(company, blocked: bool, *, reason: str, user=None) -> Subscription:
    """Ручная блокировка/возврат компании платформой (T5-A). Причина обязательна и пишется в
    платформенный журнал. Данные компании не затрагиваются: блокируется только доступ."""
    reason = (reason or "").strip() if isinstance(reason, str) else ""
    if not reason:
        raise PlanError("reason_required", "Укажите причину", http.HTTP_400_BAD_REQUEST)
    sub = Subscription.objects.select_for_update().get(company=company)
    was = sub.status == Subscription.BLOCKED
    if was == blocked:
        raise PlanError(
            "already_blocked" if blocked else "not_blocked",
            "Компания уже заблокирована" if blocked else "Компания не заблокирована вручную",
        )
    before = sub.status
    sub.status = (
        Subscription.BLOCKED
        if blocked
        else _status_before_block(company)
    )
    sub.save(update_fields=["status"])
    events.record(
        events.BillingEvent.COMPANY, company.pk, "block" if blocked else "unblock",
        {"status": [before, sub.status], "reason": reason}, user,
    )  # fmt: skip
    return sub


def _status_before_block(company) -> str:
    """Каким был статус до ручной блокировки (по журналу); нет записи - активна."""
    last = (
        events.BillingEvent.objects.filter(
            kind=events.BillingEvent.COMPANY, key=str(company.pk), action="block"
        )
        .order_by("-id")
        .first()
    )
    was = (last.changes.get("status") or [None])[0] if last else None
    return was if was in (Subscription.TRIAL, Subscription.ACTIVE) else Subscription.ACTIVE
