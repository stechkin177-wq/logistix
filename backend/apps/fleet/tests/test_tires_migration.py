"""Миграция 0011: замеры протектора становятся заметками, лимит км - ресурсом по умолчанию."""

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from apps.core.tenancy import tenant_context

pytestmark = pytest.mark.django_db(transaction=True)


def test_measure_events_become_notes(make_company):
    company, _, _ = make_company("Миграция", modules=["logistics", "fleet", "drivers"])
    ex = MigrationExecutor(connection)
    ex.migrate([("fleet", "0010_tires")])
    old = ex.loader.project_state([("fleet", "0010_tires")]).apps
    Tire, Event = old.get_model("fleet", "Tire"), old.get_model("fleet", "TireEvent")
    Settings = old.get_model("fleet", "FleetSettings")
    with tenant_context(company.id):
        tire = Tire.objects.create(company_id=company.id, number="M-1", tread_mm="2.5")
        Event.objects.create(
            company_id=company.id, tire=tire, kind="measure", on_date="2026-12-04", tread_mm="2.5"
        )
        Settings.objects.create(company_id=company.id, tire_max_km=120000)
    ex = MigrationExecutor(connection)
    ex.migrate([("fleet", "0011_tires_resource_notes")])
    new = ex.loader.project_state([("fleet", "0011_tires_resource_notes")]).apps
    with tenant_context(company.id):
        ev = new.get_model("fleet", "TireEvent").objects.get()
        assert ev.kind == "note" and ev.note == "Протектор 2.5 мм."
        assert (
            new.get_model("fleet", "FleetSettings").objects.get().tire_default_resource_km == 120000
        )
