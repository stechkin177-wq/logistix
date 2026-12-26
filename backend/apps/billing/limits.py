"""Количественные лимиты тарифов (T3).

Значения лимитов - данные тарифа (``Plan.limits``: {код: целое >= 0 | null}); администратор
платформы меняет их без изменения кода. Отсутствие ключа и ``null`` означают «без ограничений».
В коде лишь каталог измеряемых величин: что считается (модель, фильтр, всего или за календарный
месяц). Новый тип ограничения - одна запись каталога; вся остальная система не меняется.

Серверная проверка: при СОЗДАНИИ записи отслеживаемой модели (сигнал ``pre_save``) сверяется
использование компании с лимитом её тарифа. Существующие данные никогда не удаляются: если после
понижения тарифа использование выше нового лимита, блокируется только создание новых объектов;
после повышения тарифа ограничение снимается само (лимит читается из тарифа в момент проверки).
Нет подписки - проверка пропускается (доступ закрывает шлюз подписки). Массовые вставки
``bulk_create`` сигналов не вызывают и лимитом не проверяются.
"""

from __future__ import annotations

from django.apps import apps as django_apps
from django.db import connection
from django.db.models.signals import post_save, pre_save
from django.utils import timezone

TOTAL = "total"
MONTH = "month"

# enforced=False: тип объявлен (можно задать значение в тарифе), но измерять пока нечего
# (модуль появится позже), поэтому лимит не применяется.
LIMITS = [
    {"code": "max_users", "name": "Сотрудники", "unit": "чел.", "model": "core.Membership",
     "filter": {"is_active": True}, "scope": TOTAL},
    {"code": "max_vehicles", "name": "Техника", "unit": "ед.", "model": "fleet.Vehicle",
     "scope": TOTAL},
    # единица техники = сцепка (тягач и полуприцеп) или один грузовик: «тяговая единица» (тягач,
    # грузовик, прочее самоходное) и прицеп считаются раздельно; смена типа существующей техники
    # тоже проверяется (иначе прицеп можно было бы переделать во второй тягач)
    {"code": "max_power_units", "name": "Тягачи и грузовики", "unit": "ед.",
     "model": "fleet.Vehicle", "filter_in": {"kind": ["tractor", "truck", "other"]},
     "scope": TOTAL, "check_updates": True},
    {"code": "max_trailers", "name": "Прицепы и полуприцепы", "unit": "ед.",
     "model": "fleet.Vehicle", "filter": {"kind": "trailer"}, "scope": TOTAL,
     "check_updates": True},
    {"code": "max_drivers", "name": "Водители", "unit": "чел.", "model": "drivers.Driver",
     "scope": TOTAL},
    {"code": "max_clients", "name": "Клиенты", "unit": "шт.", "model": "forwarding.Client",
     "scope": TOTAL},
    {"code": "max_carriers", "name": "Перевозчики", "unit": "шт.", "model": "forwarding.Carrier",
     "scope": TOTAL},
    {"code": "max_orders_per_month", "name": "Заказы в месяц", "unit": "шт.",
     "model": "forwarding.Order", "scope": MONTH, "date_field": "created_at"},
    {"code": "max_trips_per_month", "name": "Рейсы в месяц", "unit": "шт.",
     "model": "forwarding.Trip", "scope": MONTH, "date_field": "created_at"},
    {"code": "max_documents_per_month", "name": "Документы в месяц", "unit": "шт.",
     "model": "documents.IssuedDocument", "scope": MONTH, "date_field": "created_at"},
    {"code": "max_ocr_per_month", "name": "Распознавания документов в месяц", "unit": "шт.",
     "model": "ocr.ScannedDocument", "scope": MONTH, "date_field": "created_at",
     "spent": True},  # распознано - израсходовано: удаление документа расход не возвращает
]  # fmt: skip

BY_CODE = {spec["code"]: spec for spec in LIMITS}


class LimitError(ValueError):
    """Недопустимое значение лимита тарифа."""


def normalize(limits) -> dict:
    """Проверяет ``Plan.limits``: известные коды, значения - целые >= 0 или None (без лимита)."""
    if not isinstance(limits, dict):
        raise LimitError("limits: ожидается объект {код: число | null}")
    out = {}
    for code, value in limits.items():
        if code not in BY_CODE:
            raise LimitError(f"{code}: неизвестный лимит")
        if value is not None and (
            isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 10**9
        ):
            raise LimitError(f"{code}: целое число от 0 до 1000000000 или null (без ограничений)")
        out[code] = value
    return out


def plan_limit(plan, code: str) -> int | None:
    """Лимит тарифа по параметру; None - без ограничений (нет ключа или null)."""
    if code not in BY_CODE:
        raise ValueError(f"Неизвестный лимит: {code!r}")
    return (plan.limits or {}).get(code)


def _month_start(company_id: int):
    from zoneinfo import ZoneInfo

    from apps.core.models import Company

    tz = ZoneInfo(Company.objects.values_list("timezone", flat=True).get(pk=company_id))
    now = timezone.now().astimezone(tz)
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def usage(company_id: int, code: str) -> int | None:
    """Текущее использование компанией (None - величина пока не измеряется)."""
    from apps.core.tenancy import tenant_context

    spec = BY_CODE[code]
    if spec.get("enforced", True) is False:
        return None
    model = django_apps.get_model(spec["model"])
    with tenant_context(company_id):
        qs = model._base_manager.filter(company_id=company_id, **spec.get("filter", {}))
        for key, values in spec.get("filter_in", {}).items():
            qs = qs.filter(**{f"{key}__in": values})
        if any(f.name == "deleted_at" for f in model._meta.get_fields()):
            qs = qs.filter(deleted_at__isnull=True)  # удалённое в корзину в счёт не идёт
        if spec["scope"] == MONTH:
            qs = qs.filter(**{f"{spec['date_field']}__gte": _month_start(company_id)})
        count = qs.count()
    if spec.get("spent"):
        from .models import MonthlyUsage

        row = MonthlyUsage.objects.filter(
            company_id=company_id, code=code, month=_month_start(company_id).date()
        )
        count = max(count, row.values_list("used", flat=True).first() or 0)
    return count


def _spend(company_id: int, code: str) -> None:
    """Плюс один к расходу месяца (первая запись начинается с уже имеющихся документов)."""
    from django.db.models import F

    from .models import MonthlyUsage

    have = usage(company_id, code) or 0
    row, created = MonthlyUsage.objects.get_or_create(
        company_id=company_id, code=code, month=_month_start(company_id).date(),
        defaults={"used": max(1, have)},
    )  # fmt: skip
    if not created:
        MonthlyUsage.objects.filter(pk=row.pk).update(used=F("used") + 1)


def check(company_id: int, code: str, adding: int = 1, *, restore: bool = False) -> None:
    """Бросает LimitExceeded, если создание ``adding`` объектов превысит лимит тарифа компании.

    Лимит не задан (None) - без проверки. Нет подписки - проверка пропускается. Внутри транзакции
    строка компании блокируется, поэтому два одновременных запроса не пройдут оба.
    """
    from apps.core.models import Company

    from .services import LimitExceeded, get_subscription

    spec = BY_CODE.get(code)
    if spec is None:
        raise ValueError(f"Неизвестный лимит: {code!r}")
    if spec.get("enforced", True) is False:
        return
    sub = get_subscription(company_id)
    if sub is None:
        return
    limit = plan_limit(sub.plan, code)
    if limit is None:
        return
    if connection.in_atomic_block:
        Company.objects.select_for_update().filter(pk=company_id).first()
    used = usage(company_id, code)
    if used + adding > limit:
        what = spec["name"].lower()
        detail = (
            f"Восстановление невозможно: достигнут лимит тарифа ({what} - {limit}). "
            "Освободите место или перейдите на тариф с большим лимитом."
            if restore
            else f"Достигнут лимит тарифа: {what} - {limit}"
        )
        raise LimitExceeded(
            {
                "detail": detail,
                "action": "restore" if restore else "create",
                "code": "limit_exceeded",
                "limit_code": code,
                "limit": limit,
                "usage": used,
            }
        )


OK, NEAR, REACHED, EXCEEDED = "ok", "near", "reached", "exceeded"


def state_of(limit, used, warn_percent) -> str:
    """ok / near (приближается: от порога warn_percent) / reached (достигнут, новое создавать
    нельзя) / exceeded (использование выше лимита после понижения тарифа; данные сохраняются)."""
    if limit is None or used is None:
        return OK
    if used > limit:
        return EXCEEDED
    if used >= limit:
        return REACHED
    if warn_percent and limit > 0 and used * 100 >= limit * warn_percent:
        return NEAR
    return OK


def company_usage(company_id: int) -> list[dict]:
    """Использование и лимиты компании по всем типам (для интерфейса и предупреждений)."""
    from .services import get_subscription

    sub = get_subscription(company_id)
    warn = sub.plan.limit_warn_percent if sub else 0
    rows = []
    for spec in LIMITS:
        limit = plan_limit(sub.plan, spec["code"]) if sub else None
        used = usage(company_id, spec["code"])
        rows.append(
            {
                "code": spec["code"],
                "name": spec["name"],
                "unit": spec["unit"],
                "scope": spec.get("scope", TOTAL),
                "limit": limit,
                "usage": used,
                "enforced": spec.get("enforced", True),
                "exceeded": limit is not None and used is not None and used > limit,
                "state": state_of(limit, used, warn),
            }
        )
    return rows


def _matches(spec: dict, obj) -> bool:
    """Учитывает ли данный лимит объект (равенство полей filter и вхождение в списки filter_in)."""
    return all(getattr(obj, k, None) == v for k, v in spec.get("filter", {}).items()) and all(
        getattr(obj, k, None) in values for k, values in spec.get("filter_in", {}).items()
    )


def _codes_for(instance) -> list[dict]:
    """Лимиты каталога, которые учитывают данный объект (по модели и фильтрам)."""
    label = instance._meta.label
    return [
        spec
        for spec in LIMITS
        if spec.get("enforced", True) is not False
        and spec["model"] == label
        and _matches(spec, instance)
    ]


def check_restore(instance) -> None:
    """Восстановление из корзины проверяется по лимитам так же, как создание.

    Иначе лимит обходился бы «удалить в корзину и вернуть». Объект месячного лимита, созданный
    в прошлых месяцах, в текущий месяц не попадает и лимит не занимает. Просмотр корзины не
    ограничивается. Нет подписки - проверка пропускается.
    """
    company_id = getattr(instance, "company_id", None)
    if company_id is None:
        return
    for spec in _codes_for(instance):
        if spec["scope"] == MONTH:
            created = getattr(instance, spec["date_field"], None)
            if created is not None and created < _month_start(company_id):
                continue
        check(company_id, spec["code"], restore=True)


def _handler(spec: dict):
    code = spec["code"]

    def on_pre_save(sender, instance, raw=False, **kwargs):
        if raw or getattr(instance, "company_id", None) is None or not _matches(spec, instance):
            return
        if not instance._state.adding:
            # правка существующего: проверяется только если лимит этого просит (check_updates)
            # и объект ДО правки лимитом не учитывался (например прицеп переделан в тягач)
            if not spec.get("check_updates"):
                return
            old = sender._base_manager.filter(pk=instance.pk).first()
            if old is None or _matches(spec, old):
                return
        check(instance.company_id, code)

    return on_pre_save


def connect_signals() -> None:
    """Подключает серверную проверку создания к моделям каталога (идемпотентно)."""
    for spec in LIMITS:
        if spec.get("enforced", True) is False:
            continue
        model = django_apps.get_model(spec["model"])
        pre_save.connect(
            _handler(spec),
            sender=model,
            weak=False,
            dispatch_uid=f"limit:{spec['code']}",
        )
        if spec.get("spent"):

            def on_created(sender, instance, created, raw=False, code=spec["code"], **kwargs):
                if created and not raw and instance.company_id:
                    _spend(instance.company_id, code)

            post_save.connect(
                on_created, sender=model, weak=False, dispatch_uid=f"spend:{spec['code']}"
            )
