"""Белорусский рубль в справочнике валют существующих компаний. Если BYN уже заведён (в любом
состоянии) - не трогаем. Обратима как noop: на валюту могут ссылаться деньги."""

from django.db import migrations
from django.db.models import Max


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
            handbook = Handbook.objects.filter(company_id=company.id, code="currency").first()
            if handbook is None:
                continue
            values = HandbookValue.objects.filter(handbook_id=handbook.id)
            if values.filter(code__iexact="BYN").exists():
                continue
            HandbookValue.objects.create(
                company_id=company.id, handbook_id=handbook.id, name="Белорусский рубль",
                code="BYN", order=(values.aggregate(m=Max("order"))["m"] or 0) + 1,
                is_initial=False, is_final=False, is_active=True,
            )
    finally:
        _set_company(connection, None)


class Migration(migrations.Migration):
    dependencies = [("core", "0061_full_profit")]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
