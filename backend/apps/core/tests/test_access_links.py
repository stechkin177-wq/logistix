"""Доступ в компанию: водитель, ссылка установки пароля, лимит входа."""

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.core.api.auth import LoginThrottle
from apps.core.models import Membership, Role, User
from apps.core.tenancy import tenant_context
from apps.drivers.models import Driver
from apps.drivers.tests.test_mobile import app_company

pytestmark = pytest.mark.django_db
PASSWORD, OTHER = "Old-pass-2026!", "New-pass-2026!"


def member(company, role, phone, active=True):
    user = User.objects.filter(phone=phone).first() or User.objects.create_user(
        phone=phone, password=PASSWORD
    )
    return user, Membership.objects.create(
        user=user, company=company, is_active=active,
        role=Role.all_objects.get(company=company, name=role),
    )  # fmt: skip


def driver_of(company, phone):
    with tenant_context(company.id):
        return Driver.objects.create(full_name="Водитель", phone=phone)


def test_password_is_reset_only_for_own_single_company_account(make_company):
    company, _, api = app_company(make_company, "Первая")
    other = app_company(make_company, "Вторая")[0]
    phone = "+77005550011"
    user, _ = member(company, "Водитель", phone, active=False)
    member(other, "Менеджер", phone, active=False)
    url = f"/api/drivers/{driver_of(company, phone).pk}/grant-access/"
    assert api.post(url, {"password": OTHER}, format="json").status_code == 400
    user.refresh_from_db()
    assert user.check_password(PASSWORD)
    assert api.post(url, {"password": PASSWORD}, format="json").status_code == 201


def test_platform_account_keeps_its_password(make_company):
    company, _, api = app_company(make_company, "Третья")
    phone = "+77005550012"
    user, _ = member(company, "Водитель", phone, active=False)
    User.objects.filter(pk=user.pk).update(platform_role="admin")
    url = f"/api/drivers/{driver_of(company, phone).pk}/grant-access/"
    assert api.post(url, {"password": OTHER}, format="json").status_code == 400


def test_revoke_from_driver_card_keeps_other_roles(make_company):
    company, admin, api = app_company(make_company, "Четвёртая")
    driver = driver_of(company, "+77005550013")
    r = api.patch(f"/api/drivers/{driver.pk}/", {"user": admin.pk}, format="json")
    assert r.status_code == 200, r.content
    assert api.post(f"/api/drivers/{driver.pk}/revoke-access/").status_code == 200
    assert Membership.objects.get(user=admin, company=company).is_active
    assert api.get("/api/drivers/").status_code == 200
    driver.refresh_from_db()
    assert driver.user_id is None


def test_password_link_expires_when_companies_change(make_company):
    company, _, api = app_company(make_company, "Пятая")
    other = app_company(make_company, "Шестая")[0]
    user, row = member(company, "Менеджер", "+77005550014")
    link = api.post(f"/api/users/{row.pk}/invite/").json()
    member(other, "Менеджер", "+77005550014")
    body = {"uid": link["uid"], "token": link["token"], "new_password": OTHER}
    assert APIClient().post("/api/auth/password-setup/", body, format="json").status_code == 400
    user.refresh_from_db()
    assert user.check_password(PASSWORD)


def test_login_limit_does_not_depend_on_value_type(monkeypatch):
    cache.clear()
    monkeypatch.setattr(LoginThrottle, "THROTTLE_RATES", {"login": "3/min"})

    def attempt(login):
        body = {"login": login, "password": "x"}
        return APIClient().post("/api/auth/login/", body, format="json").status_code

    for _ in range(3):
        attempt(77011112233)
    assert attempt(77011112233) == 429 and attempt("+77011112233") == 429
    for _ in range(3):
        attempt(["a"])
    assert attempt({"a": 1}) == 429
    cache.clear()
