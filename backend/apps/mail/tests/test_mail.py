"""Почта компании: ящик (шифрование пароля), SSRF, шаблоны, отправка, права, изоляция."""

import smtplib
from unittest import mock

import pytest
from django.core import mail as django_mail
from django.test import override_settings

from apps.core.audit.models import AuditLog
from apps.core.tenancy import tenant_context
from apps.forwarding.tests.test_orders import make_client, make_order
from apps.forwarding.tests.test_parties import client_with_role
from apps.mail import crypto
from apps.mail import services as _services
from apps.mail.models import MailAccount, MailMessage

REAL_GUARD = _services.ensure_public_host  # до подмены в фикстуре

pytestmark = pytest.mark.django_db

ACCOUNTS = "/api/mail/accounts/"
MESSAGES = "/api/mail/messages/"
TEMPLATES = "/api/mail/templates/"
GOOD = {
    "host": "smtp.example.com", "port": 587, "security": "starttls", "username": "u",
    "password": "s3cret-pass", "from_email": "office@example.com", "from_name": "Логистика",
}  # fmt: skip


@pytest.fixture(autouse=True)
def _public_host_and_locmem():
    """Тесты не ходят в сеть: DNS-проверка подменена, письма уходят в locmem."""
    with (
        mock.patch("apps.mail.services.ensure_public_host", lambda host: None),
        override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend"),
        mock.patch(
            "apps.mail.services._connection",
            lambda account: django_mail.get_connection(
                "django.core.mail.backends.locmem.EmailBackend"
            ),
        ),
    ):
        yield


def setup_account(api, **over):
    """Первый ящик создаётся, дальше правится (ящик по умолчанию)."""
    existing = api.get(ACCOUNTS).json()
    if existing:
        r = api.patch(f"{ACCOUNTS}{existing[0]['id']}/", {**GOOD, **over}, format="json")
    else:
        r = api.post(ACCOUNTS, {**GOOD, **over}, format="json")
    assert r.status_code in (200, 201), r.content
    return r.json()


def own_account(admin_api, user, **over):
    """Ящик, привязанный к сотруднику."""
    r = admin_api.post(
        ACCOUNTS,
        {**GOOD, "from_email": f"u{user.pk}@example.com", "owner": user.pk, **over},
        format="json",
    )
    assert r.status_code == 201, r.content
    return r.json()


def send(api, **over):
    data = {"to": ["a@client.kz"], "subject": "Тема", "body": "Текст", **over}
    return api.post(MESSAGES, data, format="json")


def test_password_is_encrypted_and_never_returned(admin_client, company):
    body = setup_account(admin_client)
    assert body["has_password"] is True and "password" not in body
    assert "s3cret" not in str(admin_client.get(ACCOUNTS).json())
    with tenant_context(company.id):
        acc = MailAccount.objects.get()
        assert (
            "s3cret" not in acc.password_enc and crypto.decrypt(acc.password_enc) == "s3cret-pass"
        )
    # пустой пароль при изменении - прежний сохраняется
    admin_client.patch(
        f"{ACCOUNTS}{body['id']}/", {"password": "", "from_name": "Новое"}, format="json"
    )
    with tenant_context(company.id):
        assert crypto.decrypt(MailAccount.objects.get().password_enc) == "s3cret-pass"
    with tenant_context(company.id):
        assert "s3cret" not in str(list(AuditLog.objects.values("changes")))


def test_account_validation_ports_and_ssrf(admin_client):
    assert admin_client.post(ACCOUNTS, {**GOOD, "port": 22}, format="json").status_code == 400
    assert admin_client.post(ACCOUNTS, {**GOOD, "security": "x"}, format="json").status_code == 400


def test_ssrf_guard_rejects_private_hosts():
    from rest_framework.exceptions import ValidationError

    for host in ("127.0.0.1", "169.254.169.254", "10.0.0.5", "192.168.1.1", "localhost"):
        with pytest.raises(ValidationError):
            REAL_GUARD(host)


def test_send_records_sent_and_links(admin_client, company):
    setup_account(admin_client)
    client = make_client(company)
    order = make_order(company, client)
    r = send(admin_client, order=order.pk, client=client.pk, cc=["b@client.kz"])
    assert r.status_code == 201, r.content
    body = r.json()
    assert body["state"] == "sent" and body["sent_at"] and body["order"] == order.pk
    assert len(django_mail.outbox) == 1
    assert django_mail.outbox[0].to == ["a@client.kz"] and django_mail.outbox[0].cc == [
        "b@client.kz"
    ]
    listed = admin_client.get(f"{MESSAGES}?order={order.pk}").json()
    assert listed["count"] == 1


def test_send_failure_is_recorded_without_secrets_and_retry(admin_client):
    setup_account(admin_client)
    boom = smtplib.SMTPAuthenticationError(535, b"bad credentials")
    with mock.patch("django.core.mail.message.EmailMessage.send", side_effect=boom):
        r = send(admin_client)
    assert r.status_code == 201 and r.json()["state"] == "failed"
    assert "s3cret" not in r.json()["error"] and "SMTPAuthenticationError" in r.json()["error"]
    again = admin_client.post(f"{MESSAGES}{r.json()['id']}/send/")
    assert again.status_code == 200 and again.json()["state"] == "sent"
    assert again.json()["attempts"] == 2
    assert (
        admin_client.post(f"{MESSAGES}{r.json()['id']}/send/").status_code == 400
    )  # уже отправлено


def test_not_configured_and_draft(admin_client):
    assert send(admin_client).status_code == 409
    r = send(admin_client, send=False)
    assert r.status_code == 201 and r.json()["state"] == "draft"
    assert django_mail.outbox == []


def test_validation_of_recipients_subject_and_limits(admin_client):
    setup_account(admin_client)
    assert send(admin_client, to=[]).status_code == 400
    assert send(admin_client, to=["не-адрес"]).status_code == 400
    assert send(admin_client, to=["a@b.kz\nBcc: x@y.kz"]).status_code == 400
    assert send(admin_client, to=[f"u{i}@b.kz" for i in range(11)]).status_code == 400
    assert send(admin_client, subject="a\nb").status_code == 400
    assert send(admin_client, subject="").status_code == 400
    assert send(admin_client, order=999999).status_code == 400
    with override_settings(MAIL_DAILY_LIMIT=1):
        assert send(admin_client).status_code == 201
        assert send(admin_client).status_code == 429


def test_templates_render_placeholders(admin_client, company):
    setup_account(admin_client)
    client = make_client(company, name="ТОО Ромашка")
    order = make_order(company, client)
    t = admin_client.post(
        TEMPLATES,
        {
            "name": "Счёт",
            "subject": "Заказ {{ order_number }}",
            "body": "{{client_name}} {{ evil }}",
        },
        format="json",
    )
    assert t.status_code == 201, t.content
    dup = admin_client.post(TEMPLATES, {"name": "счёт"}, format="json")
    assert dup.status_code == 400
    r = admin_client.post(
        f"{TEMPLATES}{t.json()['id']}/render/", {"order": order.pk}, format="json"
    )
    assert r.status_code == 200
    assert order.number in r.json()["subject"] and "ТОО Ромашка" in r.json()["body"]
    assert "{{ evil }}" in r.json()["body"]  # неизвестное имя не подставляется


def test_permissions(company):
    _, admin = client_with_role(company, "Администратор")
    manager_user, manager = client_with_role(company, "Менеджер")
    _, observer = client_with_role(company, "Наблюдатель")
    _, accountant = client_with_role(company, "Бухгалтер")
    setup_account(admin)
    own_account(admin, manager_user)  # сотрудник пишет только со своего ящика
    assert manager.get(ACCOUNTS).status_code == 403  # настройка ящика - только mail.manage_account
    assert manager.post(ACCOUNTS, GOOD, format="json").status_code == 403
    assert send(manager).status_code == 201
    assert manager.get(MESSAGES).status_code == 200
    for who in (observer, accountant):
        assert send(who).status_code == 403
        assert who.get(MESSAGES).status_code == 403
        assert who.get("/api/mail/status/").status_code == 403
    assert manager.get("/api/mail/status/").json()["configured"] is True
    # менеджер подставляет шаблон в письмо, но создавать и менять шаблоны не может
    tpl = admin.post(
        TEMPLATES, {"name": "Т", "subject": "{{ company_name }}", "body": "-"}, format="json"
    ).json()
    assert manager.get(TEMPLATES).status_code == 200
    assert manager.post(f"{TEMPLATES}{tpl['id']}/render/", {}, format="json").status_code == 200
    assert manager.post(TEMPLATES, {"name": "Т2"}, format="json").status_code == 403
    assert manager.delete(f"{TEMPLATES}{tpl['id']}/").status_code == 403
    for who in (observer, accountant):
        assert who.post(f"{TEMPLATES}{tpl['id']}/render/", {}, format="json").status_code == 403


def test_isolation_between_companies(make_company):
    a, _, api_a = make_company("A")
    b, _, api_b = make_company("B")
    setup_account(api_a)
    mid = send(api_a).json()["id"]
    assert api_b.get(MESSAGES).json()["count"] == 0
    assert api_b.get(f"{MESSAGES}{mid}/").status_code == 404
    assert api_b.post(f"{MESSAGES}{mid}/send/").status_code == 404
    assert api_b.get(ACCOUNTS).json() == []
    assert send(api_b).status_code == 409  # у компании B нет ящика
    with tenant_context(b.id):
        assert MailMessage.objects.count() == 0


def test_account_name_and_send_only_roundtrip(admin_client):
    body = setup_account(admin_client)
    assert body["name"] == "" and body["send_only"] is True
    body = setup_account(admin_client, name="Основной", send_only=False)
    assert body["name"] == "Основной" and body["send_only"] is False
    assert admin_client.get(ACCOUNTS).json()[0]["name"] == "Основной"


# --- несколько ящиков, подпись, скрытая копия, файлы, привязки, «видеть только свои» ---


def test_multiple_accounts_default_and_from_selection(admin_client):
    first = setup_account(admin_client, from_email="info@example.com", signature="Иван\nМенеджер")
    assert first["is_default"] is True and first["signature"] == "Иван\nМенеджер"
    second = admin_client.post(
        ACCOUNTS, {**GOOD, "from_email": "buh@example.com", "name": "Бухгалтерия"}, format="json"
    )
    assert second.status_code == 201 and second.json()["is_default"] is False
    sid = second.json()["id"]
    # письмо без выбора уходит с ящика по умолчанию, с выбором - с выбранного
    r = send(admin_client)
    assert r.json()["from_email"] == "info@example.com"
    assert "info@example.com" in django_mail.outbox[-1].from_email
    r = send(admin_client, account=sid)
    assert r.json()["account"] == sid and "buh@example.com" in django_mail.outbox[-1].from_email
    # другой ящик становится ящиком по умолчанию: прежний сбрасывается
    admin_client.patch(f"{ACCOUNTS}{sid}/", {"is_default": True}, format="json")
    listed = {a["id"]: a for a in admin_client.get(ACCOUNTS).json()}
    assert listed[sid]["is_default"] and not listed[first["id"]]["is_default"]
    status = admin_client.get("/api/mail/status/").json()
    assert [a["id"] for a in status["accounts"] if a["is_default"]] == [sid]
    assert status["from_email"] == "buh@example.com"
    # выключенный или несуществующий ящик выбрать нельзя
    admin_client.patch(f"{ACCOUNTS}{first['id']}/", {"is_active": False}, format="json")
    assert send(admin_client, account=first["id"]).status_code == 400
    assert send(admin_client, account=999999).status_code == 400
    # удаление ящика по умолчанию передаёт «по умолчанию» оставшемуся
    assert admin_client.delete(f"{ACCOUNTS}{sid}/").status_code == 204
    assert [a["is_default"] for a in admin_client.get(ACCOUNTS).json()] == [True]


def test_account_test_endpoint_sends_to_user(admin_client, admin_user):
    acc = setup_account(admin_client)
    r = admin_client.post(f"{ACCOUNTS}{acc['id']}/test/")
    assert r.status_code == 200 and r.json()["state"] == "sent"
    assert django_mail.outbox[-1].to == [admin_user.email]


def test_bcc_and_html_body(admin_client):
    setup_account(admin_client)
    r = send(
        admin_client,
        bcc=["boss@client.kz"],
        body="",
        body_html="<p>Здравствуйте, <b>мир</b><script>alert(1)</script></p>"
        '<a href="javascript:x()">плохая</a><a href="https://ok.kz">ссылка</a>',
    )
    assert r.status_code == 201, r.content
    out = django_mail.outbox[-1]
    assert out.bcc == ["boss@client.kz"] and out.to == ["a@client.kz"]
    html = out.alternatives[0][0]
    assert "<b>мир</b>" in html and "<script" not in html and "alert" not in html
    assert "javascript:" not in html and 'href="https://ok.kz"' in html
    assert "Здравствуйте, мир" in out.body  # текстовая версия получена из HTML
    assert r.json()["bcc"] == ["boss@client.kz"]
    assert send(admin_client, bcc=["не-адрес"]).status_code == 400


def test_file_attachments_upload_and_send(admin_client):
    from django.core.files.uploadedfile import SimpleUploadedFile

    setup_account(admin_client)
    up = admin_client.post(
        "/api/mail/uploads/",
        {"file": SimpleUploadedFile("скан ттн.pdf", b"%PDF-1.4 test", "application/pdf")},
        format="multipart",
    )
    assert up.status_code == 201, up.content
    att = up.json()
    assert att["filename"] == "скан ттн.pdf" and att["kind"] == "file" and att["size"] == 13
    bad = admin_client.post(
        "/api/mail/uploads/",
        {"file": SimpleUploadedFile("virus.exe", b"MZ", "application/octet-stream")},
        format="multipart",
    )
    assert bad.status_code == 400
    r = send(admin_client, files=[att["id"]])
    assert r.status_code == 201 and r.json()["state"] == "sent", r.content
    out = django_mail.outbox[-1]
    assert [a[0] for a in out.attachments] == ["скан ттн.pdf"]
    assert out.attachments[0][1] == b"%PDF-1.4 test"
    assert r.json()["attachments"][0]["kind"] == "file"
    # файл уже привязан к письму: второй раз использовать нельзя
    assert send(admin_client, files=[att["id"]]).status_code == 400
    # привязанный файл можно скачать, убрать - нельзя
    dl = admin_client.get(f"/api/mail/uploads/{att['id']}/file/")
    assert dl.status_code == 200 and b"".join(dl.streaming_content) == b"%PDF-1.4 test"
    assert admin_client.delete(f"/api/mail/uploads/{att['id']}/").status_code == 400
    # не привязанный - убирается
    other = admin_client.post(
        "/api/mail/uploads/",
        {"file": SimpleUploadedFile("a.txt", b"x", "text/plain")},
        format="multipart",
    ).json()
    assert admin_client.delete(f"/api/mail/uploads/{other['id']}/").status_code == 204


def test_upload_size_limit(admin_client):
    from django.core.files.uploadedfile import SimpleUploadedFile

    big = SimpleUploadedFile("big.pdf", b"x" * (_services.MAX_FILE_BYTES + 1), "application/pdf")
    r = admin_client.post("/api/mail/uploads/", {"file": big}, format="multipart")
    assert r.status_code == 400


def test_carrier_link_filters_and_search(admin_client, company):
    from apps.forwarding.tests.test_trips import make_carrier

    setup_account(admin_client)
    carrier = make_carrier(company, name="ТОО Волга")
    client = make_client(company, name="ТОО Ромашка")
    send(admin_client, carrier=carrier.pk)
    send(admin_client, client=client.pk)
    send(admin_client)
    assert admin_client.get(f"{MESSAGES}?carrier={carrier.pk}").json()["count"] == 1
    assert admin_client.get(f"{MESSAGES}?client={client.pk}").json()["count"] == 1
    assert admin_client.get(f"{MESSAGES}?q=Волга").json()["count"] == 1
    body = admin_client.get(f"{MESSAGES}?carrier={carrier.pk}").json()["results"][0]
    assert body["carrier"] == carrier.pk and body["carrier_name"] == "ТОО Волга"
    assert send(admin_client, carrier=999999).status_code == 400


def test_recipients_all_contact_addresses_primary_first(admin_client, company):
    from apps.forwarding.models import ContactChannel
    from apps.forwarding.tests.test_orders import make_contact

    client = make_client(company, name="ТОО Ромашка")
    make_contact(company, client, name="Второй", email="second@client.kz")
    primary = make_contact(company, client, name="Главный", email="main@client.kz", is_primary=True)
    with tenant_context(company.id):
        ContactChannel.objects.create(contact=primary, kind="email", value="alt@client.kz")
        ContactChannel.objects.create(contact=primary, kind="phone", value="+77010000000")
        ContactChannel.objects.create(contact=primary, kind="email", value="SECOND@client.kz")
    r = admin_client.get(f"/api/mail/recipients/?client={client.pk}").json()
    assert r["to"] == ["main@client.kz", "alt@client.kz", "SECOND@client.kz"]
    assert r["party"] == {"kind": "client", "id": client.pk, "name": "ТОО Ромашка"}
    order = make_order(company, client)
    by_order = admin_client.get(f"/api/mail/recipients/?order={order.pk}").json()
    assert by_order["to"][0] == "main@client.kz"
    assert admin_client.get("/api/mail/recipients/?client=x").status_code == 400
    assert admin_client.get("/api/mail/recipients/").json() == {"to": [], "party": None}


def test_default_templates_seeded_and_extended_placeholders(admin_client, company):
    from apps.mail.models import MailTemplate

    with tenant_context(company.id):
        names = set(MailTemplate.objects.values_list("name", flat=True))
    # компания с модулем «Экспедирование» получает 4 готовых шаблона
    assert names == {
        "Счёт клиенту",
        "Заявка перевозчику",
        "Напоминание об оплате",
        "Подтверждение заказа",
    }
    client = make_client(company, name="ТОО Ромашка")
    order = make_order(company, client)
    t = admin_client.post(
        TEMPLATES,
        {
            "name": "Новый",
            "subject": "{{ route }}|{{ loading_date }}|{{ invoice_number }}",
            "body": "{{ driver_name }}",
        },
        format="json",
    ).json()
    r = admin_client.post(f"{TEMPLATES}{t['id']}/render/", {"order": order.pk}, format="json")
    assert r.status_code == 200, r.content
    assert r.json()["subject"].count("|") == 2


def test_company_without_forwarding_has_no_carrier_template(make_company):
    from apps.mail.models import MailTemplate

    company, _, _ = make_company("Без экспедирования", modules=["logistics"])
    with tenant_context(company.id):
        names = set(MailTemplate.objects.values_list("name", flat=True))
    assert "Заявка перевозчику" not in names and len(names) == 3


def test_own_only_permission_limits_messages(company, admin_client):
    from apps.core.models import Role
    from apps.core.permissions_catalog import SYSTEM_ROLES

    setup_account(admin_client)
    admin_msg = send(admin_client).json()["id"]
    with tenant_context(company.id):
        base = Role.objects.get(name="Менеджер")
        Role.objects.create(
            name="Менеджер (свои письма)", permissions=[*base.permissions, "mail.own_only"]
        )
    me, mine = client_with_role(company, "Менеджер (свои письма)")
    other_user, other = client_with_role(company, "Менеджер")
    own_account(admin_client, me)
    own_account(admin_client, other_user)
    mine_id = send(mine).json()["id"]
    other_id = send(other).json()["id"]
    # каждый сотрудник видит только письма своего ящика
    listed = mine.get(MESSAGES).json()
    assert listed["count"] == 1 and listed["results"][0]["id"] == mine_id
    assert [m["id"] for m in other.get(MESSAGES).json()["results"]] == [other_id]
    assert mine.get(f"{MESSAGES}{admin_msg}/").status_code == 404
    assert mine.get(f"{MESSAGES}{other_id}/").status_code == 404
    assert mine.post(f"{MESSAGES}{admin_msg}/send/").status_code == 404
    assert mine.get(f"{MESSAGES}authors/").json() == [{"id": me.pk, "name": me.email}]
    # Администратору право «только свои» по умолчанию не выдаётся
    assert "mail.own_only" not in SYSTEM_ROLES["Администратор"]


def test_owner_sees_everything_others_only_own_mailbox(company):
    """Все ящики и письма видит только владелец компании (роль «Администратор»); остальные -
    только свой ящик и его письма, во всех разрезах: список, поиск, карточка, вложения, повтор."""
    u1, e1 = client_with_role(company, "Менеджер")
    u2, e2 = client_with_role(company, "Менеджер")
    _, owner = client_with_role(company, "Администратор")
    shared = setup_account(owner, from_email="info@example.com")
    a1, a2 = own_account(owner, u1), own_account(owner, u2)
    m_shared = send(owner, subject="Общий ящик").json()
    m1 = send(e1, subject="Секрет первого").json()
    m2 = send(e2, subject="Второй").json()
    assert m_shared["account"] == shared["id"] and m1["account"] == a1["id"]
    # владелец: все ящики и письма
    assert len(owner.get(ACCOUNTS).json()) == 3
    assert owner.get(MESSAGES).json()["count"] == 3
    # сотрудник: свой ящик, только его письма
    assert [a["id"] for a in e1.get("/api/mail/status/").json()["accounts"]] == [a1["id"]]
    assert [m["id"] for m in e1.get(MESSAGES).json()["results"]] == [m1["id"]]
    assert e1.get(f"{MESSAGES}?q=Второй").json()["count"] == 0  # поиск не выходит за ящик
    assert e1.get(f"{MESSAGES}?q=Секрет").json()["count"] == 1
    for foreign in (m_shared["id"], m2["id"]):
        assert e1.get(f"{MESSAGES}{foreign}/").status_code == 404
        assert e1.post(f"{MESSAGES}{foreign}/send/").status_code == 404
    # чужой и общий ящики выбрать нельзя; без выбора пишется со своего
    assert send(e1, account=a2["id"]).status_code == 400
    assert send(e1, account=shared["id"]).status_code == 400
    assert send(e1).json()["account"] == a1["id"]
    # вложение чужого письма - 404
    from apps.mail.models import MailAttachment

    with tenant_context(company.id):
        att = MailAttachment.objects.create(
            company_id=company.id, message_id=m2["id"], filename="f.txt", file="x/f.txt"
        )
    assert e1.get(f"/api/mail/uploads/{att.pk}/file/").status_code == 404
    # настраивающий почту не-владелец не получает чужие ящики
    with tenant_context(company.id):
        from apps.core.models import Role

        base = Role.objects.get(name="Менеджер")
        Role.objects.create(
            name="Менеджер+почта", permissions=[*base.permissions, "mail.manage_account"]
        )
    u3, e3 = client_with_role(company, "Менеджер+почта")
    assert e3.get(ACCOUNTS).json() == []
    assert e3.get(f"{ACCOUNTS}{a1['id']}/").status_code == 404
    mine = e3.post(
        ACCOUNTS, {**GOOD, "from_email": "m3@example.com", "owner": u1.pk}, format="json"
    )
    assert mine.status_code == 400  # чужого сотрудника назначить нельзя
    mine = e3.post(ACCOUNTS, {**GOOD, "from_email": "m3@example.com"}, format="json")
    assert mine.status_code == 201 and mine.json()["owner"] == u3.pk


def test_one_mailbox_per_employee(company):
    u, _ = client_with_role(company, "Менеджер")
    _, owner = client_with_role(company, "Администратор")
    first = own_account(owner, u)
    r = owner.post(
        ACCOUNTS, {**GOOD, "from_email": "dup@example.com", "owner": u.pk}, format="json"
    )
    assert r.status_code == 400
    assert "уже есть почтовый ящик" in str(r.json()["owner"])
    # правка того же ящика сотрудника допустима; перевешивание на занятого - нет
    assert owner.patch(f"{ACCOUNTS}{first['id']}/", {"name": "Х"}, format="json").status_code == 200
    u2, _ = client_with_role(company, "Менеджер")
    second = own_account(owner, u2)
    r = owner.patch(f"{ACCOUNTS}{second['id']}/", {"owner": u.pk}, format="json")
    assert r.status_code == 400
    # освободили - можно назначить другому
    assert (
        owner.patch(f"{ACCOUNTS}{first['id']}/", {"owner": None}, format="json").status_code == 200
    )
    assert (
        owner.patch(f"{ACCOUNTS}{second['id']}/", {"owner": u.pk}, format="json").status_code == 200
    )


def test_document_sends_endpoint_empty_for_unsent_and_bad_ids(admin_client):
    setup_account(admin_client)
    assert admin_client.get("/api/mail/document-sends/?documents=1,2,x").json() == {}
    assert admin_client.get("/api/mail/document-sends/").json() == {}


def test_account_owner_visibility_and_default(company, make_company):
    """Ящик сотрудника: виден владельцу и настраивающим почту, ему же подставляется по умолчанию."""
    manager_user, manager = client_with_role(company, "Менеджер")
    _, admin = client_with_role(company, "Администратор")
    shared = setup_account(admin, from_email="info@example.com")
    assert shared["owner"] is None and shared["owner_name"] == ""
    r = admin.post(
        ACCOUNTS,
        {**GOOD, "from_email": "buh@example.com", "owner": manager_user.pk, "is_default": True},
        format="json",
    )
    assert r.status_code == 201, r.content
    own = r.json()
    assert own["owner"] == manager_user.pk and own["is_default"] is False  # не общий по умолчанию
    assert [a["id"] for a in admin.get(ACCOUNTS).json() if a["is_default"]] == [shared["id"]]
    # сотрудник видит только свой ящик, он же подставляется по умолчанию
    status = manager.get("/api/mail/status/").json()
    assert {a["id"] for a in status["accounts"]} == {own["id"]}
    assert [a["id"] for a in status["accounts"] if a["is_default"]] == [own["id"]]
    assert status["from_email"] == "buh@example.com"
    r = send(manager)
    assert r.status_code == 201 and r.json()["account"] == own["id"]
    assert "buh@example.com" in django_mail.outbox[-1].from_email
    # у остальных ящик сотрудника не виден и выбрать его нельзя
    _, other = client_with_role(company, "Менеджер")
    status = other.get("/api/mail/status/").json()
    assert status["accounts"] == [] and status["configured"] is False
    assert send(other, account=own["id"]).status_code == 400
    assert send(other).status_code == 409  # у сотрудника без ящика писать не с чего
    # администратор видит все ящики
    assert {a["id"] for a in admin.get(ACCOUNTS).json()} == {shared["id"], own["id"]}
    # сотрудник из чужой компании не назначается владельцем
    _, foreign_user, _ = make_company("Чужая")
    r = admin.patch(f"{ACCOUNTS}{shared['id']}/", {"owner": foreign_user.pk}, format="json")
    assert r.status_code == 400
    # снятие владельца возвращает ящик в общие
    r = admin.patch(f"{ACCOUNTS}{own['id']}/", {"owner": None}, format="json")
    assert r.status_code == 200 and r.json()["owner"] is None
