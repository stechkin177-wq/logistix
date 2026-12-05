"""Новые справочники паритета (атрибуты грузов, типы транспорта, категории, подкатегории и единицы
услуг) существующим компаниям.

Самодостаточна: справочники и значения записаны здесь и не зависят от действующего кода
приложения. Идемпотентна: справочник создаётся, только если его нет; значения - только у вновь
созданного справочника (правки и удаления пользователя не затираются). Обратима как noop.
"""

from django.db import migrations

HANDBOOKS = (
    (
        "cargo_attribute",
        "Атрибуты грузов",
        "Грузы и маршруты",
        (
            "Опасный груз (ADR)",
            "Скоропортящийся",
            "Хрупкий",
            "Негабарит",
            "Тяжеловес",
            "Ценный груз",
        ),
    ),
    (
        "transport_type",
        "Типы транспорта",
        "Грузы и маршруты",
        (
            "Тент",
            "Рефрижератор",
            "Изотерм",
            "Контейнеровоз",
            "Бортовой",
            "Цистерна",
            "Самосвал",
            "Автовоз",
        ),
    ),
    (
        "service_category",
        "Категории услуг заказа",
        "Финансы",
        (
            "Перевозка",
            "Погрузка и разгрузка",
            "Простой",
            "Таможенное оформление",
            "Платная дорога",
            "Страхование груза",
            "Прочее",
        ),
    ),
    ("service_subcategory", "Подкатегории услуг заказа", "Финансы", ()),
    ("service_unit", "Единицы измерения услуг", "Финансы", ("усл.", "рейс", "тонна", "км", "час")),
)


def _set_company(connection, company_id):
    """RLS: политика по app.company_id (встроено, без tenant_context приложения)."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT set_config('app.company_id', %s, false)", [str(company_id or "")])


def run_backfill(apps, connection=None):
    """Идемпотентно: повторный запуск ничего не меняет."""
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
                for order, value in enumerate(values, start=1):
                    HandbookValue.objects.create(
                        company_id=company.id,
                        handbook_id=handbook.id,
                        name=value,
                        code="",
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
        ("core", "0043_comments"),
    ]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
