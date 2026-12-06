"""Помощники тестов: выдать компании доступ к модулям и функциям через её тариф."""

from __future__ import annotations

from apps.core.module_services import enabled_module_codes, set_company_modules

from .models import Plan
from .services import get_subscription


def grant_plan_access(company, modules=(), features=()):
    """Добавляет модули в тариф и включает их у компании; булевы функции - в тариф.

    Тариф общий для тестов в рамках транзакции теста (откатывается вместе с ней)."""
    plan = get_subscription(company.id).plan
    merged = list(dict.fromkeys([*plan.modules, *modules]))
    Plan.objects.filter(pk=plan.pk).update(
        modules=merged, features={**plan.features, **{code: True for code in features}}
    )
    enabled = list(dict.fromkeys([*enabled_module_codes(company.id), *modules]))
    set_company_modules(company, enabled)
