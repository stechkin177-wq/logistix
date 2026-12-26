"""Вход, выход, состав сотрудников и параметры адреса."""

import time

import pytest
from rest_framework.test import APIClient

from apps.core.api.auth import issue_tokens
from apps.core.models import Department, Membership, Role, User
from apps.core.tenancy import tenant_context

pytestmark = pytest.mark.django_db


def test_logout_works_with_refresh_only(make_company):
    company, admin, _ = make_company("Выход")
    tokens = issue_tokens(admin, company.id)
    api = APIClient()
    assert api.post("/api/auth/logout/").status_code == 401
    time.sleep(1.1)  # время выдачи токена хранится в секундах
    r = api.post("/api/auth/logout/", {"refresh": tokens["refresh"]}, format="json")
    assert r.status_code == 204
    again = api.post("/api/auth/refresh/", {"refresh": tokens["refresh"]}, format="json")
    assert again.status_code == 401


def test_own_order_visibility_is_not_widened(make_company):
    company, _, admin_api = make_company("Отделы")
    user = User.objects.create_user(email="hr@audit3.kz", password="Str0ng-pass-91")
    with tenant_context(company.id):
        role = Role.objects.create(name="Кадры", permissions=["users.view", "users.update"])
        a, b = (Department.objects.create(name=n) for n in "АБ")
    me = Membership.objects.create(
        user=user, company=company, role=role, orders_scope="departments", department=a
    )
    with tenant_context(company.id):
        me.departments.set([a])
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.id)['access']}")
    url = f"/api/users/{me.pk}/"
    assert api.patch(url, {"orders_scope": "all"}, format="json").status_code == 403
    assert api.patch(url, {"departments": [a.pk, b.pk]}, format="json").status_code == 403
    dep = f"/api/departments/{b.pk}/"
    assert api.patch(dep, {"members": [me.pk]}, format="json").status_code == 403
    assert api.patch(url, {"contact_phone": "123"}, format="json").status_code == 200
    assert admin_api.patch(url, {"orders_scope": "all"}, format="json").status_code == 200


@pytest.mark.parametrize("query", ["q=%00", "client=%C2%B2", "search=a%00b"])
def test_impossible_query_values_are_400(make_company, query):
    _, _, api = make_company("Адрес")
    assert api.get(f"/api/orders/?{query}").status_code == 400
    assert api.get("/api/orders/?q=%C2%B2").status_code == 200


def test_health_reports_the_database(client):
    from unittest.mock import patch

    from django.db import DatabaseError

    assert client.get("/api/health/").json() == {"status": "ok"}
    with patch("apps.core.views.connection.cursor", side_effect=DatabaseError):
        assert client.get("/api/health/").status_code == 503


def test_driver_card_in_trash_closes_the_login(make_company):
    from apps.drivers.models import Driver

    company, _, api = make_company("Водители", modules=["logistics", "drivers"])
    user = User.objects.create_user(phone="+77010009999", password="Str0ng-pass-91")
    with tenant_context(company.id):
        role = Role.objects.get(name="Водитель", is_system=True)
        driver = Driver.objects.create(full_name="Иванов И. И.", user=user)
    member = Membership.objects.create(user=user, company=company, role=role)
    assert api.delete(f"/api/drivers/{driver.pk}/").status_code == 204
    member.refresh_from_db()
    assert not member.is_active
