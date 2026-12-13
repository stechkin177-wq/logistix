"""Справочник «Типы кузова» (крытая, тент, рефрижератор, изотерм, открытая, любая).

Идемпотентна: справочник создаётся, только если его нет; значения - только у вновь созданного
(правки пользователя не затираются). Обратима как noop.
"""

from django.db import migrations

CODE = "body_type"
NAME = "Типы кузова"
GROUP = "Транспорт"
VALUES = ("Крытая", "Тент", "Рефрижератор", "Изотерм", "Открытая", "Любая")


def _set_company(connection, company_id):
    with connection.cursor() as cursor:
        cursor.execute("SELECT set_config('app.company_id', %s, false)", [str(company_id or "")])


def forwards(apps, schema_editor):
    connection = schema_editor.connection
    Company = apps.get_model("core", "Company")
    Handbook = apps.get_model("core", "Handbook")
    HandbookValue = apps.get_model("core", "HandbookValue")
    try:
        for company in Company.objects.all():
            _set_company(connection, company.id)
            handbook, created = Handbook.objects.get_or_create(
                company_id=company.id, code=CODE, defaults={"name": NAME, "group": GROUP}
            )
            if not created:
                continue
            for order, name in enumerate(VALUES, start=1):
                HandbookValue.objects.create(
                    company_id=company.id, handbook_id=handbook.id, name=name, code="",
                    order=order, is_initial=False, is_final=False, is_active=True,
                )
    finally:
        _set_company(connection, None)


class Migration(migrations.Migration):
    dependencies = [("core", "0055_manager_documents_update")]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
