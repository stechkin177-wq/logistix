"""Единый отчёт водителя: строки из отчётного листа, правки водителя, автосверки."""

import pytest

from apps.reports.models import ReportLine, TripReport
from apps.reports.tests.test_reports import EXPENSE, rc, url  # noqa: F401

pytestmark = pytest.mark.django_db


def test_new_fields_defaults(rc):  # noqa: F811
    company, _, _, drv, trip = rc
    assert drv.put(url(trip), {"lines": [EXPENSE]}, format="json").status_code == 200
    from apps.core.tenancy import tenant_context

    with tenant_context(company):
        report = TripReport.objects.get(trip_id=trip["id"])
        line = ReportLine.objects.get(report=report)
        assert line.source == ReportLine.MANUAL == "manual"
        assert line.read_value == {} and line.flags == [] and line.driver_edited is False
        assert report.checks == [] and report.sheet_header == {}
