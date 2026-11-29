"""Telegram: подключение общего бота, привязка чата по коду, доставка, защита от перебора."""

import pytest

from apps.core.models import User
from apps.core.tenancy import tenant_context
from apps.drivers.tests.test_mobile import trip_for
from apps.notifications import telegram
from apps.notifications.models import (
    DeliveryLog,
    TelegramBot,
    TelegramChat,
)

pytestmark = pytest.mark.django_db

PLATFORM = "/api/platform/telegram/"
LINK = "/api/notifications/telegram/"
TOKEN = "123456:SECRET-TOKEN-VALUE"


class FakeTelegram:
    """Подмена Bot API: записывает вызовы, по сети не ходит."""

    def __init__(self):
        self.calls = []
        self.fail_send = None  # TelegramError для sendMessage

    def __call__(self, token, method, payload=None, timeout=6):
        self.calls.append((method, payload or {}, token))
        if method == "getMe":
            if token != TOKEN:
                raise telegram.TelegramError("Unauthorized", status=401)
            return {"username": "logistix_bot"}
        if method == "sendMessage" and self.fail_send:
            raise self.fail_send
        return {}

    def sent(self):
        return [p for m, p, _ in self.calls if m == "sendMessage"]


@pytest.fixture
def tg(monkeypatch):
    fake = FakeTelegram()
    monkeypatch.setattr(telegram, "api_call", fake)
    return fake


def connect(platform_api):
    return platform_api.put(PLATFORM, {"token": TOKEN}, format="json")


def webhook_url():
    row = TelegramBot.objects.first()
    return f"/api/telegram/webhook/{row.webhook_path}/", row.webhook_secret


def post_update(client, text, chat_id=555, secret=None, path=None):
    url, header = webhook_url()
    if path:
        url = path
    return client.post(
        url,
        {
            "message": {
                "chat": {"id": chat_id, "type": "private", "first_name": "Иван"},
                "text": text,
            }
        },
        format="json",
        HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=header if secret is None else secret,
    )


def link_driver(drv_api, anon, chat_id=555):
    code = drv_api.post(LINK).json()["code"]
    post_update(anon, f"/start {code}", chat_id)
    return code


def test_platform_connects_bot_token_is_write_only(platform_api, tg):
    assert platform_api.get(PLATFORM).json()["configured"] is False
    bad = platform_api.put(PLATFORM, {"token": "wrong"}, format="json")
    assert bad.status_code == 400 and "wrong" not in str(bad.content)
    ok = connect(platform_api)
    assert ok.status_code == 200
    body = ok.json()
    assert body["configured"] and body["bot_username"] == "logistix_bot" and body["webhook_ok"]
    assert TOKEN not in str(body)
    methods = [m for m, _, _ in tg.calls]
    assert methods[-2:] == ["getMe", "setWebhook"]
    hook = next(p for m, p, _ in tg.calls if m == "setWebhook")
    assert hook["url"].endswith("/") and "/api/telegram/webhook/" in hook["url"]
    assert hook["secret_token"] and TOKEN not in hook["url"]
    stored = TelegramBot.objects.first().token_enc
    assert stored and TOKEN not in stored  # хранится зашифрованным
    off = platform_api.delete(PLATFORM).json()
    assert off["configured"] is False


def test_only_platform_owner_manages_bot(make_platform_client, nc, tg):
    admin, _ = make_platform_client("admin")
    assert admin.get(PLATFORM).status_code == 200  # просмотр
    assert admin.put(PLATFORM, {"token": TOKEN}, format="json").status_code == 403
    _, api, _, _ = nc
    assert api.get(PLATFORM).status_code in (401, 403)  # компания платформенного не видит


def test_webhook_needs_both_secrets(platform_api, nc, tg):
    from rest_framework.test import APIClient

    connect(platform_api)
    anon = APIClient()
    assert post_update(anon, "123", secret="wrong").status_code == 403
    assert post_update(anon, "123", path="/api/telegram/webhook/nope/").status_code == 403
    assert post_update(anon, "/start").status_code == 200


def test_link_by_code_then_notifications_arrive_in_telegram(platform_api, nc, tg):
    from rest_framework.test import APIClient

    company, api, driver, drv_api = nc
    assert drv_api.get(LINK).json()["available"] is False  # бот не подключён
    assert drv_api.post(LINK).status_code == 400
    connect(platform_api)
    state = drv_api.get(LINK).json()
    assert state["available"] and not state["linked"] and state["bot_username"] == "logistix_bot"
    made = drv_api.post(LINK).json()
    assert len(made["code"]) == 6 and made["link"].endswith(f"?start={made['code']}")
    anon = APIClient()
    post_update(anon, made["code"])  # код без /start тоже принимается
    assert drv_api.get(LINK).json()["linked"] is True
    assert "Чат привязан" in tg.sent()[-1]["text"]
    assert post_update(anon, made["code"], chat_id=777).status_code == 200  # код одноразовый
    assert TelegramChat.objects.count() == 1
    # событие рейса: приходит и в колокольчик, и в чат
    trip = trip_for(api, company, driver)
    msg = tg.sent()[-1]
    assert msg["chat_id"] == 555 and trip["number"] in msg["text"]
    assert msg["reply_markup"]["inline_keyboard"][0][0]["url"].endswith("/driver")
    with tenant_context(company.id):
        assert DeliveryLog.objects.filter(ok=True).count() == 1
    # выключили Telegram в личных настройках - в чат не идёт
    drv_api.put(
        "/api/notifications/preferences/",
        {"channel_app": True, "channel_telegram": False},
        format="json",
    )
    before = len(tg.sent())
    trip_for(api, company, driver)
    assert len(tg.sent()) == before
    # правило компании без Telegram
    drv_api.put(
        "/api/notifications/preferences/",
        {"channel_app": True, "channel_telegram": True},
        format="json",
    )
    api.patch(
        "/api/notifications/rules/",
        {"event": "trip.assigned", "channel_telegram": False},
        format="json",
    )
    trip_for(api, company, driver)
    assert len(tg.sent()) == before
    # отвязка
    assert drv_api.delete(LINK).json()["linked"] is False


def test_wrong_codes_block_the_chat_and_codes_expire(platform_api, nc, tg):
    from datetime import timedelta

    from django.utils import timezone
    from rest_framework.test import APIClient

    company, api, driver, drv_api = nc
    connect(platform_api)
    anon = APIClient()
    for _ in range(5):
        post_update(anon, "000000", chat_id=999)
    code = drv_api.post(LINK).json()["code"]
    post_update(anon, code, chat_id=999)  # чат заблокирован: даже верный код не принимается
    assert "Слишком много" in tg.sent()[-1]["text"]
    assert drv_api.get(LINK).json()["linked"] is False
    # просроченный код
    from apps.notifications.models import TelegramLinkCode

    TelegramLinkCode.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
    post_update(anon, code, chat_id=1001)
    assert drv_api.get(LINK).json()["linked"] is False
    assert "неверный или устарел" in tg.sent()[-1]["text"]


def test_blocked_bot_unlinks_chat_and_logs_failure(platform_api, nc, tg):
    from rest_framework.test import APIClient

    company, api, driver, drv_api = nc
    connect(platform_api)
    link_driver(drv_api, APIClient())
    tg.fail_send = telegram.TelegramError(
        "Forbidden: bot was blocked by the user", status=403, blocked=True
    )
    trip_for(api, company, driver)  # основное действие проходит, сбой доставки не роняет его
    assert not TelegramChat.objects.exists()
    with tenant_context(company.id):
        row = DeliveryLog.objects.get()
    assert row.ok is False and "blocked" in row.error
    assert User.objects.filter(pk=driver.user_id).exists()
