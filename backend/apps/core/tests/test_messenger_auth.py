"""Вход и регистрация через Telegram и WhatsApp: номер подтверждает сам человек, без СМС."""

import hashlib
import hmac
import io
import json
from datetime import timedelta

import pytest
from django.core.cache import cache
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.billing.models import Plan
from apps.core import messenger_auth, signup
from apps.core.api.auth import issue_tokens
from apps.core.models import (
    Company,
    Membership,
    MessengerLogin,
    SignupContact,
    SignupSettings,
    User,
    WhatsAppChannel,
)
from apps.notifications import bot, telegram
from apps.notifications.models import TelegramBot, TelegramChat
from apps.ocr import crypto

pytestmark = pytest.mark.django_db

START, CHECK, SIGNUP = "/api/auth/messenger/", "/api/auth/messenger/check/", "/api/auth/signup/"
HOOK = "/api/whatsapp/webhook/"
CHROME = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36"
PASSWORD = "Solo-pass-2026!x"
SOLO = {
    "activity": "solo", "full_name": "Ержан Тестов", "consent": True, "password": PASSWORD,
}  # fmt: skip
BIN = "123456789013"


@pytest.fixture
def sent(monkeypatch):
    out = []
    monkeypatch.setattr(
        telegram, "api_call", lambda token, method, payload=None, timeout=6: out.append(payload)
    )
    return out


@pytest.fixture
def entry(db, sent):
    cache.clear()
    plan = Plan.objects.filter(code="start").first()
    Plan.objects.filter(pk=plan.pk).update(
        code="solo", modules=["logistics", "finance", "fleet", "drivers", "driver_app"]
    )
    SignupSettings.objects.all().delete()
    SignupSettings.objects.create(enabled=True, plan_code="solo", company_plan_code="solo")
    TelegramBot.objects.create(
        token_enc=crypto.encrypt("1:x"), bot_username="logi_bot", webhook_ok=True
    )
    WhatsAppChannel.objects.create(
        phone="77000000001", app_secret_enc=crypto.encrypt("meta"), verify_token="vt",
        webhook_ok=True,
    )  # fmt: skip
    return APIClient(HTTP_USER_AGENT=CHROME)


def begin(api, channel="telegram"):
    data = api.post(START, {"channel": channel}, format="json").json()
    return data["secret"], MessengerLogin.objects.latest("id")


def tg(chat_id, *, text="", phone=None, owner=None):
    message = {"chat": {"id": chat_id, "type": "private"}, "from": {"id": chat_id}}
    if phone is not None:
        message["contact"] = {"phone_number": phone, "user_id": owner or chat_id}
    bot.handle_update({"message": {**message, "text": text}})


def confirm(api, phone="77005550102", chat_id=501):
    secret, row = begin(api)
    tg(chat_id, text=f"/start login_{row.code}")
    tg(chat_id, phone=phone)
    return secret


def check(api, secret):
    return api.post(CHECK, {"secret": secret}, format="json")


def wa(api, text, sender="77005550102", key="meta"):
    value = {"messages": [{"from": sender, "type": "text", "text": {"body": text}}]}
    body = json.dumps({"entry": [{"changes": [{"value": value}]}]}).encode()
    sign = "sha256=" + hmac.new(key.encode(), body, hashlib.sha256).hexdigest()
    return api.post(HOOK, body, content_type="application/json", HTTP_X_HUB_SIGNATURE_256=sign)


def test_buttons_only_for_connected_channels(entry):
    assert entry.get(SIGNUP).json()["channels"] == ["telegram", "whatsapp"]
    WhatsAppChannel.objects.update(webhook_ok=False)
    TelegramBot.objects.update(webhook_ok=False)
    assert entry.get(SIGNUP).json()["channels"] == []
    assert entry.post(START, {"channel": "telegram"}, format="json").status_code == 400


def test_telegram_signs_up_solo_and_logs_in_next_time(entry, sent):
    secret, row = begin(entry)
    assert check(entry, secret).json() == {"status": "waiting"}
    tg(501, text=f"/start login_{row.code}")
    assert "Chrome, Windows" in sent[-1]["text"]
    assert sent[-1]["reply_markup"]["keyboard"][0][0]["request_contact"] is True
    tg(501, phone="77005550102")
    assert check(entry, secret).json() == {
        "status": "new", "phone": "+77005550102", "channel": "telegram",
    }  # fmt: skip
    # номер в анкете игнорируется: берётся подтверждённый
    done = entry.post(
        SIGNUP, {**SOLO, "phone": "+77009999999", "secret": secret, "marketing": True},
        format="json",
    )  # fmt: skip
    assert done.status_code == 201, done.content
    assert done.json()["review"] == "approved" and done.json()["access"]
    user = User.objects.get(phone="+77005550102")
    assert user.check_password(PASSWORD)  # потом можно войти и по номеру с паролем
    contact = SignupContact.objects.get(user=user)
    assert contact.verified_via == "telegram" and contact.marketing_at and contact.terms_at
    assert TelegramChat.objects.get(user=user).chat_id == 501
    # секрет одноразовый
    assert check(entry, secret).json() == {"status": "expired"}
    again = entry.post(SIGNUP, {**SOLO, "secret": secret}, format="json")
    assert again.status_code == 400
    assert check(entry, confirm(entry)).json()["access"]


def test_someone_elses_contact_is_refused(entry):
    secret, row = begin(entry)
    tg(501, text=f"/start login_{row.code}")
    tg(501, phone="77005550102", owner=777)  # переслан из записной книжки
    assert check(entry, secret).json() == {"status": "waiting"}


def test_second_chat_cannot_take_over_the_attempt(entry):
    secret, row = begin(entry)
    tg(501, text=f"/start login_{row.code}")
    tg(502, text=f"/start login_{row.code}")
    tg(502, phone="77005550199")
    assert check(entry, secret).json() == {"status": "waiting"}


@pytest.mark.parametrize("raw", ["6581234567", "+996700123456", "8613800138000"])
def test_foreign_number_is_not_mistaken_for_plus_seven(entry, raw):
    assert check(entry, confirm(entry, phone=raw)).json() == {
        "status": "failed", "reason": "foreign",
    }  # fmt: skip


def test_expired_attempt(entry):
    secret, row = begin(entry)
    MessengerLogin.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    tg(501, text=f"/start login_{row.code}")
    tg(501, phone="77005550102")
    assert check(entry, secret).json() == {"status": "expired"}


def test_code_from_message_is_not_enough(entry):
    _, row = begin(entry)
    tg(501, text=f"/start login_{row.code}")
    tg(501, phone="77005550102")
    assert check(entry, row.code).json() == {"status": "expired"}


def test_platform_account_needs_password(entry):
    User.objects.create_user(phone="+77005550102", password="x", platform_role="owner")
    assert check(entry, confirm(entry)).json() == {"status": "password"}


def test_disabled_user_does_not_log_in(entry, make_company):
    _, admin, _ = make_company("X", modules=["logistics"])
    User.objects.filter(pk=admin.pk).update(phone="+77005550102", is_active=False)
    assert check(entry, confirm(entry)).status_code == 403


def test_attempts_per_ip_are_limited(entry, monkeypatch):
    monkeypatch.setattr(messenger_auth, "MAX_PER_IP_HOUR", 2)
    codes = [entry.post(START, {"channel": "telegram"}, format="json").status_code for _ in "123"]
    assert codes == [201, 201, 429]


def test_whatsapp_confirms_by_incoming_message_and_sends_nothing(entry, sent):
    data = entry.post(START, {"channel": "whatsapp"}, format="json").json()
    code = MessengerLogin.objects.latest("id").code
    assert data["link"].startswith("https://wa.me/77000000001?text=") and code in data["link"]
    assert wa(entry, f"Подтверждаю вход: {code}", key="wrong").status_code == 403
    assert check(entry, data["secret"]).json() == {"status": "waiting"}
    assert wa(entry, f"Подтверждаю вход: {code}").status_code == 200
    assert check(entry, data["secret"]).json()["phone"] == "+77005550102"
    assert sent == []


def test_whatsapp_hidden_number(entry):
    secret, row = begin(entry, "whatsapp")
    wa(entry, f"код {row.code}", sender="")
    assert check(entry, secret).json() == {"status": "failed", "reason": "hidden"}


def test_whatsapp_address_check_turns_the_button_on(entry):
    WhatsAppChannel.objects.update(webhook_ok=False)
    q = {"hub.mode": "subscribe", "hub.challenge": "1158201444"}
    assert entry.get(HOOK, {**q, "hub.verify_token": "bad"}).status_code == 403
    ok = entry.get(HOOK, {**q, "hub.verify_token": "vt"})
    assert ok.status_code == 200 and ok.content == b"1158201444"
    assert WhatsAppChannel.objects.get().webhook_ok


def test_without_messenger_even_solo_waits_and_approval_marks_number(entry):
    body = {**SOLO, "phone": "87005550102", "password": "Solo-pass-2026!x"}
    done = entry.post(SIGNUP, body, format="json").json()
    assert done["review"] == "pending" and "access" not in done
    contact = SignupContact.objects.get()
    assert contact.verified_via == "" and contact.marketing_at is None
    signup.review_company(contact.company, "approved")
    contact.refresh_from_db()
    assert contact.verified_via == "manual" and contact.verified_at


def test_approval_is_reported_to_telegram(entry, sent, django_capture_on_commit_callbacks):
    body = {**SOLO, "activity": "carrier", "company_name": "ТОО Тест", "bin": BIN}
    done = entry.post(SIGNUP, {**body, "secret": confirm(entry)}, format="json")
    assert done.status_code == 201, done.content
    assert done.json()["review"] == "pending" and "access" not in done.json()
    with django_capture_on_commit_callbacks(execute=True):
        signup.review_company(Company.objects.get(name="ТОО Тест"), "approved")
    assert sent[-1]["chat_id"] == 501 and "доступ открыт" in sent[-1]["text"]


def test_company_with_confirmed_phone_enters_at_once_when_approval_is_off(entry):
    SignupSettings.objects.update(company_approval=False)
    body = {**SOLO, "activity": "carrier", "company_name": "ТОО Тест", "bin": BIN}
    done = entry.post(SIGNUP, {**body, "secret": confirm(entry)}, format="json").json()
    assert done["review"] == "approved" and done["access"]


@pytest.mark.parametrize(
    "value,ok", [(BIN, True), ("971240001315", True), ("123456789012", False), ("1" * 12, False)]
)
def test_bin_check_digit(value, ok):
    assert signup.valid_bin(value) is ok


def test_same_bin_twice(entry):
    Company.objects.create(name="Старая", bin=BIN, review=Company.REJECTED)
    body = {**SOLO, "activity": "carrier", "company_name": "ТОО Тест", "bin": BIN}
    first = entry.post(SIGNUP, {**body, "secret": confirm(entry)}, format="json")
    assert first.status_code == 201, first.content
    second = entry.post(
        SIGNUP, {**body, "secret": confirm(entry, "77005550103", 502)}, format="json"
    )
    assert second.status_code == 400 and "bin" in second.content.decode()


def owner_api(role="owner"):
    user = User.objects.create_user(email=f"{role}@x.kz", password="x", platform_role=role)
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, mfa=True)['access']}")
    return api


def test_contacts_list_filters_and_excel(entry):
    body = {**SOLO, "secret": confirm(entry), "full_name": "=Ержан"}
    entry.post(SIGNUP, body, format="json")
    assert entry.get("/api/platform/contacts/").status_code in (401, 403)
    api = owner_api()
    row = api.get("/api/platform/contacts/", {"search": "8 700 555 01 02"}).json()["results"][0]
    assert row["phone"] == "+77005550102" and row["verified_via"] == "telegram"
    assert api.get("/api/platform/contacts/", {"via": "none"}).json()["count"] == 0
    assert api.get("/api/platform/contacts/", {"marketing": "true"}).json()["count"] == 0
    book = load_workbook(io.BytesIO(api.get("/api/platform/contacts/export/").content))
    cells = [c.value for c in list(book.active.rows)[1]]
    assert cells[0].startswith("'=") and cells[1] == "77005550102"


def test_whatsapp_settings_do_not_return_the_secret(entry):
    WhatsAppChannel.objects.all().delete()
    api, url = owner_api(), "/api/platform/whatsapp/"
    assert api.put(url, {"phone": "+7 700 000 00 01"}, format="json").status_code == 400
    body = {"phone": "+7 700 000 00 01", "app_secret": "topsecret"}
    saved = api.put(url, body, format="json")
    assert saved.json()["configured"] and saved.json()["verify_token"]
    assert "topsecret" not in saved.content.decode()
    admin = owner_api("admin")
    assert admin.get(url).json()["verify_token"] == ""
    assert admin.put(url, {"phone": "+77000000001"}, format="json").status_code == 403
    assert api.delete(url).json()["configured"] is False


def test_terms_text_is_public(entry):
    assert entry.get("/api/auth/terms/").json() == {"text": ""}
    owner_api().patch("/api/platform/signup/", {"terms_text": " Условия "}, format="json")
    assert entry.get("/api/auth/terms/").json() == {"text": "Условия"}
    assert entry.get(SIGNUP).json()["terms"] is True


def test_password_is_required_with_confirmed_number(entry):
    body = {**SOLO, "password": "", "secret": confirm(entry)}
    refused = entry.post(SIGNUP, body, format="json")
    assert refused.status_code == 400 and "password" in refused.json()


def test_person_without_a_company(entry):
    body = {**SOLO, "activity": "carrier", "person": True, "secret": confirm(entry)}
    for wrong in ("", "971240001315"):  # пусто; БИН вместо ИИН
        refused = entry.post(SIGNUP, {**body, "bin": wrong}, format="json")
        assert refused.status_code == 400 and "bin" in refused.json()
    done = entry.post(SIGNUP, {**body, "bin": "900101300017"}, format="json")
    assert done.status_code == 201, done.content
    contact = SignupContact.objects.get(user__phone="+77005550102")
    assert contact.person and contact.company.name == "Ержан Тестов"


def test_first_password_without_the_old_one(entry):
    body = {**SOLO, "secret": confirm(entry)}
    api = APIClient()
    token = entry.post(SIGNUP, body, format="json").json()["access"]
    user = User.objects.get(phone="+77005550102")
    user.set_unusable_password()  # запись, заведённая без пароля
    user.save(update_fields=["password"])
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    assert api.get("/api/session/").json()["user"]["has_password"] is False
    new = {"new_password": "Mine-pass-2026!x"}
    changed = api.post("/api/auth/password/", new, format="json")
    assert changed.status_code == 200, changed.content
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {changed.json()['access']}")
    again = api.post("/api/auth/password/", {"new_password": "Other-pass-2026!x"}, format="json")
    assert again.status_code == 400


def test_delete_company_closes_login_and_frees_phone(entry):
    body = {**SOLO, "secret": confirm(entry)}
    access = entry.post(SIGNUP, body, format="json").json()["access"]
    api, member = owner_api(), APIClient(HTTP_AUTHORIZATION=f"Bearer {access}")
    assert member.get("/api/auth/me/").status_code == 200
    company = Company.objects.get(name="Ержан Тестов")
    url = f"/api/platform/companies/{company.pk}/"
    assert owner_api("admin").delete(url).status_code == 403
    assert api.delete(url).status_code == 204
    assert api.delete(url).status_code == 404
    assert member.get("/api/auth/me/").status_code in (401, 403)
    assert not SignupContact.objects.exists() and not TelegramChat.objects.exists()
    ids = [c["id"] for c in api.get("/api/platform/companies/", {"page_size": 100}).json()["results"]]
    assert company.pk not in ids
    # номер свободен: тот же человек регистрируется заново
    again = entry.post(SIGNUP, {**SOLO, "phone": "+77005550102"}, format="json")
    assert again.status_code == 201


def test_delete_contact_with_and_without_colleagues(entry):
    entry.post(SIGNUP, {**SOLO, "secret": confirm(entry)}, format="json")
    api, contact = owner_api(), SignupContact.objects.get()
    colleague = User.objects.create_user(phone="+77005550999", password="x")
    company, url = contact.company, f"/api/platform/contacts/{contact.pk}/"
    second = Membership.objects.create(user=colleague, company=company)
    assert api.get("/api/platform/contacts/").json()["results"][0]["has_colleagues"] is True
    assert "единственный администратор" in str(api.delete(url).json())
    second.role = Membership.objects.get(user=contact.user).role
    second.save()
    assert api.delete(url).status_code == 204
    company.refresh_from_db()
    contact.user.refresh_from_db()
    assert company.review == "approved" and not contact.user.is_active and not contact.user.phone
    assert Membership.objects.get(user=colleague).is_active
    # последний человек уходит вместе с компанией; учётку Центра управления удалить нельзя
    last = SignupContact.objects.create(user=colleague, company=company)
    User.objects.filter(pk=colleague.pk).update(platform_role="admin")
    assert api.delete(f"/api/platform/contacts/{last.pk}/").status_code == 400
    User.objects.filter(pk=colleague.pk).update(platform_role="")
    assert api.delete(f"/api/platform/contacts/{last.pk}/").status_code == 204
    company.refresh_from_db()
    assert company.review == "deleted"
