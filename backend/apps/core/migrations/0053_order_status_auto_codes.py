"""Системные коды статусов заказа «В работе» (in_progress) и «В пути» (in_transit).

Их читает автосмена статуса заказа от рейсов. Код назначается существующим компаниям только
однозначно: у значения order_status пустой код, точное название стандартного статуса, ровно
одно такое значение, признаки is_initial/is_final сняты, код ещё не занят. Остальное
(переименовано и т.п.) остаётся без кода: автосмена для такого статуса не выполняется, код можно
назначить командой assign_system_status_code. Миграция самодостаточна; обратима как noop.
"""

from django.db import migrations

HANDBOOK = "order_status"
SPECS = (("В работе", "in_progress"), ("В пути", "in_transit"))


def _set_company(connection, company_id):
    """RLS: политика по app.company_id (встроено, без tenant_context приложения)."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT set_config('app.company_id', %s, false)", [str(company_id or "")])


def forwards(apps, schema_editor):
    connection = schema_editor.connection
    Company = apps.get_model("core", "Company")
    HandbookValue = apps.get_model("core", "HandbookValue")
    try:
        for company in Company.objects.all():
            _set_company(connection, company.id)
            rows = list(
                HandbookValue.objects.filter(company_id=company.id, handbook__code=HANDBOOK).values(
                    "id", "name", "code", "is_initial", "is_final"
                )
            )
            for name, code in SPECS:
                if any(r["code"] == code for r in rows):
                    continue
                exact = [r for r in rows if r["name"] == name]
                if len(exact) != 1:
                    continue
                row = exact[0]
                if row["code"] or row["is_initial"] or row["is_final"]:
                    continue
                HandbookValue.objects.filter(pk=row["id"], code="").update(code=code)
    finally:
        _set_company(connection, None)


class Migration(migrations.Migration):
    dependencies = [("core", "0052_userinterface_setup_dismissed")]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
