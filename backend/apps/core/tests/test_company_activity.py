"""Тип компании: регистрация с сайта, подтверждение платформой, смена типа."""

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.billing.models import Plan, Subscription, SubscriptionPeriod
from apps.core import activity
from apps.core.api.auth import issue_tokens
from apps.core.models import Company, LegalEntity, Membership, SignupSettings, User
from apps.core.module_services import ModuleConfigError, disable_module, enabled_module_codes
from apps.core.permissions_catalog import ADMIN_ROLE_NAME, SOLO_ROLE_NAME
from apps.core.signup import register_solo
from apps.core.tenancy import tenant_context

pytestmark = pytest.mark.django_db

URL = "/api/auth/signup/"
LOGIN = "/api/auth/login/"
BODY = {
    "activity": "carrier", "full_name": "Айгуль Тестова", "phone": "+77005550201",
    "password": "Firm-pass-2026!x", "company_name": "ТОО Тест-Транс", "bin": "123456789013",
    "consent": True,
}  # fmt: skip
ALL = ["forwarding", "fleet", "finance", "documents", "logistics", "drivers", "driver_app", "ocr"]


@pytest.fixture(autouse=True)
def ready(db):
    cache.clear()
    Plan.objects.filter(is_default=True).update(modules=ALL)
    SignupSettings.objects.all().delete()
    SignupSettings.objects.create(enabled=True, plan_code=Plan.objects.get(is_default=True).code)


def signup(**patch):
    return APIClient().post(URL, {**BODY, **patch}, format="json")


def login():
    body = {"login": BODY["phone"], "password": BODY["password"]}
    return APIClient().post(LOGIN, body, format="json")


@pytest.fixture
def owner(db):
    user = User.objects.create_user(
        email="own@platform.test", password="x", platform_role="owner", otp_disabled=True
    )
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user)['access']}")
    return api


@pytest.mark.parametrize(
    "kind,present,absent",
    [
        ("carrier", {"fleet", "drivers", "driver_app", "logistics", "finance"}, {"forwarding"}),
        ("forwarder", {"forwarding", "logistics", "finance"}, {"fleet", "drivers", "driver_app"}),
        ("forwarder_carrier", {"forwarding", "fleet", "drivers"}, set()),
    ],
)
def test_company_gets_modules_of_its_type_and_waits(kind, present, absent):
    resp = signup(activity=kind)
    assert resp.status_code == 201, resp.content
    assert resp.json()["review"] == "pending"
    company = Company.objects.get(name=BODY["company_name"])
    assert (company.activity, company.review, company.bin) == (kind, "pending", BODY["bin"])
    codes = set(enabled_module_codes(company.pk))
    assert present <= codes and not absent & codes
    with tenant_context(company.pk):
        assert Membership.objects.get(company=company).role.name == ADMIN_ROLE_NAME
        assert LegalEntity.objects.get().bin == BODY["bin"]


def test_pending_has_no_access_until_approved(owner):
    signup()
    company = Company.objects.get(name=BODY["company_name"])
    refused = login()
    assert refused.status_code == 403 and refused.json()["code"] == "company_pending"
    # даже с токеном данные закрыты
    user = User.objects.get(phone=BODY["phone"])
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.pk)['access']}")
    for url in ("/api/session/", "/api/orders/", "/api/company/settings/"):
        assert api.get(url).json()["code"] == "company_pending", url

    listed = owner.get("/api/platform/companies/?review=pending").json()
    assert [r["id"] for r in listed["results"]] == [company.pk]
    card = owner.get(f"/api/platform/companies/{company.pk}/").json()
    assert card["owner_phone"] == BODY["phone"] and card["activity"] == "carrier"

    old = Subscription.objects.get(company=company).starts_at
    done = owner.patch(
        f"/api/platform/companies/{company.pk}/", {"review": "approved"}, format="json"
    )
    assert done.status_code == 200 and done.json()["review"] == "approved"
    sub = Subscription.objects.get(company=company)
    assert sub.starts_at > old
    assert SubscriptionPeriod.objects.filter(subscription=sub).count() == 1
    assert login().status_code == 200
    assert api.get("/api/session/").json()["company"]["activity"] == "carrier"


def test_reject_and_approve_later(owner):
    signup()
    url = f"/api/platform/companies/{Company.objects.get(name=BODY['company_name']).pk}/"
    assert owner.patch(url, {"review": "rejected"}, format="json").status_code == 200
    assert login().json()["code"] == "company_rejected"
    assert owner.patch(url, {"review": "approved"}, format="json").status_code == 200
    assert login().status_code == 200
    assert owner.patch(url, {"review": "rejected"}, format="json").status_code == 400


def test_unconfirmed_phone_waits_even_without_approval():
    SignupSettings.objects.update(company_approval=False)
    assert signup().json()["review"] == "pending"
    assert login().status_code == 403


@pytest.mark.parametrize(
    "patch,field",
    [
        ({"bin": "123"}, "bin"),
        ({"company_name": ""}, "company_name"),
        ({"activity": "x"}, "activity"),
    ],
)
def test_validation(patch, field):
    resp = signup(**patch)
    assert resp.status_code == 400 and field in resp.json().get("errors", resp.json())


def test_company_signup_can_be_closed_separately():
    SignupSettings.objects.update(company_enabled=False)
    assert APIClient().get(URL).json()["activities"] == ["solo"]
    assert signup().status_code == 403


def test_plan_without_fleet_offers_only_forwarder():
    Plan.objects.filter(is_default=True).update(modules=["logistics", "forwarding", "finance"])
    SignupSettings.objects.update(enabled=False)
    assert APIClient().get(URL).json()["activities"] == ["forwarder"]


def make(kind="carrier"):
    signup(activity=kind)
    Company.objects.filter(name=BODY["company_name"]).update(review=Company.APPROVED)
    return Company.objects.get(name=BODY["company_name"])


def test_change_type_switches_only_direction_modules():
    company = make("carrier")
    company = activity.set_activity(company, "forwarder")
    codes = set(enabled_module_codes(company.pk))
    assert company.activity == "forwarder" and "forwarding" in codes
    assert not codes & {"fleet", "drivers", "driver_app"}
    assert {"logistics", "finance", "documents"} <= codes
    company = activity.set_activity(company, "carrier")  # и обратно, без ручного включения
    codes = set(enabled_module_codes(company.pk))
    assert {"fleet", "drivers", "driver_app"} <= codes and "forwarding" not in codes


def test_type_follows_manual_module_switch():
    company = make("forwarder_carrier")
    disable_module(company, "forwarding")
    company.refresh_from_db()
    assert company.activity == "carrier"


def test_plan_without_needed_module_is_refused():
    company = make("carrier")
    Plan.objects.filter(is_default=True).update(modules=[m for m in ALL if m != "forwarding"])
    with pytest.raises(ModuleConfigError):
        activity.set_activity(company, "forwarder")
    company.refresh_from_db()
    assert company.activity == "carrier"


def test_company_admin_changes_type_by_api():
    make("carrier")
    token = login().json()["access"]
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    resp = api.post("/api/company/activity/", {"activity": "forwarder_carrier"}, format="json")
    assert resp.status_code == 200 and "forwarding" in resp.json()["modules"]
    assert api.get("/api/company/settings/").json()["activity"] == "forwarder_carrier"
    assert (
        api.patch("/api/company/settings/", {"activity": "carrier"}, format="json").json()[
            "activity"
        ]
        == "forwarder_carrier"
    )  # прямой записью тип не меняется
    assert (
        api.post("/api/company/activity/", {"activity": "solo"}, format="json").status_code == 400
    )


def test_solo_grows_into_carrier(owner):
    solo = {**BODY, "activity": "solo", "plate": "123ABC02"}
    _, company = register_solo(solo, "1.1.1.1")
    assert Company.objects.get(pk=company.pk).activity == "solo"
    with tenant_context(company.pk):
        assert Membership.objects.get(company=company).role.name == SOLO_ROLE_NAME
    resp = owner.patch(
        f"/api/platform/companies/{company.pk}/", {"activity": "carrier"}, format="json"
    )
    assert resp.status_code == 200 and resp.json()["activity"] == "carrier"
    with tenant_context(company.pk):
        assert Membership.objects.get(company=company).role.name == ADMIN_ROLE_NAME
