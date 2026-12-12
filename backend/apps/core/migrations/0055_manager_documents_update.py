"""Системной роли «Менеджер» - право documents.update (правка текста и атрибутов документа).

documents.delete остаётся только у «Администратора». Идемпотентно: право дописывается лишь
системным ролям с этим названием и только если его там ещё нет; кастомные роли не трогаем.
"""

from django.db import migrations

ROLE = "Менеджер"
CODE = "documents.update"


def run_backfill(apps):
    from apps.core.tenancy import tenant_context

    Company = apps.get_model("core", "Company")
    Role = apps.get_model("core", "Role")
    for company in Company.objects.all():
        with tenant_context(company.id):  # RLS: политика по app.company_id
            for role in Role.objects.filter(company=company, is_system=True, name=ROLE):
                if CODE not in role.permissions:
                    role.permissions = [*role.permissions, CODE]
                    role.save(update_fields=["permissions"])


def forwards(apps, schema_editor):
    run_backfill(apps)


class Migration(migrations.Migration):
    dependencies = [("core", "0054_userinterface_table_hidden")]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
