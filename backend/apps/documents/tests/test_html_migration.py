"""Миграция данных 0006: существующие docx-шаблоны компаний получают HTML-версию."""

import hashlib
import importlib

import pytest
from django.apps import apps as django_apps

from apps.core.tenancy import tenant_context
from apps.documents.models import DocumentTemplate, DocumentTemplateVersion
from apps.documents.snapshots import snapshot_sha256
from apps.documents.starter import starter_bytes
from apps.documents.starters import starter_content

pytestmark = pytest.mark.django_db

MIGRATION = importlib.import_module("apps.documents.migrations.0006_html_templates_data")


def legacy_company(company):
    """Компания в состоянии «до перехода»: шаблоны с текущей docx-версией и пустым HTML."""
    with tenant_context(company.id):
        DocumentTemplate.objects.update(current_version=None)
        DocumentTemplateVersion.objects.all().delete()
        DocumentTemplate.objects.filter(kind="reconcile_act").delete()  # его до перехода не было
        for template in DocumentTemplate.objects.all():
            data = starter_bytes(template.kind)
            version = DocumentTemplateVersion.objects.create(
                template=template, number=1, format="docx", content=data,
                sha256=hashlib.sha256(data).hexdigest(), is_starter=True,
            )  # fmt: skip
            template.current_version = version
            template.body_html = template.header_html = template.footer_html = template.css = ""
            template.save()
        kk = DocumentTemplate.objects.create(kind="letter", language="kk", name="Хат")
        data = starter_bytes("letter")
        kk.current_version = DocumentTemplateVersion.objects.create(
            template=kk, number=1, format="docx", content=data, sha256="0" * 64
        )
        kk.save()
    return company


def test_migration_converts_each_template_once(company, make_company):
    legacy_company(company)
    other = legacy_company(make_company("Вторая")[0])
    MIGRATION.run(django_apps)
    MIGRATION.run(django_apps)  # идемпотентно
    for co in (company, other):
        with tenant_context(co.id):
            templates = list(DocumentTemplate.objects.select_related("current_version"))
            assert len(templates) == 8
            for t in templates:
                versions = list(t.versions.order_by("number"))
                assert [v.format for v in versions] == ["docx", "html"]  # docx осталась
                current = t.current_version
                assert current.number == 2 and current.is_starter
                expected = starter_content(t.kind, t.language)
                assert t.body_html == expected["body_html"] == current.snapshot["body_html"]
                assert t.css == expected["css"] and current.snapshot["seals"] == []
                assert current.sha256 == snapshot_sha256(current.snapshot)
            kk = DocumentTemplate.objects.get(language="kk")
            assert "Шығ. №" in kk.body_html  # казахский стартовый


def test_migration_skips_templates_already_html(company):
    with tenant_context(company.id):
        before = DocumentTemplateVersion.objects.count()
    MIGRATION.run(django_apps)
    with tenant_context(company.id):
        assert DocumentTemplateVersion.objects.count() == before
