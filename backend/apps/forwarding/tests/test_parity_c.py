"""Паритет, блок C «Клиенты и перевозчики»: регистрационные коды, условия работы, контакты и
подписант, адреса, банковские счета по валютам, документы контрагента, транспорт перевозчика."""

import pytest

from apps.billing.testing import grant_plan_access
from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import tenant_context
from apps.forwarding.models import BankAccount, Carrier, CarrierVehicle, Client, Contact
from apps.forwarding.tests.test_orders import ORDERS, make_client
from apps.forwarding.tests.test_trips import TRIPS, make_cargos, make_carrier

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _carrier_documents_on(company):
    """Документы контрагента - функция тарифа: включаем для компании теста."""
    grant_plan_access(company, modules=["documents"], features=["counterparty_documents"])


def first_hv(company, handbook, **filters):
    with tenant_context(company.id):
        return (
            HandbookValue.objects.filter(handbook__code=handbook, **filters).order_by("id").first()
        )


# --- коды, названия, условия работы ---


def test_client_registration_codes_and_work_terms(admin_client, company, admin_user):
    activity = first_hv(company, "activity_kind")
    cond = first_hv(company, "payment_delay_condition")
    r = admin_client.post(
        "/api/clients/",
        {
            "name": "ТОО Код",
            "full_name": "Товарищество «Код»",
            "working_name": "Код",
            "activity": activity.pk,
            "notify_language": "kk",
            "managers": [admin_user.pk],
            "inn": "7701234567",
            "rnn": "600900123456",
            "vat_number": "KZ123",
            "vat_payer_code": "62001",
            "okpo": "12345678",
            "kpp": "770101001",
            "ogrn": "1027700132195",
            "main_code": "inn",
            "payment_delay_days": 14,
            "payment_delay_condition": cond.pk,
            "payment_terms": "100% по факту",
            "invoice_email": "buh@client.kz",
            "work_allowed": True,
            "address": "Алматы, Абая 1",
        },
        format="json",
    )
    assert r.status_code == 201, r.content
    d = r.json()
    assert d["inn"] == "7701234567" and d["main_code"] == "inn"
    assert d["activity_name"] == activity.name and d["notify_language"] == "kk"
    assert d["managers"] == [admin_user.pk] and d["managers_info"][0]["id"] == admin_user.pk
    assert d["payment_delay_days"] == 14 and d["payment_delay_condition_name"] == cond.name
    assert d["contacts_count"] == 0 and d["addresses_count"] == 0
    with tenant_context(company.id):
        assert Client.objects.get(pk=d["id"]).main_code_value() == "7701234567"


def test_invalid_main_code_and_language_rejected(admin_client, company):
    r = admin_client.post("/api/clients/", {"name": "X", "main_code": "zzz"}, format="json")
    assert r.status_code == 400 and "main_code" in r.json()
    r = admin_client.post("/api/clients/", {"name": "X", "notify_language": "de"}, format="json")
    assert r.status_code == 400


def test_carrier_geography_permits_and_credit(admin_client, company):
    region = first_hv(company, "work_region")
    permit = first_hv(company, "carrier_permit")
    r = admin_client.post(
        "/api/carriers/",
        {
            "name": "ИП Перевозчик",
            "geography": [region.pk],
            "permits": [permit.pk],
            "credit_limit": "1000",
        },
        format="json",
    )
    assert r.status_code == 201, r.content
    d = r.json()
    assert d["geography_names"] == [region.name] and d["permits_names"] == [permit.name]
    assert d["credit_limit"] == "1000.00" and d["vehicles_count"] == 0
    wrong = first_hv(company, "country")
    r = admin_client.patch(f"/api/carriers/{d['id']}/", {"geography": [wrong.pk]}, format="json")
    assert r.status_code == 400


def test_list_counts_for_contacts_addresses_and_vehicles(admin_client, company):
    client = make_client(company)
    carrier = make_carrier(company)
    with tenant_context(company.id):
        Contact.objects.create(client=client, name="Иван")
        Contact.objects.create(carrier=carrier, name="Пётр")
        CarrierVehicle.objects.create(carrier=carrier, plate="a 1 b")
    assert (
        admin_client.post(
            "/api/addresses/",
            {"client": client.pk, "city": "Астана", "kind": "load"},
            format="json",
        ).status_code
        == 201
    )
    row = admin_client.get("/api/clients/").json()["results"][0]
    assert row["contacts_count"] == 1 and row["addresses_count"] == 1
    row = admin_client.get("/api/carriers/").json()["results"][0]
    assert row["contacts_count"] == 1 and row["vehicles_count"] == 1


# --- «Работа разрешена» ---


def test_client_work_not_allowed_blocks_new_orders_only(admin_client, company):
    client = make_client(company)
    assert (
        admin_client.patch(
            f"/api/clients/{client.pk}/", {"work_allowed": False}, format="json"
        ).status_code
        == 200
    )
    r = admin_client.post(ORDERS, {"client": client.pk}, format="json")
    assert r.status_code == 400
    assert "Работа разрешена" in str(r.json()["client"])
    # включили обратно - заказ создаётся
    admin_client.patch(f"/api/clients/{client.pk}/", {"work_allowed": True}, format="json")
    assert admin_client.post(ORDERS, {"client": client.pk}, format="json").status_code == 201


def test_carrier_work_not_allowed_blocks_trip_assignment(admin_client, company):
    _, ids = make_cargos(company)
    bad = make_carrier(company, "Непроверенный", work_allowed=False)
    ok = make_carrier(company, "Проверенный")
    r = admin_client.post(TRIPS, {"consignments": ids, "carrier": bad.pk}, format="json")
    assert r.status_code == 400 and "прошёл проверку" in str(r.json()["carrier"])
    created = admin_client.post(TRIPS, {"consignments": ids, "carrier": ok.pk}, format="json")
    assert created.status_code == 201, created.content
    trip_id = created.json()["id"]
    r = admin_client.patch(f"{TRIPS}{trip_id}/", {"carrier": bad.pk}, format="json")
    assert r.status_code == 400 and "прошёл проверку" in str(r.json()["carrier"])
    # уже назначенный перевозчик остаётся рабочим после снятия признака
    with tenant_context(company.id):
        Carrier.objects.filter(pk=ok.pk).update(work_allowed=False)
    r = admin_client.patch(f"{TRIPS}{trip_id}/", {"note": "X-1"}, format="json")
    assert r.status_code == 200, r.content


# --- контакты ---


def test_contact_signer_primary_and_channels(admin_client, company):
    client = make_client(company)
    r = admin_client.post(
        "/api/contacts/",
        {
            "client": client.pk,
            "name": "Виктор Пак",
            "position": "Директор",
            "document_name": "Пак Виктор Сергеевич",
            "is_signer": True,
            "channels": [
                {"kind": "phone", "value": "+7 700 000 00 00"},
                {"kind": "link", "value": "https://t.me/pak"},
            ],
        },
        format="json",
    )
    assert r.status_code == 201, r.content
    first = r.json()
    assert first["is_primary"] is True  # первый контакт - основной
    assert [c["kind"] for c in first["channels"]] == ["phone", "link"]
    second = admin_client.post(
        "/api/contacts/",
        {"client": client.pk, "name": "Второй", "is_primary": True, "is_signer": True},
        format="json",
    ).json()
    rows = admin_client.get(f"/api/contacts/?client={client.pk}").json()
    flags = {c["id"]: (c["is_primary"], c["is_signer"]) for c in rows}
    assert flags[second["id"]] == (True, True) and flags[first["id"]] == (False, False)
    # удаление основного назначает основным оставшегося
    assert admin_client.delete(f"/api/contacts/{second['id']}/").status_code == 204
    rows = admin_client.get(f"/api/contacts/?client={client.pk}").json()
    assert rows[0]["id"] == first["id"] and rows[0]["is_primary"] is True


def test_contact_channel_validation_and_replace(admin_client, company):
    client = make_client(company)
    bad = admin_client.post(
        "/api/contacts/",
        {"client": client.pk, "name": "А", "channels": [{"kind": "email", "value": "не-почта"}]},
        format="json",
    )
    assert bad.status_code == 400
    c = admin_client.post(
        "/api/contacts/", {"client": client.pk, "name": "А"}, format="json"
    ).json()
    r = admin_client.patch(
        f"/api/contacts/{c['id']}/",
        {"channels": [{"kind": "address", "value": "Алматы"}]},
        format="json",
    )
    assert r.status_code == 200 and [x["kind"] for x in r.json()["channels"]] == ["address"]
    r = admin_client.patch(f"/api/contacts/{c['id']}/", {"channels": []}, format="json")
    assert r.json()["channels"] == []


# --- адреса: факс, сайт, e-mail ---


def test_address_fax_site_email(admin_client, company):
    carrier = make_carrier(company)
    r = admin_client.post(
        "/api/addresses/",
        {
            "carrier": carrier.pk,
            "kind": "postal",
            "city": "Алматы",
            "postal_code": "050000",
            "fax": "+7 727 000 00 00",
            "website": "https://example.kz",
            "email": "info@example.kz",
            "lat": "43.25",
            "lng": "76.9",
        },
        format="json",
    )
    assert r.status_code == 201, r.content
    d = r.json()
    assert d["fax"] and d["website"] == "https://example.kz" and d["email"] == "info@example.kz"


# --- банковские счета ---


def test_currency_default_account_rules(admin_client, company):
    client = make_client(company)
    bank = first_hv(company, "bank")

    def add(**kw):
        r = admin_client.post("/api/bank-accounts/", {"client": client.pk, **kw}, format="json")
        assert r.status_code == 201, r.content
        return r.json()

    a = add(
        bank_ref=bank.pk,
        iban="KZ1",
        currency="KZT",
        swift="HSBKKZKX",
        transit_account="T1",
        corr_account="C1",
        correspondent_bank="Citi",
    )
    assert a["bank"] == bank.name and a["is_currency_default"] is True
    assert a["swift"] == "HSBKKZKX" and a["correspondent_bank"] == "Citi"
    b = add(bank="Другой", iban="KZ2", currency="KZT")
    assert b["is_currency_default"] is False  # в KZT основной уже есть
    usd = add(bank="Третий", iban="KZ3", currency="USD")
    assert usd["is_currency_default"] is True  # первый в своей валюте
    r = admin_client.patch(
        f"/api/bank-accounts/{b['id']}/", {"is_currency_default": True}, format="json"
    )
    assert r.status_code == 200
    rows = {x["id"]: x for x in admin_client.get(f"/api/bank-accounts/?client={client.pk}").json()}
    assert rows[b["id"]]["is_currency_default"] and not rows[a["id"]]["is_currency_default"]
    # удалили основной в валюте - основным становится оставшийся
    assert admin_client.delete(f"/api/bank-accounts/{b['id']}/").status_code == 204
    rows = {x["id"]: x for x in admin_client.get(f"/api/bank-accounts/?client={client.pk}").json()}
    assert rows[a["id"]]["is_currency_default"]


def test_account_for_currency_picks_currency_default(company):
    from apps.forwarding.requisites import account_for_currency, save_account

    client = make_client(company)
    with tenant_context(company.id):
        kzt = save_account(BankAccount(client=client, bank="K", iban="1", currency="KZT"))
        usd = save_account(BankAccount(client=client, bank="U", iban="2", currency="USD"))
        assert account_for_currency(client, "USD").pk == usd.pk
        assert account_for_currency(client, "EUR").pk == kzt.pk  # нет такой валюты - по умолчанию
        assert account_for_currency(client, "").pk == kzt.pk


# --- документы контрагента ---


def test_contract_document_fields_default_and_status(admin_client, company):
    client = make_client(company)
    kind = first_hv(company, "party_document_kind", code="supplement")
    base = {"client": client.pk, "number": "Д-1", "date": "2026-01-10", "currency": "usd"}
    r = admin_client.post(
        "/api/contracts/", {**base, "doc_type": kind.pk, "is_default": True}, format="json"
    )
    assert r.status_code == 201, r.content
    d = r.json()
    assert d["kind"] == "supplement" and d["currency"] == "USD" and d["is_default"] is True
    assert d["status_name"] == "Черновик"
    r2 = admin_client.post(
        "/api/contracts/", {**base, "number": "Д-2", "is_default": True}, format="json"
    )
    assert r2.status_code == 201
    rows = {
        x["id"]: x
        for x in admin_client.get(f"/api/contracts/?client={client.pk}").json()["results"]
    }
    assert rows[r2.json()["id"]]["is_default"] and not rows[d["id"]]["is_default"]
    bad = admin_client.post(
        "/api/contracts/", {**base, "number": "Д-3", "currency": "тенге"}, format="json"
    )
    assert bad.status_code == 400


def test_contracts_write_needs_tariff_feature_but_read_stays_open(admin_client, company):
    """Документы контрагента - функция тарифа: без неё запись закрыта, выбор договора работает."""
    from apps.billing.models import Plan
    from apps.billing.services import get_subscription

    client = make_client(company)
    body = {"client": client.pk, "number": "Д-9", "date": "2026-01-10"}
    created = admin_client.post("/api/contracts/", body, format="json")
    assert created.status_code == 201
    cid = created.json()["id"]
    plan = get_subscription(company.id).plan
    Plan.objects.filter(pk=plan.pk).update(features={})
    for response in (
        admin_client.post("/api/contracts/", {**body, "number": "Д-10"}, format="json"),
        admin_client.patch(f"/api/contracts/{cid}/", {"title": "x"}, format="json"),
        admin_client.delete(f"/api/contracts/{cid}/"),
        admin_client.post(f"/api/contracts/{cid}/issue/"),
    ):
        assert response.status_code == 403
        assert response.json()["code"] == "feature_unavailable"
    listed = admin_client.get(f"/api/contracts/?client={client.pk}&active=1")
    assert listed.status_code == 200 and listed.json()["count"] == 1
    assert admin_client.get(f"/api/contracts/{cid}/").status_code == 200


def test_contract_file_upload_download_and_remove(admin_client, company):
    from django.core.files.uploadedfile import SimpleUploadedFile

    client = make_client(company)
    c = admin_client.post(
        "/api/contracts/",
        {"client": client.pk, "number": "Ф-1", "date": "2026-02-01"},
        format="json",
    ).json()
    url = f"/api/contracts/{c['id']}/file/"
    bad = admin_client.post(url, {"file": SimpleUploadedFile("x.exe", b"MZ")}, format="multipart")
    assert bad.status_code == 400
    ok = admin_client.post(
        url, {"file": SimpleUploadedFile("scan.pdf", b"%PDF-1.4 test")}, format="multipart"
    )
    assert ok.status_code == 200 and ok.json()["has_file"] and ok.json()["file_name"] == "scan.pdf"
    got = admin_client.get(url)
    assert got.status_code == 200 and b"".join(got.streaming_content) == b"%PDF-1.4 test"
    assert admin_client.delete(url).json()["has_file"] is False
    assert admin_client.get(url).status_code == 400


def test_carrier_contract_lists_linked_trips(admin_client, company):
    _, ids = make_cargos(company)
    carrier = make_carrier(company)
    c = admin_client.post(
        "/api/contracts/",
        {"carrier": carrier.pk, "number": "П-1", "date": "2026-02-01"},
        format="json",
    ).json()
    trip = admin_client.post(
        TRIPS, {"consignments": ids, "carrier": carrier.pk}, format="json"
    ).json()
    r = admin_client.patch(f"{TRIPS}{trip['id']}/", {"contract": c["id"]}, format="json")
    assert r.status_code == 200, r.content
    row = admin_client.get(f"/api/contracts/{c['id']}/").json()
    assert row["trips_count"] == 1 and row["trips"][0]["id"] == trip["id"]


# --- транспорт перевозчика ---


def test_carrier_vehicles_crud(admin_client, company):
    carrier = make_carrier(company)
    tp = first_hv(company, "transport_type")
    grp = first_hv(company, "transport_group")
    r = admin_client.post(
        "/api/carrier-vehicles/",
        {
            "carrier": carrier.pk,
            "plate": "b 777 klm",
            "vehicle_type": tp.pk,
            "transport_group": grp.pk,
            "capacity_t": "20",
            "volume_m3": "86",
            "driver_name": "Ким Андрей",
            "driver_phone": "87073000100",
        },
        format="json",
    )
    assert r.status_code == 201, r.content
    d = r.json()
    assert d["plate"] == "B 777 KLM" and d["vehicle_type_name"] == tp.name
    assert d["driver_phone"].startswith("+7")
    dup = admin_client.post(
        "/api/carrier-vehicles/", {"carrier": carrier.pk, "plate": "B 777 KLM"}, format="json"
    )
    assert dup.status_code == 400 and "plate" in dup.json()
    assert (
        admin_client.get(f"/api/carrier-vehicles/?carrier={carrier.pk}").json()[0]["id"] == d["id"]
    )
    assert admin_client.get("/api/carrier-vehicles/").status_code == 400
    r = admin_client.patch(f"/api/carrier-vehicles/{d['id']}/", {"capacity_t": "25"}, format="json")
    assert r.status_code == 200 and r.json()["capacity_t"] == "25.00"
    assert admin_client.delete(f"/api/carrier-vehicles/{d['id']}/").status_code == 204


def test_carrier_vehicles_closed_when_fleet_or_forwarding_off(admin_client, company):
    """ТС перевозчика: только forwarding без fleet (с автопарком ТС берутся из автопарка)."""
    from apps.billing.testing import grant_plan_access
    from apps.core.module_services import enabled_module_codes, set_company_modules

    carrier = make_carrier(company)
    url = f"/api/carrier-vehicles/?carrier={carrier.pk}"
    assert admin_client.get(url).status_code == 200
    grant_plan_access(company, modules=["fleet"])
    r = admin_client.get(url)
    assert r.status_code == 403 and r.json()["code"] == "carrier_vehicles_unavailable"
    r = admin_client.post(
        "/api/carrier-vehicles/", {"carrier": carrier.pk, "plate": "A 1 B"}, format="json"
    )
    assert r.status_code == 403
    codes = [m for m in enabled_module_codes(company.id) if m not in ("fleet", "forwarding")]
    set_company_modules(company, codes)
    assert admin_client.get(url).json()["code"] == "module_disabled"


# --- документы: подписант, коды, счёт по валюте ---


def test_document_context_has_signer_codes_and_currency_account(company):
    from apps.documents.context import _party
    from apps.forwarding.requisites import save_account

    client = make_client(company)
    with tenant_context(company.id):
        Client.objects.filter(pk=client.pk).update(
            inn="7701", full_name="Полное имя", main_code="inn", kpp="K1"
        )
        client.refresh_from_db()
        Contact.objects.create(client=client, name="Первый", position="Бухгалтер")
        Contact.objects.create(
            client=client,
            name="Директор",
            position="Директор",
            document_name="Иванов И. И.",
            is_signer=True,
        )
        save_account(BankAccount(client=client, bank="KZT-банк", iban="K1", currency="KZT"))
        save_account(
            BankAccount(client=client, bank="USD-банк", iban="U1", currency="USD", swift="SWF1")
        )
        usd = _party(client, "USD")
        kzt = _party(client, "KZT")
        plain = _party(client, "")
    assert usd["bank"] == "USD-банк" and usd["swift"] == "SWF1"
    assert kzt["bank"] == "KZT-банк" and plain["bank"] == "KZT-банк"
    assert usd["signer_name"] == "Иванов И. И." and usd["signer_position"] == "Директор"
    assert usd["full_name"] == "Полное имя" and usd["main_code"] == "7701"
    assert usd["main_code_label"] == "ИНН" and usd["kpp"] == "K1"
    assert usd["contact"]["name"] == "Первый"  # основной контакт - первый созданный


def test_signer_empty_when_no_signer_contact(company):
    from apps.documents.context import _party

    client = make_client(company)
    with tenant_context(company.id):
        Contact.objects.create(client=client, name="Единственный")
        p = _party(client, "")
    assert p["signer_name"] == "" and p["contact"]["name"] == "Единственный"
