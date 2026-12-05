"""Данные: все существующие шаблоны становятся HTML-шаблонами.

Для каждой компании (в её контексте RLS) каждому шаблону записывается стартовый HTML его
вида и языка и создаётся версия-снимок N+1 (она становится текущей). Прежние docx-версии
остаются как устаревшие - по ним по-прежнему скачиваются уже выданные документы.
Идемпотентно: шаблон, у которого текущая версия уже HTML, не трогается. Откат - no-op.
"""

from django.db import migrations
from django.db.models import Max


def run(apps, schema_editor=None):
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
    for company_id in Company.objects.values_list("id", flat=True).order_by("id"):
        with tenant_context(company_id):
            for template in Template.objects.filter(company_id=company_id).order_by("id"):
                current = (
                    Version.objects.filter(pk=template.current_version_id).only("format").first()
                )
                if current is not None and current.format == "html":
                    continue
                content = starter_content(template.kind, template.language)
                for field in CONTENT_FIELDS:
                    setattr(template, field, content[field])
                apply_page(template, content["page"])
                snapshot = make_snapshot(content_of(template), [])
                last = Version.objects.filter(template=template).aggregate(m=Max("number"))["m"]
                version = Version.objects.create(
                    company_id=company_id,
                    template=template,
                    number=(last or 0) + 1,
                    format="html",
                    snapshot=snapshot,
                    sha256=snapshot_sha256(snapshot),
                    is_starter=True,
                    summary="Переход на HTML-шаблон: стартовое содержимое",
                )
                template.current_version = version
                template.save()


def forwards(apps, schema_editor):
    run(apps, schema_editor)


class Migration(migrations.Migration):
    dependencies = [
        ("documents", "0005_html_templates"),
    ]

    operations = [
        migrations.RunPython(forwards, migrations.RunPython.noop),
    ]
