"""Карточка сотрудника, профиль, «Мои входы», настройки интерфейса, запросы мест (блок D)."""

import time

import pytest
from rest_framework.test import APIClient

from apps.billing.models import SeatRequest
from apps.core.api.auth import issue_tokens
from apps.core.handbooks.models import HandbookValue
from apps.core.models import Department, Membership, Role, User
from apps.core.tenancy import set_current_company, tenant_context

pytestmark = pytest.mark.django_db


def _client_for(user, company):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.id)['access']}")
    set_current_company(None)
    return client


def _member(company, email, role_name="Менеджер", **extra):
    user = User.objects.create_user(email=email, password="s3cret-pass-1", full_name=email[:3])
    role = Role.all_objects.get(company=company, name=role_name)
    return Membership.objects.create(user=user, company=company, role=role, **extra)


def test_card_fields_roundtrip(admin_client, company):
    with tenant_context(company.id):
        dept = Department.objects.create(company=company, name="Отдел перевозок")
        position = HandbookValue.objects.create(
            company=company,
            handbook=__import__(
                "apps.core.handbooks.models", fromlist=["Handbook"]
            ).Handbook.objects.get(code="employee_position"),
            name="Логист",
        )
    member = _member(company, "m1@x.kz")
    r = admin_client.patch(
        f"/api/users/{member.pk}/",
        {
            "position": position.pk,
            "contact_phone": "+77001112233",
            "orders_scope": "departments",
            "departments": [dept.pk],
        },
        format="json",
    )
    assert r.status_code == 200, r.content
    data = r.json()
    assert data["position_name"] == "Логист"
    assert data["departments"] == [dept.pk]
    assert data["department"] == dept.pk
    assert data["orders_scope"] == "departments" and "start_page" not in data
    row = next(x for x in admin_client.get("/api/users/").json() if x["id"] == member.pk)
    assert row["contact_phone"] == "+77001112233" and row["is_me"] is False
    me = next(x for x in admin_client.get("/api/users/").json() if x["is_me"])
    assert me["role_name"] == "Администратор"


def test_start_page_is_not_a_card_field_anymore(admin_client, company):
    """Стартовая страница снята: не принимается (молча игнорируется) и не отдаётся."""
    member = _member(company, "m2@x.kz")
    r = admin_client.patch(f"/api/users/{member.pk}/", {"start_page": "orders"}, format="json")
    assert r.status_code == 200 and "start_page" not in r.json()
    from apps.core.models import Membership

    assert Membership.objects.get(pk=member.pk).start_page == ""
    assert "start_page" not in admin_client.get("/api/session/").json()["profile"]


def test_terminate_session_revokes_tokens(admin_client, company):
    member = _member(company, "m3@x.kz")
    victim = _client_for(member.user, company)
    assert victim.get("/api/session/").status_code == 200
    time.sleep(1.1)  # iat токена - в целых секундах
    r = admin_client.post(f"/api/users/{member.pk}/terminate-session/")
    assert r.status_code == 200
    assert victim.get("/api/session/").status_code == 401


def test_cannot_terminate_own_session(admin_client, admin_user, company):
    mine = Membership.objects.get(user=admin_user, company=company)
    assert admin_client.post(f"/api/users/{mine.pk}/terminate-session/").status_code == 403


def test_update_name_and_password_single_company_only(admin_client, company):
    member = _member(company, "m4@x.kz")
    r = admin_client.patch(
        f"/api/users/{member.pk}/",
        {"full_name": "Новое Имя", "new_password": "Zx9-strong-pass-77"},
        format="json",
    )
    assert r.status_code == 200, r.content
    member.user.refresh_from_db()
    assert member.user.full_name == "Новое Имя"
    assert member.user.check_password("Zx9-strong-pass-77")


def test_orders_visibility_by_departments(make_company):
    from apps.core.visibility import colleague_ids

    company, admin, _ = make_company()
    with tenant_context(company.id):
        dept = Department.objects.create(company=company, name="Продажи")
        other = Department.objects.create(company=company, name="Склад")
    a = _member(company, "a@x.kz", orders_scope="departments")
    b = _member(company, "b@x.kz")
    c = _member(company, "c@x.kz")
    with tenant_context(company.id):
        a.departments.set([dept])
        b.departments.set([dept])
        c.departments.set([other])
        ids = colleague_ids(a)
        assert ids == {a.user_id, b.user_id}
        assert colleague_ids(b) is None  # «Видеть все»


def test_roles_have_members_count_and_departments_have_members(admin_client, company):
    member = _member(company, "m5@x.kz")
    roles = {r["name"]: r for r in admin_client.get("/api/roles/").json()}
    assert roles["Менеджер"]["members_count"] == 1
    assert roles["Администратор"]["members_count"] == 1
    r = admin_client.post(
        "/api/departments/", {"name": "Новый", "members": [member.pk]}, format="json"
    )
    assert r.status_code == 201, r.content
    assert r.json()["members"] == [member.pk] and r.json()["members_count"] == 1
    member.refresh_from_db()
    assert member.department_id == r.json()["id"]
    r2 = admin_client.patch(f"/api/departments/{r.json()['id']}/", {"members": []}, format="json")
    assert r2.json()["members"] == []


def test_profile_and_logins(admin_client, admin_user):
    assert admin_client.get("/api/profile/").json()["email"] == admin_user.email
    r = admin_client.patch("/api/profile/", {"full_name": "  Иван  "}, format="json")
    assert r.json()["full_name"] == "Иван"
    assert admin_client.get("/api/profile/logins/").status_code == 200


def test_interface_roundtrip_and_validation(admin_client):
    nav = {
        "items": [{"key": "orders", "children": [{"key": "trips"}]}, {"divider": "d1"}],
        "hidden": ["board"],
        "icons": {"orders": "Truck"},
    }
    r = admin_client.patch(
        "/api/profile/interface/",
        {"nav": nav, "table_widths": {"orders": {"number": 140}}},
        format="json",
    )
    assert r.status_code == 200, r.content
    assert admin_client.get("/api/session/").json()["interface"]["nav"] == nav
    bad = admin_client.patch(
        "/api/profile/interface/", {"nav": {"items": [{"key": "a b"}]}}, format="json"
    )
    assert bad.status_code == 400
    bad = admin_client.patch(
        "/api/profile/interface/", {"table_widths": {"orders": {"x": 5}}}, format="json"
    )
    assert bad.status_code == 400
    r = admin_client.patch(
        "/api/profile/interface/",
        {"nav": {}, "table_widths": {}, "table_hidden": {}},
        format="json",
    )
    assert r.json() == {"nav": {}, "table_widths": {}, "table_hidden": {}, "dashboard": {}}
    r = admin_client.patch(
        "/api/profile/interface/",
        {"table_hidden": {"orders": ["carrier", "carrier", "manager"], "trips": []}},
        format="json",
    )
    assert r.json()["table_hidden"] == {"orders": ["carrier", "manager"]}
    assert (
        admin_client.patch(
            "/api/profile/interface/", {"table_hidden": {"orders": ["a b"]}}, format="json"
        ).status_code
        == 400
    )
    assert (
        admin_client.patch(
            "/api/profile/interface/", {"table_hidden": {"orders": "x"}}, format="json"
        ).status_code
        == 400
    )


def test_seat_request_visible_to_platform(admin_client, company, platform_api):
    r = admin_client.post(
        "/api/billing/seat-requests/", {"seats": 3, "comment": "Нужны диспетчеры"}, format="json"
    )
    assert r.status_code == 201, r.content
    assert (
        admin_client.post("/api/billing/seat-requests/", {"seats": 0}, format="json").status_code
        == 400
    )
    rows = platform_api.get("/api/platform/seat-requests/").json()["results"]
    assert rows[0]["seats"] == 3 and rows[0]["company_name"] == company.name
    done = platform_api.patch(
        f"/api/platform/seat-requests/{rows[0]['id']}/", {"status": "done"}, format="json"
    )
    assert done.status_code == 200 and done.json()["status"] == "done"
    assert SeatRequest.objects.get().status == "done"


def test_session_has_profile_and_interface(admin_client):
    data = admin_client.get("/api/session/").json()
    assert data["profile"]["orders_scope"] == "all"
    assert data["interface"] == {
        "nav": {},
        "table_widths": {},
        "table_hidden": {},
        "dashboard": {},
    }


def test_numbering_new_placeholders(admin_client):
    r = admin_client.patch(
        "/api/numbering/order/", {"template": "{yy}{month}-{index}", "digits": 3}, format="json"
    )
    assert r.status_code == 200, r.content
    sample = r.json()["sample"]
    assert sample.endswith("-001") and len(sample) == len("2612-001")


def test_interface_dashboard_set(admin_client):
    """Набор карточек дашборда хранится за сотрудником; кривой набор - 400, пустой - сброс."""
    url = "/api/profile/interface/"
    board = {"cards": ["money", "work", "terms"], "sizes": {"work": "W"}}
    r = admin_client.patch(url, {"dashboard": board}, format="json")
    assert r.status_code == 200, r.content
    assert admin_client.get("/api/session/").json()["interface"]["dashboard"] == board
    for bad in (
        {"cards": ["money", "money"]},
        {"cards": ["Money!"]},
        {"cards": ["money"], "sizes": {"work": "W"}},
        {"cards": ["money"], "sizes": {"money": "XL"}},
        {"cards": "money"},
        {"other": []},
    ):
        assert admin_client.patch(url, {"dashboard": bad}, format="json").status_code == 400, bad
    assert admin_client.patch(url, {"dashboard": {}}, format="json").json()["dashboard"] == {}
