"""Значению «Рефрижератор» справочника «Типы кузова» - код refrigerator (по нему автопарк
определяет технику с холодильной установкой). Идемпотентна: только значения с пустым кодом."""

from django.db import migrations


def _set_company(connection, company_id):
    with connection.cursor() as cursor:
        cursor.execute("SELECT set_config('app.company_id', %s, false)", [str(company_id or "")])


def forwards(apps, schema_editor):
    connection = schema_editor.connection
    Company = apps.get_model("core", "Company")
    HandbookValue = apps.get_model("core", "HandbookValue")
    try:
        for company in Company.objects.all():
            _set_company(connection, company.id)
            HandbookValue.objects.filter(
                company_id=company.id, handbook__code="body_type", name="Рефрижератор", code=""
            ).update(code="refrigerator")
    finally:
        _set_company(connection, None)


class Migration(migrations.Migration):
    dependencies = [("core", "0056_body_type_handbook")]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
