from django.db import migrations


def refresh_cmr(apps, schema_editor):
    """Стартовый шаблон CMR: отправитель и получатель - из груза. Шаблон, который компания
    правила сама, не трогаем; у стартового прежняя версия остаётся в истории."""
    from apps.core.tenancy import tenant_context
    from apps.documents.snapshots import (
        CONTENT_FIELDS,
        apply_page,
        content_of,
        make_snapshot,
        snapshot_sha256,
    )
    from apps.documents.starters import starter_content

    Company = apps.get_model("core", "Company")
    Template = apps.get_model("documents", "DocumentTemplate")
    Version = apps.get_model("documents", "DocumentTemplateVersion")
    for company in Company.objects.order_by("id"):
        with tenant_context(company.id):
            for template in Template.objects.filter(company_id=company.id, kind="cmr"):
                current = template.current_version
                if current is None or not current.is_starter or current.format != "html":
                    continue
                if (current.snapshot or {}).get("body_html") != template.body_html:
                    continue  # есть несохранённая правка компании
                content = starter_content("cmr", template.language)
                if content["body_html"] == template.body_html:
                    continue
                for field in CONTENT_FIELDS:
                    setattr(template, field, content[field])
                apply_page(template, content["page"])
                snapshot = make_snapshot(content_of(template), [])
                last = Version.objects.filter(template=template).order_by("-number").first()
                template.current_version = Version.objects.create(
                    company_id=company.id,
                    template=template,
                    number=last.number + 1,
                    format="html",
                    snapshot=snapshot,
                    sha256=snapshot_sha256(snapshot),
                    is_starter=True,
                    summary="Отправитель и получатель - из груза",
                )
                template.save()


class Migration(migrations.Migration):
    dependencies = [
        ("documents", "0008_issued_document_editing"),
        ("core", "0068_company_deleted"),
    ]

    operations = [migrations.RunPython(refresh_cmr, migrations.RunPython.noop)]
