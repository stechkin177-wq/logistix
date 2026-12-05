"""Загрузить шаблоны, перенесённые из TransPRO (apps/documents/imports/transpro/*.json).

    python manage.py import_transpro_templates              # проверка без записи
    python manage.py import_transpro_templates --apply      # записать
    python manage.py import_transpro_templates --apply --company 3

В каждой компании обновляется шаблон по умолчанию (русский) каждого вида: его прежнее
содержимое остаётся в истории версий, новое пишется отдельной версией.
"""

import json
from pathlib import Path

from django.core.management.base import BaseCommand

from apps.core.models import Company
from apps.core.tenancy import tenant_context
from apps.documents import editing
from apps.documents.models import DocumentTemplate

SOURCE = Path(__file__).resolve().parents[2] / "imports" / "transpro"


class Command(BaseCommand):
    help = "Загрузить шаблоны TransPRO в шаблоны документов компаний"

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true", help="записать изменения")
        parser.add_argument("--company", type=int, help="только эта компания (id)")

    def handle(self, *args, **opts):
        files = {p.stem: json.loads(p.read_text()) for p in sorted(SOURCE.glob("*.json"))}
        companies = Company.objects.order_by("id")
        if opts["company"]:
            companies = companies.filter(pk=opts["company"])
        for company in companies:
            with tenant_context(company.pk):
                for kind, src in files.items():
                    template = DocumentTemplate.objects.filter(
                        kind=kind, language="ru", is_active=True, hidden_at__isnull=True
                    ).first()
                    if template is None:
                        self.stdout.write(f"{company.pk} {kind}: нет шаблона по умолчанию, пропуск")
                        continue
                    if not opts["apply"]:
                        self.stdout.write(f"{company.pk} {kind}: «{template.name}» будет обновлён")
                        continue
                    fields = ("body_html", "header_html", "footer_html", "css", "page")
                    data = editing.clean_content({k: src[k] for k in fields})
                    editing.update_template(template, data, None)
                    self.stdout.write(f"{company.pk} {kind}: обновлён")
