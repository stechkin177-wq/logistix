"""Единый термин «заказы»: справочник «Статусы заявок» переименован в «Статусы заказов».

Идемпотентно: переименовывает только справочник со старым названием по умолчанию
(если компания его переименовала сама - не трогает).
"""

from django.db import migrations

OLD = "Статусы заявок"
NEW = "Статусы заказов"


def rename(apps, old, new):
    Company = apps.get_model("core", "Company")
    Handbook = apps.get_model("core", "Handbook")
    from apps.core.tenancy import tenant_context

    for company in Company.objects.all():
        with tenant_context(company.id):  # RLS: политика по app.company_id
            Handbook.objects.filter(company=company, code="order_status", name=old).update(name=new)


def forwards(apps, schema_editor):
    rename(apps, OLD, NEW)


def backwards(apps, schema_editor):
    rename(apps, NEW, OLD)


class Migration(migrations.Migration):
    dependencies = [("core", "0050_messenger_module")]
    operations = [migrations.RunPython(forwards, backwards)]
