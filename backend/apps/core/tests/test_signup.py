"""Самостоятельная регистрация одиночки."""

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.billing.models import Plan, Subscription
from apps.core.models import Company, Membership, SignupSettings, User
from apps.core.permissions_catalog import SOLO_PERMISSIONS, SOLO_ROLE_NAME
from apps.core.signup import review_company
from apps.core.tenancy import tenant_context
from apps.drivers.models import Driver
from apps.fleet.models import Vehicle

pytestmark = pytest.mark.django_db

URL = "/api/auth/signup/"
BODY = {
    "full_name": "Ержан Тестов", "phone": "8 700 555 01 02", "password": "Solo-pass-2026!x",
    "company_name": "ИП Ержан", "plate": "886 aia 14", "trailer_plate": "tr123", "consent": True,
}  # fmt: skip


@pytest.fixture
def opened(db):
    cache.clear()  # лимит попыток на телефон живёт в кэше
    plan = Plan.objects.filter(code="start").first()
    Plan.objects.filter(pk=plan.pk).update(
        code="solo",
        modules=["logistics", "finance", "fleet", "drivers", "driver_app", "documents", "ocr"],
    )
    SignupSettings.objects.all().delete()
    SignupSettings.objects.create(enabled=True, plan_code="solo")


def test_closed_by_default(db):
    cache.clear()
    api = APIClient()
    SignupSettings.objects.create(enabled=False, company_enabled=False)
    state = api.get(URL).json()
    assert state["open"] is False and state["activities"] == []
    assert api.post(URL, BODY, format="json").status_code == 403


def test_registers_solo_with_company_role_driver_and_vehicles(opened):
    api = APIClient()
    assert "solo" in api.get(URL).json()["activities"]
    resp = api.post(URL, BODY, format="json")
    assert resp.status_code == 201, resp.content
    user = User.objects.get(phone="+77005550102")
    company = Company.objects.get(name="ИП Ержан")
    membership = Membership.objects.get(user=user, company=company)
    assert membership.role.name == SOLO_ROLE_NAME
    assert sorted(membership.role.permissions) == sorted(SOLO_PERMISSIONS)
    assert Subscription.objects.get(company=company).plan.code == "solo"
    with tenant_context(company.id):
        assert Driver.objects.get().user_id == user.pk
        assert sorted(Vehicle.objects.values_list("plate", "kind")) == [
            ("886AIA14", "tractor"),
            ("TR123", "trailer"),
        ]
    # номер не подтверждён мессенджером: кабинет открывает платформа
    body = {"login": "+77005550102", "password": BODY["password"]}
    refused = api.post("/api/auth/login/", body, format="json")
    assert refused.status_code == 403 and refused.json()["code"] == "company_pending"
    review_company(company, Company.APPROVED)
    assert api.post("/api/auth/login/", body, format="json").status_code == 200


@pytest.mark.parametrize(
    "patch,field",
    [
        ({"phone": "123"}, "phone"),
        ({"password": "123"}, "password"),
        ({"consent": False}, "consent"),
        ({"full_name": "А"}, "full_name"),
    ],
)
def test_validation(opened, patch, field):
    resp = APIClient().post(URL, {**BODY, **patch}, format="json")
    assert resp.status_code == 400 and field in resp.json().get("errors", resp.json()), resp.content
    assert not Company.objects.filter(name="ИП Ержан").exists()


def test_duplicate_phone(opened):
    api = APIClient()
    assert api.post(URL, BODY, format="json").status_code == 201
    again = api.post(URL, {**BODY, "company_name": "Другая"}, format="json")
    assert again.status_code == 400


def test_per_ip_limit(opened):
    SignupSettings.objects.update(per_ip_per_day=2)
    api = APIClient()
    for i in range(2):
        r = api.post(
            URL, {**BODY, "phone": f"+7700555010{i}", "company_name": f"К{i}"}, format="json"
        )
        assert r.status_code == 201, r.content
    third = api.post(URL, {**BODY, "phone": "+77005550109", "company_name": "К9"}, format="json")
    assert third.status_code == 429


def test_unknown_plan_keeps_signup_closed(opened):
    SignupSettings.objects.update(plan_code="nope")
    assert "solo" not in APIClient().get(URL).json()["activities"]


def test_platform_settings_need_platform_owner(opened, make_company):
    company, admin, admin_api = make_company("X", modules=["logistics"])
    assert admin_api.get("/api/platform/signup/").status_code in (401, 403)
