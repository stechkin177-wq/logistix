"""Единый отчёт водителя: строки из отчётного листа, правки водителя, автосверки."""

import pytest

from apps.reports.models import ReportLine, TripReport
from apps.reports.tests.test_reports import EXPENSE, rc, url  # noqa: F401

pytestmark = pytest.mark.django_db


def test_new_fields_defaults(rc):  # noqa: F811
    company, _, _, drv, trip = rc
    assert drv.put(url(trip), {"lines": [EXPENSE]}, format="json").status_code == 200
    from apps.core.tenancy import tenant_context

    with tenant_context(company.pk):
        report = TripReport.objects.get(trip_id=trip["id"])
        line = ReportLine.objects.get(report=report)
        assert line.source == ReportLine.MANUAL == "manual"
        assert line.read_value == {} and line.flags == [] and line.driver_edited is False
        assert report.checks == [] and report.sheet_header == {}


SHEET = {
    "page_type": "main",
    "raw": {
        "header": {"driver": "Иванов", "end_odometer_km": 512300, "start_odometer_km": ""},
        "cash_received": {"KZT": 200000},
        "fuel_tractor": [
            {
                "date": "18.11", "liters": "120", "price": "311.29", "amount": "37355",
                "currency": "KZT",
            }  # fmt: skip
        ],
        "expenses": {"KZT": [{"description": "Платная дорога", "amount": "2500"}]},
    },
    "flags": {"fuel_tractor[0].liters": ["цифра нечёткая"]},
}


def make_sheet(company, trip_id, sheet=SHEET):
    from apps.ocr.models import ScannedDocument

    return ScannedDocument.objects.create(
        doc_type="report_sheet", status="done", sheet=sheet, trip_id=trip_id, source="driver_app"
    )


@pytest.fixture
def ctx(rc):  # noqa: F811
    from apps.core.tenancy import tenant_context

    company, api, driver, drv, trip = rc
    drv.get(url(trip))  # создаёт отчёт
    with tenant_context(company.pk):
        yield company, TripReport.objects.get(trip_id=trip["id"]), trip


def test_attach_sheet_builds_lines_with_flags(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    doc = make_sheet(company, trip["id"])
    attach_sheet(report, doc)
    doc.refresh_from_db()
    assert doc.trip_report_id == report.pk
    fuel, road = report.lines.order_by("position")
    assert fuel.source == "sheet" and fuel.kind == "fuel" and fuel.liters == 120
    assert fuel.source_doc_id == doc.pk and fuel.source_path == "fuel_tractor[0]"
    assert fuel.flags == ["цифра нечёткая"] and fuel.read_value["amount"] == "37355.00"
    assert road.category.code == "ROAD" and road.amount == 2500 and road.flags == []


def test_attach_twice_is_idempotent(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    doc = make_sheet(company, trip["id"])
    attach_sheet(report, doc)
    attach_sheet(report, doc)
    assert report.lines.count() == 2


def test_header_merged(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"]))
    report.refresh_from_db()
    assert report.sheet_header == {"end_odometer_km": 512300, "cash_received": {"KZT": 200000}}


def test_empty_sheet_no_lines(ctx):
    from apps.reports.sheet import attach_sheet

    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"], {"raw": {}}))
    report.refresh_from_db()
    assert report.lines.count() == 0 and report.sheet_header == {}


def test_detach_keeps_manual_lines(ctx):
    from apps.core.handbooks.models import HandbookValue
    from apps.reports.sheet import attach_sheet, detach_doc

    company, report, trip = ctx
    doc = make_sheet(company, trip["id"])
    attach_sheet(report, doc)
    kzt = HandbookValue.objects.get(handbook__code="currency", code="KZT")
    road = HandbookValue.objects.get(handbook__code="expense_category", code="ROAD")
    ReportLine.objects.create(
        report=report, category=road, amount=100, currency=kzt, spent_on="2026-11-20"
    )
    detach_doc(report, doc)
    report.refresh_from_db()
    doc.refresh_from_db()
    assert [line.source for line in report.lines.all()] == ["manual"]
    assert doc.trip_report_id is None and report.sheet_header == {}
