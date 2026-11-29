import pytest

from apps.billing.models import Plan
from apps.core.module_services import set_company_modules
from apps.drivers.tests.test_mobile import fake_ocr, report_company  # noqa: F401

MODULES = ["logistics", "drivers", "driver_app", "documents", "ocr", "notifications"]


@pytest.fixture
def nc(make_company, fake_ocr):  # noqa: F811
    """Компания с включёнными уведомлениями: (company, офис-клиент, водитель, клиент водителя)."""
    company, api, driver, drv_api = report_company(make_company, "Notify")
    plan = Plan.objects.get(code="start")
    Plan.objects.filter(code="start").update(modules=[*plan.modules, "notifications"])
    set_company_modules(company, MODULES)
    return company, api, driver, drv_api
