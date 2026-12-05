"""Справочники карточки клиента и перевозчика (блок C паритета): виды деятельности, регионы работы,
допуски, банки, виды и статусы документов контрагента.

Самодостаточна и идемпотентна: справочник создаётся, только если его нет; значения - только у
вновь созданного справочника (правки пользователя не затираются). Обратима как noop.
"""

from django.db import migrations

HANDBOOKS = (
    (
        "activity_kind",
        "Виды деятельности",
        "Контрагенты",
        (
            ("Производство", ""),
            ("Торговля", ""),
            ("Сельское хозяйство", ""),
            ("Транспорт и логистика", ""),
            ("Строительство", ""),
            ("Добыча и переработка", ""),
            ("Услуги", ""),
        ),
    ),
    (
        "work_region",
        "Регионы работы перевозчиков",
        "Контрагенты",
        (
            ("Казахстан", ""),
            ("Россия", ""),
            ("Центральная Азия", ""),
            ("Китай", ""),
            ("Европа", ""),
            ("Турция и Закавказье", ""),
        ),
    ),
    (
        "carrier_permit",
        "Допуски перевозчиков",
        "Контрагенты",
        (
            ("ADR (опасные грузы)", ""),
            ("TIR", ""),
            ("ЕКМТ", ""),
            ("Рефрижераторные перевозки", ""),
            ("Негабарит", ""),
        ),
    ),
    (
        "bank",
        "Банки",
        "Контрагенты",
        (
            ("Halyk Bank", ""),
            ("Kaspi Bank", ""),
            ("ForteBank", ""),
            ("Bereke Bank", ""),
            ("Jusan Bank", ""),
            ("Eurasian Bank", ""),
            ("Bank CenterCredit", ""),
        ),
    ),
    (
        "transport_group",
        "Транспортные группы",
        "Грузы и маршруты",
        (
            ("Тягач", ""),
            ("Полуприцеп", ""),
            ("Грузовик", ""),
            ("Прицеп", ""),
            ("Фургон", ""),
        ),
    ),
    (
        "party_document_kind",
        "Виды документов контрагента",
        "Контрагенты",
        (
            ("Договор", "contract"),
            ("Дополнительное соглашение", "supplement"),
            ("Приложение / спецификация", ""),
            ("Акт сверки", ""),
            ("Скан / прочее", ""),
        ),
    ),
    (
        "document_status",
        "Статусы документов контрагента",
        "Контрагенты",
        (
            ("Черновик", "draft"),
            ("На подписании", ""),
            ("Подписан", ""),
            ("Расторгнут", ""),
        ),
    ),
)


def _set_company(connection, company_id):
    """RLS: политика по app.company_id (встроено, без tenant_context приложения)."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT set_config('app.company_id', %s, false)", [str(company_id or "")])


def run_backfill(apps, connection=None):
    if connection is None:
        from django.db import connection
    Company = apps.get_model("core", "Company")
    Handbook = apps.get_model("core", "Handbook")
    HandbookValue = apps.get_model("core", "HandbookValue")
    try:
        for company in Company.objects.all():
            _set_company(connection, company.id)
            for code, name, group, values in HANDBOOKS:
                handbook, created = Handbook.objects.get_or_create(
                    company_id=company.id, code=code, defaults={"name": name, "group": group}
                )
                if not created:
                    continue
                for order, (value, value_code) in enumerate(values, start=1):
                    HandbookValue.objects.create(
                        company_id=company.id,
                        handbook_id=handbook.id,
                        name=value,
                        code=value_code,
                        order=order,
                        is_initial=False,
                        is_final=False,
                        is_active=True,
                    )
    finally:
        _set_company(connection, None)


def forwards(apps, schema_editor):
    run_backfill(apps, schema_editor.connection)


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0044_parity_handbooks"),
    ]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
