"""Модуль messenger («Мессенджер»): отдельная строка каталога модулей.

Платформенная таблица (без RLS). Миграция самодостаточна (код приложения не импортируется),
идемпотентна (update_or_create по code) и обратима. Существующим тарифам и компаниям модуль
НЕ добавляется: админ платформы включает его в состав тарифа, компания - у себя
(company.manage_modules).
"""

from django.db import migrations

MESSENGER = {
    "code": "messenger",
    "name": "Мессенджер",
    "description": "Внутренние переписки сотрудников: личные и групповые разговоры",
    "sort": 120,
    "is_core": False,
    "requires": ["core"],
    "enhances": ["notifications"],
    "status": "beta",
}


def seed(apps, schema_editor):
    Module = apps.get_model("core", "Module")
    Module.objects.update_or_create(code=MESSENGER["code"], defaults=MESSENGER)


def unseed(apps, schema_editor):
    Module = apps.get_model("core", "Module")
    Module.objects.filter(code=MESSENGER["code"]).delete()


class Migration(migrations.Migration):
    dependencies = [("core", "0049_messenger_knowledge_permissions")]
    operations = [migrations.RunPython(seed, unseed)]
