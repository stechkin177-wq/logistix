"""GET/PATCH /api/company/legal-entity/: реквизиты юрлица по умолчанию."""

import itertools

import pytest
from rest_framework.test import APIClient

from apps.core.api.auth import issue_tokens
from apps.core.audit.models import AuditLog
from apps.core.models import LegalEntity, Membership, Role, User
from apps.core.tenancy import tenant_context
from apps.forwarding import requisites
from apps.forwarding.models import BankAccount

pytestmark = pytest.mark.django_db

URL = "/api/company/legal-entity/"
_n = itertools.count(1)


def api_with_role(company, role_name):
    user = User.objects.create_user(email=f"le{next(_n)}@x.kz", password="pw-pw-pw-1")
    with tenant_context(company.id):
        role = Role.objects.get(name=role_name)
    Membership.objects.create(user=user, company=company, role=role)
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.id)['access']}")
    return api


def _entity(company):
    with tenant_context(company.id):
        return LegalEntity.objects.get(is_default=True)


def test_get_shape(admin_client, company):
    r = admin_client.get(URL)
    assert r.status_code == 200
    entity = _entity(company)
    assert r.data == {
        "id": entity.pk,
        "name": entity.name,
        "bin": "",
        "address": "",
        "city": "",
        "phone": "",
        "email": "",
        "signer_name": "",
        "signer_position": "",
        "payment_code": "",
        "bank": "",
        "iban": "",
        "bic": "",
        "kbe": "",
        "currency": "KZT",
        "is_default": True,
        "missing": ["bank", "bic", "iban", "kbe", "payment_code"],
        "images": [],
        **{
            f: ""
            for f in (
                "full_name",
                "vat_certificate",
                "country",
                "postal_code",
                "fax",
                "website",
                "mail_country",
                "mail_city",
                "mail_address",
                "mail_postal_code",
                "mail_phone",
                "mail_email",
                "signer_genitive",
                "inn",
                "kpp",
                "okpo",
                "ogrn",
            )
        },
    }


def test_patch_updates_fields_and_strips(admin_client, company):
    payload = {
        "name": ' ТОО "Логистикс" ',
        "bin": "987654321098",
        "address": "пр. Республики, 10",
        "city": " Астана ",
        "phone": "+7 717 200 00 00",
        "email": "office@logistix.kz",
        "signer_name": "Иванов И. И.",
        "signer_position": "Директор",
        "payment_code": "859",
    }
    r = admin_client.patch(URL, payload, format="json")
    assert r.status_code == 200, r.content
    entity = _entity(company)
    assert entity.name == 'ТОО "Логистикс"' and entity.city == "Астана"
    assert entity.bin == "987654321098" and entity.payment_code == "859"
    assert entity.signer_name == "Иванов И. И." and entity.signer_position == "Директор"
    assert entity.email == "office@logistix.kz" and entity.phone == "+7 717 200 00 00"
    assert r.data["city"] == "Астана"
    # частичная правка не трогает остальное; пустые значения допустимы
    r = admin_client.patch(URL, {"phone": "", "bin": ""}, format="json")
    assert r.status_code == 200
    entity = _entity(company)
    assert entity.phone == "" and entity.bin == "" and entity.city == "Астана"


def test_bank_and_iban_are_read_only_mirror(admin_client, company):
    entity = _entity(company)
    with tenant_context(company.id):
        requisites.save_account(
            BankAccount(legal_entity=entity, bank="АО Kaspi Bank", iban="KZ12722S000012345678")
        )
    r = admin_client.patch(URL, {"bank": "Чужой", "iban": "KZ00"}, format="json")
    assert r.status_code == 200
    assert r.data["bank"] == "АО Kaspi Bank" and r.data["iban"] == "KZ12722S000012345678"
    entity.refresh_from_db()
    assert entity.bank == "АО Kaspi Bank"


@pytest.mark.parametrize(
    "payload",
    [
        {"bin": "12345"},
        {"bin": "12345678901a"},
        {"bin": "1234567890123"},
        {"email": "не-почта"},
        {"name": "   "},
        {"payment_code": "85"},
        {"payment_code": "abc"},
    ],
)
def test_invalid_values_rejected(admin_client, company, payload):
    r = admin_client.patch(URL, payload, format="json")
    assert r.status_code == 400
    assert set(payload) <= set(r.data)
    entity = _entity(company)
    assert entity.bin == "" and entity.email == "" and entity.name


def test_permissions(company):
    observer = api_with_role(company, "Наблюдатель")  # company.view
    manager = api_with_role(company, "Менеджер")  # без company.*
    assert observer.get(URL).status_code == 200
    assert observer.patch(URL, {"city": "Алматы"}, format="json").status_code == 403
    assert manager.get(URL).status_code == 403
    assert manager.patch(URL, {"city": "Алматы"}, format="json").status_code == 403
    assert _entity(company).city == ""


def test_requires_auth(api_client):
    assert api_client.get(URL).status_code in (401, 403)


def test_isolation(make_company):
    a, _, api_a = make_company("Co A")
    b, _, api_b = make_company("Co B")
    assert api_a.patch(URL, {"city": "Шымкент"}, format="json").status_code == 200
    assert api_b.get(URL).data["city"] == ""
    assert _entity(b).city == "" and _entity(a).city == "Шымкент"


def test_edits_default_entity_only(admin_client, company):
    with tenant_context(company.id):
        other = LegalEntity.objects.create(name="Второе юрлицо")
    r = admin_client.patch(URL, {"city": "Алматы"}, format="json")
    assert r.data["id"] == _entity(company).pk != other.pk
    other.refresh_from_db()
    assert other.city == ""


def test_changes_are_audited(admin_client, company):
    admin_client.patch(URL, {"signer_name": "Иванов"}, format="json")
    admin_client.patch(URL, {"signer_name": "Иванов"}, format="json")  # без изменений
    entity = _entity(company)
    with tenant_context(company.id):
        rows = list(AuditLog.objects.filter(object_type="core.legalentity", action="update"))
    assert len(rows) == 1
    assert rows[0].changes == {"signer_name": ["", "Иванов"]}
    assert rows[0].object_id == str(entity.pk)


def test_company_without_entity(admin_client, company):
    with tenant_context(company.id):
        LegalEntity.objects.all().delete()
    r = admin_client.get(URL)
    assert r.status_code == 200 and r.data["id"] is None and r.data["name"] == ""
    assert admin_client.patch(URL, {"city": "Алматы"}, format="json").status_code == 400
    r = admin_client.patch(URL, {"name": "Новое", "city": "Алматы"}, format="json")
    assert r.status_code == 200, r.content
    entity = _entity(company)
    assert entity.name == "Новое" and entity.is_default and r.data["id"] == entity.pk


LIST_URL = "/api/company/legal-entities/"


def test_list_create_default_and_delete(admin_client, company):
    first = _entity(company)
    r = admin_client.post(
        LIST_URL, {"name": "ИП Юсубов", "bin": "180440021234", "is_default": True}
    )
    assert r.status_code == 201, r.data
    new_id = r.data["id"]
    assert r.data["is_default"] is True
    first.refresh_from_db()
    with tenant_context(company.id):
        assert LegalEntity.objects.filter(is_default=True).count() == 1
        assert LegalEntity.objects.get(pk=new_id).is_default
    rows = admin_client.get(LIST_URL).data
    assert [row["id"] for row in rows][0] == new_id  # основное первым
    # основное удалить нельзя, прежнее - можно
    assert admin_client.delete(f"{LIST_URL}{new_id}/").status_code == 400
    assert admin_client.delete(f"{LIST_URL}{first.pk}/").status_code == 204


def test_patch_full_requisites(admin_client, company):
    entity = _entity(company)
    r = admin_client.patch(
        f"{LIST_URL}{entity.pk}/",
        {
            "full_name": "ТОО Логистикс",
            "signer_genitive": "директора Иванова И. И.",
            "mail_email": "bad",
        },
    )
    assert r.status_code == 400 and "mail_email" in r.data
    r = admin_client.patch(
        f"{LIST_URL}{entity.pk}/",
        {"full_name": "ТОО Логистикс", "signer_genitive": "директора Иванова И. И.", "ogrn": "123"},
    )
    assert r.status_code == 200, r.data
    assert r.data["signer_genitive"] == "директора Иванова И. И."
