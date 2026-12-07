"""Приглашение сотрудника по ссылке: пароль выбирает сам сотрудник, администратор его не знает."""

import pytest

from apps.core.models import Membership, Role, User

pytestmark = pytest.mark.django_db


def _role_id(company):
    return Role.all_objects.get(company=company, name="Менеджер").pk


def test_invite_creates_account_without_password_and_returns_link_parts(admin_client, company):
    r = admin_client.post(
        "/api/users/",
        {"login": "new@x.kz", "full_name": "Новый", "role": _role_id(company), "invite": True},
        format="json",
    )
    assert r.status_code == 201, r.content
    body = r.json()
    assert body["invite_pending"] is True
    assert body["invite"]["uid"] and body["invite"]["token"] and body["invite"]["expires_in_hours"] >= 1
    user = User.objects.get(email="new@x.kz")
    assert not user.has_usable_password()
    # сотрудник сам выбирает пароль по ссылке
    set_pw = admin_client.__class__().post(
        "/api/auth/password-setup/",
        {"uid": body["invite"]["uid"], "token": body["invite"]["token"], "new_password": "Str0ng-pass-2026!"},
        format="json",
    )
    assert set_pw.status_code == 204, set_pw.content
    user.refresh_from_db()
    assert user.check_password("Str0ng-pass-2026!")


def test_without_invite_password_is_still_required(admin_client, company):
    r = admin_client.post(
        "/api/users/", {"login": "np@x.kz", "role": _role_id(company)}, format="json"
    )
    assert r.status_code == 400 and "password" in r.json()


def test_invite_for_existing_account_still_needs_its_password(admin_client, company, make_company):
    other = make_company("Другая")[0]
    User.objects.create_user(email="ex@x.kz", password="s3cret-pass-1")
    Membership.objects.create(
        user=User.objects.get(email="ex@x.kz"),
        company=other,
        role=Role.all_objects.get(company=other, name="Менеджер"),
    )
    r = admin_client.post(
        "/api/users/",
        {"login": "ex@x.kz", "role": _role_id(company), "invite": True},
        format="json",
    )
    assert r.status_code == 400


def test_reissue_link_for_member(admin_client, company):
    r = admin_client.post(
        "/api/users/",
        {"login": "re@x.kz", "role": _role_id(company), "invite": True},
        format="json",
    )
    mid = r.json()["id"]
    again = admin_client.post(f"/api/users/{mid}/invite/")
    assert again.status_code == 200 and again.json()["token"]


def test_reissue_forbidden_for_account_in_several_companies(admin_client, company, make_company):
    other = make_company("Другая")[0]
    r = admin_client.post(
        "/api/users/",
        {"login": "two@x.kz", "role": _role_id(company), "invite": True},
        format="json",
    )
    mid = r.json()["id"]
    Membership.objects.create(
        user=User.objects.get(email="two@x.kz"),
        company=other,
        role=Role.all_objects.get(company=other, name="Менеджер"),
    )
    assert admin_client.post(f"/api/users/{mid}/invite/").status_code == 400
