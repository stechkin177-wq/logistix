"""Тарифы: модуль notifications (центр уведомлений, Telegram) для тарифов Бизнес и Одиночка.

Самодостаточна, идемпотентна. Изменённые тарифы помечаются в options
(``_added_by_billing_0011``); откат убирает модуль и метку ТОЛЬКО у них. Состав тарифов
платформа правит в админке.
"""

from django.db import migrations

MARK = "_added_by_billing_0011"
CODES = ["business", "solo"]


def forwards(apps, schema_editor):
    Plan = apps.get_model("billing", "Plan")
    for plan in Plan.objects.filter(code__in=CODES):
        modules = list(plan.modules or [])
        if "notifications" not in modules:
            plan.modules = [*modules, "notifications"]
            plan.options = {**(plan.options or {}), MARK: True}
            plan.save(update_fields=["modules", "options"])


def backwards(apps, schema_editor):
    Plan = apps.get_model("billing", "Plan")
    for plan in Plan.objects.all():
        options = dict(plan.options or {})
        if options.pop(MARK, None):
            plan.modules = [m for m in (plan.modules or []) if m != "notifications"]
            plan.options = options
            plan.save(update_fields=["modules", "options"])


class Migration(migrations.Migration):
    dependencies = [("billing", "0010_platform_role")]
    operations = [migrations.RunPython(forwards, backwards)]
