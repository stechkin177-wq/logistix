"""Справочники блока D паритета: единицы и правила разбивки счёта, типы оплаты, способы выгрузки,
должности сотрудников и контактных лиц; группы как в TransPRO (Транспорт, Регионы, Разрешения);
«Статусы документов» становятся статусным справочником (начальный и конечный статусы).

Самодостаточна и идемпотентна: справочник создаётся, только если его нет; значения - только у
вновь созданного справочника (правки пользователя не затираются). Переименования и перенос в
группу выполняются, только если название ещё прежнее по умолчанию. Обратима как noop.
"""

from django.db import migrations

HANDBOOKS = (
    (
        "invoice_unit",
        "Единицы в строке счёта",
        "Финансы",
        (("усл.", ""), ("рейс", ""), ("тонна", ""), ("час", "")),
    ),
    (
        "invoice_split_rule",
        "Правила разбивки счёта",
        "Финансы",
        (("30% / 70%", "30_70"), ("50% / 50%", "50_50"), ("70% / 30%", "70_30")),
    ),
    (
        "invoice_default_line",
        "Строки счёта по умолчанию",
        "Финансы",
        (("Транспортно-экспедиционные услуги", ""),),
    ),
    (
        "payment_type",
        "Типы оплаты",
        "Финансы",
        (("Банковский перевод", ""), ("Наличные", ""), ("Взаимозачёт", "")),
    ),
    (
        "unloading_method",
        "Способы выгрузки",
        "Грузы и маршруты",
        (("Боковая", ""), ("Задняя", ""), ("Верхняя", "")),
    ),
    (
        "contact_position",
        "Должности контактных лиц",
        "Контрагенты",
        (
            ("Директор", ""),
            ("Главный бухгалтер", ""),
            ("Менеджер по закупкам", ""),
            ("Логист", ""),
        ),
    ),
    ("employee_position", "Должности сотрудников", "Контрагенты", ()),
)

# (код справочника, прежнее название, новое название, новая группа)
RENAMES = (
    ("work_region", "Регионы работы перевозчиков", "Регионы", "Грузы и маршруты"),
    ("carrier_permit", "Допуски перевозчиков", "Разрешения", "Транспорт"),
    ("transport_type", "Типы транспорта", "Типы транспорта", "Транспорт"),
    ("transport_group", "Транспортные группы", "Транспортные группы", "Транспорт"),
    ("document_status", "Статусы документов контрагента", "Статусы документов", "Контрагенты"),
    ("service_subcategory", "Подкатегории услуг заказа", "Подкатегории расходов", "Финансы"),
    ("service_unit", "Единицы измерения услуг", "Единицы услуг заказа", "Финансы"),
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
                    )
            for code, old_name, new_name, group in RENAMES:
                Handbook.objects.filter(company_id=company.id, code=code, name=old_name).update(
                    name=new_name, group=group
                )
            # «Статусы документов»: чёрновик - начальный, «Расторгнут» - конечный
            docs = HandbookValue.objects.filter(
                company_id=company.id, handbook__code="document_status"
            )
            if docs.filter(is_initial=True).count() == 0:
                first = docs.filter(code="draft").first() or docs.order_by("order", "id").first()
                if first is not None:
                    first.is_initial = True
                    first.save(update_fields=["is_initial"])
            if docs.filter(is_final=True).count() == 0:
                last = docs.filter(name="Расторгнут").first()
                if last is not None:
                    last.is_final = True
                    last.save(update_fields=["is_final"])
    finally:
        _set_company(connection, None)


def forwards(apps, schema_editor):
    run_backfill(apps, schema_editor.connection)


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0046_membership_profile_interface"),
    ]

    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
