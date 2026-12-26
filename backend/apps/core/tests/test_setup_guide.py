"""Мастер первого запуска: набор шагов по профилю компании и признаки «готово»."""

import pytest

from apps.core import setup_guide
from apps.core.models import Role
from apps.core.tenancy import tenant_context

pytestmark = pytest.mark.django_db


def test_steps_by_profile():
    assert [s[0] for s in setup_guide.STEPS if setup_guide.FORWARDER in s[1]] == [
        "legal_entity", "staff", "templates", "mail", "numbering"
    ]
    assert [s[0] for s in setup_guide.STEPS if setup_guide.CARRIER in s[1]] == [
        "legal_entity", "vehicles", "drivers", "roles", "templates"
    ]
    assert setup_guide.profiles_of(["core"]) == {setup_guide.FORWARDER}
    assert setup_guide.profiles_of(["fleet", "drivers"]) == {setup_guide.CARRIER}
    assert setup_guide.profiles_of(["forwarding", "fleet"]) == {
        setup_guide.FORWARDER, setup_guide.CARRIER
    }


def test_get_returns_steps_and_dismiss_is_personal(admin_client, company):
    r = admin_client.get("/api/company/setup/")
    assert r.status_code == 200, r.content
    body = r.json()
    keys = [s["key"] for s in body["steps"]]
    assert keys[0] == "legal_entity" and body["total"] == len(keys)
    assert body["dismissed"] is False and 0 <= body["done_count"] <= body["total"]
    after = admin_client.post("/api/company/setup/dismiss/")
    assert after.status_code == 200 and after.json()["dismissed"] is True
    assert admin_client.get("/api/company/setup/").json()["dismissed"] is True


def test_custom_role_marks_roles_step_done(admin_client, company):
    # у экспедитора шага «роли» нет; проверяем признак напрямую
    with tenant_context(company.id):
        assert setup_guide._done("roles", company.pk) is False
        Role.objects.create(company=company, name="Склад", permissions=[])
        assert setup_guide._done("roles", company.pk) is True


def test_requires_company_update(company, make_company):
    from rest_framework.test import APIClient

    from apps.core.api.auth import issue_tokens
    from apps.core.models import Membership, User
    from apps.core.models import Role as R

    user = User.objects.create_user(email="obs@x.kz", password="s3cret-pass-1")
    Membership.objects.create(user=user, company=company, role=R.all_objects.get(company=company, name="Наблюдатель"))
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.id)['access']}")
    assert c.get("/api/company/setup/").status_code == 403
