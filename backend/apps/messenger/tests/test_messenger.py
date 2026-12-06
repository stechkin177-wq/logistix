"""Внутренний мессенджер: личные и групповые разговоры, непрочитанное, права, изоляция."""

import pytest

from apps.billing.models import Plan
from apps.billing.services import get_subscription
from apps.billing.testing import grant_plan_access
from apps.core.models import Membership, Role
from apps.core.module_services import enabled_module_codes, set_company_modules
from apps.core.tenancy import tenant_context
from apps.forwarding.tests.test_parties import client_with_role
from apps.messenger.models import Conversation, Message

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _messenger_enabled(company):
    """Мессенджер - отдельный модуль: включаем в тарифе и у компании (по умолчанию выключен)."""
    grant_plan_access(company, modules=["messenger"])


CONV = "/api/messenger/conversations/"


def msgs(cid):
    return f"{CONV}{cid}/messages/"


def make_user(company, role_name, name):
    user, api = client_with_role(company, role_name)
    user.full_name = name
    user.save(update_fields=["full_name"])
    return user, api


def test_direct_conversation_is_unique_and_symmetric(admin_client, admin_user, company):
    anna, anna_api = make_user(company, "Менеджер", "Анна")
    r = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json")
    assert r.status_code == 201
    body = r.json()
    assert body["kind"] == "direct" and body["title"] == "Анна" and body["unread"] == 0
    again = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()
    back = anna_api.post(CONV, {"kind": "direct", "user": admin_user.pk}, format="json").json()
    assert again["id"] == body["id"] == back["id"]
    assert back["title"] == (admin_user.full_name or str(admin_user))
    with tenant_context(company.id):
        assert Conversation.objects.count() == 1


def test_cannot_write_to_self_or_unknown_user(admin_client, admin_user, company):
    r = admin_client.post(CONV, {"kind": "direct", "user": admin_user.pk}, format="json")
    assert r.status_code == 400
    assert (
        admin_client.post(CONV, {"kind": "direct", "user": 999999}, format="json").status_code
        == 400
    )
    assert admin_client.post(CONV, {"kind": "direct"}, format="json").status_code == 400
    assert admin_client.post(CONV, {"kind": "other"}, format="json").status_code == 400
    # наблюдатель не пользуется мессенджером: написать ему нельзя
    observer, _ = client_with_role(company, "Наблюдатель")
    r = admin_client.post(CONV, {"kind": "direct", "user": observer.pk}, format="json")
    assert r.status_code == 400


def test_messages_unread_and_read(admin_client, admin_user, company):
    anna, anna_api = make_user(company, "Менеджер", "Анна")
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    sent = admin_client.post(msgs(cid), {"text": "  Привет  "}, format="json")
    assert sent.status_code == 201 and sent.json()["text"] == "Привет" and sent.json()["mine"]
    admin_client.post(msgs(cid), {"text": "Как дела?"}, format="json")
    # у отправителя непрочитанных нет, у получателя два
    assert admin_client.get("/api/messenger/unread/").json()["total"] == 0
    summary = anna_api.get("/api/messenger/unread/").json()
    assert summary["total"] == 2 and summary["conversations"][0]["id"] == cid
    assert summary["conversations"][0]["last_message"]["text"] == "Как дела?"
    listed = anna_api.get(CONV).json()
    assert listed[0]["unread"] == 2 and listed[0]["title"] == (
        admin_user.full_name or str(admin_user)
    )
    got = anna_api.get(msgs(cid)).json()
    assert [m["text"] for m in got["results"]] == ["Привет", "Как дела?"]
    assert [m["mine"] for m in got["results"]] == [False, False]
    assert anna_api.post(f"{CONV}{cid}/read/").status_code == 204
    assert anna_api.get("/api/messenger/unread/").json()["total"] == 0
    # ответ создаёт непрочитанное у первого
    anna_api.post(msgs(cid), {"text": "Хорошо"}, format="json")
    assert admin_client.get("/api/messenger/unread/").json()["total"] == 1


def test_polling_after_and_paging_before(admin_client, company):
    anna, anna_api = make_user(company, "Менеджер", "Анна")
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    for i in range(7):
        admin_client.post(msgs(cid), {"text": f"м{i}"}, format="json")
    page = anna_api.get(msgs(cid), {"limit": 3}).json()
    assert [m["text"] for m in page["results"]] == ["м4", "м5", "м6"] and page["has_more"]
    older = anna_api.get(msgs(cid), {"limit": 3, "before": page["results"][0]["id"]}).json()
    assert [m["text"] for m in older["results"]] == ["м1", "м2", "м3"] and older["has_more"]
    last = page["results"][-1]["id"]
    admin_client.post(msgs(cid), {"text": "новое"}, format="json")
    fresh = anna_api.get(msgs(cid), {"after": last}).json()
    assert [m["text"] for m in fresh["results"]] == ["новое"]
    assert anna_api.get(msgs(cid), {"after": fresh["results"][0]["id"]}).json()["results"] == []


def test_search_in_conversation(admin_client, company):
    anna, _ = make_user(company, "Менеджер", "Анна")
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    for text in ("Заявка от Каспий Агро", "Простой клиенту не выставляем", "Подтвердили заявку"):
        admin_client.post(msgs(cid), {"text": text}, format="json")
    found = admin_client.get(msgs(cid), {"q": "заявк"}).json()["results"]
    assert [m["text"] for m in found] == ["Заявка от Каспий Агро", "Подтвердили заявку"]


def test_message_validation(admin_client, company):
    anna, _ = make_user(company, "Менеджер", "Анна")
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    assert admin_client.post(msgs(cid), {"text": "   "}, format="json").status_code == 400
    assert admin_client.post(msgs(cid), {}, format="json").status_code == 400
    too_long = {"text": "я" * (Message.MAX_LENGTH + 1)}
    assert admin_client.post(msgs(cid), too_long, format="json").status_code == 400


def test_group_conversation(admin_client, admin_user, company):
    anna, anna_api = make_user(company, "Менеджер", "Анна")
    boris, boris_api = make_user(company, "Диспетчер", "Борис")
    r = admin_client.post(
        CONV, {"kind": "group", "title": " Диспетчерская ", "users": [anna.pk]}, format="json"
    )
    assert r.status_code == 201
    group = r.json()
    assert group["title"] == "Диспетчерская" and {m["id"] for m in group["members"]} == {
        admin_user.pk,
        anna.pk,
    }
    gid = group["id"]
    admin_client.post(msgs(gid), {"text": "Планёрка в 10"}, format="json")
    assert boris_api.get(msgs(gid)).status_code == 404  # не участник
    assert boris_api.post(msgs(gid), {"text": "x"}, format="json").status_code == 404
    # участник добавляет участника; новый не получает старое как непрочитанное
    added = anna_api.post(f"{CONV}{gid}/members/", {"users": [boris.pk]}, format="json")
    assert added.status_code == 200 and len(added.json()["members"]) == 3
    assert boris_api.get("/api/messenger/unread/").json()["total"] == 0
    assert boris_api.get(msgs(gid)).json()["results"][0]["text"] == "Планёрка в 10"
    renamed = anna_api.patch(f"{CONV}{gid}/", {"title": "Планёрка"}, format="json")
    assert renamed.json()["title"] == "Планёрка"
    assert anna_api.post(f"{CONV}{gid}/leave/").status_code == 204
    assert anna_api.get(f"{CONV}{gid}/").status_code == 404
    assert anna_api.get(CONV).json() == []


def test_group_validation_and_direct_restrictions(admin_client, company):
    anna, _ = make_user(company, "Менеджер", "Анна")
    assert (
        admin_client.post(
            CONV, {"kind": "group", "title": "", "users": [anna.pk]}, format="json"
        ).status_code
        == 400
    )
    assert (
        admin_client.post(
            CONV, {"kind": "group", "title": "Г", "users": []}, format="json"
        ).status_code
        == 400
    )
    assert (
        admin_client.post(
            CONV, {"kind": "group", "title": "Г", "users": "1"}, format="json"
        ).status_code
        == 400
    )
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    assert admin_client.patch(f"{CONV}{cid}/", {"title": "Х"}, format="json").status_code == 403
    assert admin_client.post(f"{CONV}{cid}/leave/").status_code == 403
    assert (
        admin_client.post(f"{CONV}{cid}/members/", {"users": []}, format="json").status_code == 403
    )


def test_users_list_only_allowed_colleagues(admin_client, admin_user, company):
    anna, _ = make_user(company, "Менеджер", "Анна")
    make_user(company, "Наблюдатель", "Зрителев")  # без messenger.use
    rows = admin_client.get("/api/messenger/users/").json()
    assert [r["name"] for r in rows] == ["Анна"] and rows[0]["id"] == anna.pk


def test_permission_required(admin_client, company):
    _, observer = client_with_role(company, "Наблюдатель")
    for url in ("/api/messenger/users/", "/api/messenger/unread/", CONV):
        assert observer.get(url).status_code == 403
    assert observer.post(CONV, {"kind": "group"}, format="json").status_code == 403


def test_deactivated_colleague_not_listed(admin_client, company):
    anna, _ = make_user(company, "Менеджер", "Анна")
    Membership.objects.filter(user=anna, company=company).update(is_active=False)
    assert admin_client.get("/api/messenger/users/").json() == []
    assert (
        admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").status_code
        == 400
    )


def test_other_company_isolated(admin_client, company, make_company):
    anna, _ = make_user(company, "Менеджер", "Анна")
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    admin_client.post(msgs(cid), {"text": "секрет"}, format="json")
    other, other_admin, other_client = make_company("Other Co")
    grant_plan_access(other, modules=["messenger"])
    assert other_client.get(CONV).json() == []
    assert other_client.get(msgs(cid)).status_code == 404
    assert other_client.post(msgs(cid), {"text": "x"}, format="json").status_code == 404
    # и сотрудника чужой компании в разговор не позвать
    assert (
        other_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").status_code
        == 400
    )
    with tenant_context(other.id):
        assert Message.objects.count() == 0


def test_system_roles_get_messenger_permission(company):
    with tenant_context(company.id):
        for name in ("Администратор", "Менеджер", "Бухгалтер", "Диспетчер", "Механик"):
            assert "messenger.use" in Role.objects.get(name=name).permissions
        for name in ("Наблюдатель", "Водитель"):
            assert "messenger.use" not in Role.objects.get(name=name).permissions


def test_module_off_closes_api(admin_client, company):
    """Модуль выключен у компании или не входит в тариф: API отвечает module_disabled."""
    set_company_modules(company, [m for m in enabled_module_codes(company.id) if m != "messenger"])
    for path in (CONV, "/api/messenger/unread/", "/api/messenger/users/"):
        r = admin_client.get(path)
        assert r.status_code == 403 and r.json()["code"] == "module_disabled", path
    set_company_modules(company, [*enabled_module_codes(company.id), "messenger"])
    assert admin_client.get(CONV).status_code == 200
    sub = get_subscription(company.id)
    Plan.objects.filter(pk=sub.plan_id).update(
        modules=[m for m in sub.plan.modules if m != "messenger"]
    )
    assert admin_client.get(CONV).json()["code"] == "module_disabled"
