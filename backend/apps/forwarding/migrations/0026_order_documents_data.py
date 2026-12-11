"""Данные документов заказа: виды и статусы в справочниках, строки для уже выданных документов."""

from django.db import migrations, models

NEW_KINDS = ["Счёт", "Акт выполненных работ", "Договор-заявка", "Заявка заказчика", "CMR", "Письмо на бланке"]
NEW_STATUSES = ["Отправлен"]


def add_handbook_values(apps, schema_editor):
    """Виды и статусы документов заказа (как в TransPRO) - существующим компаниям; правки не затираем."""
    Company = apps.get_model("core", "Company")
    Handbook = apps.get_model("core", "Handbook")
    Value = apps.get_model("core", "HandbookValue")
    from apps.core.tenancy import tenant_context

    for company in Company.objects.all():
        with tenant_context(company.id):
            for code, names, before in (
                ("party_document_kind", NEW_KINDS, "Скан / прочее"),
                ("document_status", NEW_STATUSES, "Расторгнут"),
            ):
                handbook = Handbook.objects.filter(company=company, code=code).first()
                if handbook is None:
                    continue
                values = list(Value.objects.filter(handbook=handbook).order_by("order", "id"))
                have = {v.name for v in values}
                missing = [n for n in names if n not in have]
                if not missing:
                    continue
                anchor = next((v for v in values if v.name == before), None)
                top = max((v.order for v in values), default=0)
                start = (anchor.order if anchor is not None else top + 1)
                if anchor is not None:  # новые значения встают перед «Скан / прочее» / «Расторгнут»
                    Value.objects.filter(handbook=handbook, order__gte=start).update(
                        order=models.F("order") + len(missing)
                    )
                for offset, name in enumerate(missing):
                    Value.objects.create(
                        company=company, handbook=handbook, name=name, order=start + offset
                    )


def adopt_issued_documents(apps, schema_editor):
    """Выданные документы с заказом (прежняя кнопка «Заявка клиента», печатные формы счетов) получают
    строку во вкладке «Документы» заказа: иначе после обновления они пропали бы из списка."""
    Company = apps.get_model("core", "Company")
    Issued = apps.get_model("documents", "IssuedDocument")
    Contract = apps.get_model("forwarding", "Contract")
    Value = apps.get_model("core", "HandbookValue")
    from apps.core.tenancy import tenant_context

    for company in Company.objects.all():
        with tenant_context(company.id):
            draft = Value.objects.filter(
                company=company, handbook__code="document_status", code="draft", is_active=True
            ).first()
            have = set(
                Contract.objects.filter(company=company, document__isnull=False).values_list(
                    "document_id", flat=True
                )
            )
            taken = set(
                Contract.objects.filter(
                    company=company, client__isnull=False, deleted_at__isnull=True
                ).values_list("client_id", "number")
            )
            docs = (
                Issued.objects.filter(company=company, order__isnull=False)
                .select_related("order", "template_version__template")
                .order_by("id")
            )
            for doc in docs:
                if doc.pk in have:
                    continue
                client_id = doc.client_id or doc.order.client_id
                number = doc.number if (client_id, doc.number) not in taken else ""
                if number:
                    taken.add((client_id, number))
                Contract.objects.create(
                    company=company,
                    client_id=client_id,
                    order_id=doc.order_id,
                    kind="other",
                    number=number,
                    date=doc.issue_date,
                    title=doc.title,
                    template_id=doc.template_version.template_id,
                    document=doc,
                    status=draft,
                    created_by_id=doc.created_by_id,
                    deleted_at=doc.deleted_at,
                )


class Migration(migrations.Migration):
    dependencies = [
        ("forwarding", "0025_contract_order_documents"),
    ]

    operations = [
        migrations.RunPython(add_handbook_values, migrations.RunPython.noop),
        migrations.RunPython(adopt_issued_documents, migrations.RunPython.noop),
    ]
