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
    # добавляет участников админ (создатель); новый не получает старое как непрочитанное
    assert (
        anna_api.post(f"{CONV}{gid}/members/", {"users": [boris.pk]}, format="json").status_code
        == 403
    )
    added = admin_client.post(f"{CONV}{gid}/members/", {"users": [boris.pk]}, format="json")
    assert added.status_code == 200 and len(added.json()["members"]) == 3
    assert boris_api.get("/api/messenger/unread/").json()["total"] == 0
    assert boris_api.get(msgs(gid)).json()["results"][0]["text"] == "Планёрка в 10"
    assert anna_api.patch(f"{CONV}{gid}/", {"title": "Х"}, format="json").status_code == 403
    renamed = admin_client.patch(f"{CONV}{gid}/", {"title": "Планёрка"}, format="json")
    assert renamed.json()["title"] == "Планёрка" and renamed.json()["is_admin"]
    # вышедший видит переписку, но писать не может
    assert anna_api.post(f"{CONV}{gid}/leave/").status_code == 204
    left = anna_api.get(f"{CONV}{gid}/").json()
    assert left["left"] and left["unread"] == 0
    assert anna_api.post(msgs(gid), {"text": "я здесь"}, format="json").status_code == 403
    later = admin_client.post(msgs(gid), {"text": "после выхода"}, format="json").json()["id"]
    assert anna_api.get(f"{msgs(gid)}{later}/thread/").status_code == 404
    to = {"conversation_ids": [gid]}
    assert anna_api.post(f"{msgs(gid)}{later}/forward/", to, format="json").status_code == 404
    assert [m["text"] for m in anna_api.get(msgs(gid)).json()["results"]] == ["Планёрка в 10"]
    assert anna_api.get("/api/messenger/unread/").json()["total"] == 0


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


def _group(admin_client, company, *names):
    users = [make_user(company, "Менеджер", n) for n in names]
    gid = admin_client.post(
        CONV, {"kind": "group", "title": "Рейс", "users": [u.pk for u, _ in users]}, format="json"
    ).json()["id"]
    return gid, users


def test_group_admin_rights_icon_remove_and_succession(admin_client, admin_user, company):
    gid, ((anna, anna_api), (boris, _)) = _group(admin_client, company, "Анна", "Борис")
    icon = "data:image/webp;base64,AAAA"
    got = admin_client.patch(
        f"{CONV}{gid}/", {"title": "Рейс 2", "icon": icon}, format="json"
    ).json()
    assert got["icon"] == icon and got["title"] == "Рейс 2"
    bad = admin_client.patch(
        f"{CONV}{gid}/", {"title": "Х", "icon": "http://x/y.png"}, format="json"
    )
    assert bad.status_code == 400
    admins = [m["id"] for m in got["members"] if m["is_admin"]]
    assert admins == [admin_user.pk]
    assert anna_api.delete(f"{CONV}{gid}/members/{boris.pk}/").status_code == 403
    assert admin_client.delete(f"{CONV}{gid}/members/{admin_user.pk}/").status_code == 400
    after = admin_client.delete(f"{CONV}{gid}/members/{boris.pk}/").json()
    assert {m["id"] for m in after["members"]} == {admin_user.pk, anna.pk}
    # админ вышел - админом становится оставшийся
    assert admin_client.post(f"{CONV}{gid}/leave/").status_code == 204
    assert anna_api.get(f"{CONV}{gid}/").json()["is_admin"]
    # убранного можно вернуть
    back = anna_api.post(f"{CONV}{gid}/members/", {"users": [boris.pk]}, format="json")
    assert back.status_code == 200 and len(back.json()["members"]) == 2


def test_reply_mentions_and_mention_counter(admin_client, admin_user, company):
    gid, ((anna, anna_api), _) = _group(admin_client, company, "Анна", "Борис")
    first = admin_client.post(msgs(gid), {"text": "Кто на рейс?"}, format="json").json()
    sent = anna_api.post(
        msgs(gid),
        {
            "text": "@Демо я могу",
            "reply_to": first["id"],
            "quote": "на рейс",
            "mention_ids": [admin_user.pk, anna.pk, 99999],
        },
        format="json",
    ).json()
    assert sent["mentions"] == [admin_user.pk]
    assert sent["reply_to"]["id"] == first["id"] and sent["reply_to"]["text"] == "на рейс"
    listed = admin_client.get(CONV).json()[0]
    assert listed["unread"] == 1 and listed["mentions"] == 1
    admin_client.post(f"{CONV}{gid}/read/")
    assert admin_client.get(CONV).json()[0]["mentions"] == 0
    assert (
        anna_api.post(msgs(gid), {"text": "x", "reply_to": 99999}, format="json").status_code == 400
    )


def test_edit_remove_react_pin(admin_client, company):
    gid, ((anna, anna_api), _) = _group(admin_client, company, "Анна", "Борис")
    mine = admin_client.post(msgs(gid), {"text": "План"}, format="json").json()
    url = f"{msgs(gid)}{mine['id']}/"
    assert anna_api.patch(url, {"text": "Х"}, format="json").status_code == 403
    edited = admin_client.patch(url, {"text": " План на среду "}, format="json").json()
    assert edited["text"] == "План на среду" and edited["edited_at"]
    # реакция ставится и снимается; чужая реакция видна другому
    on = anna_api.post(f"{url}react/", {"emoji": "👍"}, format="json").json()
    assert on["reactions"] == [{"emoji": "👍", "count": 1, "mine": True, "names": ["Анна"]}]
    assert admin_client.get(msgs(gid)).json()["results"][0]["reactions"][0]["mine"] is False
    assert anna_api.post(f"{url}react/", {"emoji": "💩"}, format="json").status_code == 400
    assert anna_api.post(f"{url}react/", {"emoji": "👍"}, format="json").json()["reactions"] == []
    # закрепление
    pinned = anna_api.post(f"{url}pin/").json()
    assert pinned["pinned_at"]
    assert [m["id"] for m in admin_client.get(f"{CONV}{gid}/pinned/").json()["results"]] == [
        mine["id"]
    ]
    assert anna_api.post(f"{url}pin/").json()["pinned_at"] is None
    # удаление стирает текст и реакции
    anna_api.post(f"{url}react/", {"emoji": "🔥"}, format="json")
    gone = admin_client.delete(url).json()
    assert gone["removed"] and gone["text"] == "" and gone["reactions"] == []
    assert admin_client.patch(url, {"text": "ещё"}, format="json").status_code == 403
    assert anna_api.post(f"{url}react/", {"emoji": "👍"}, format="json").status_code == 403


def test_since_polling_sees_edits_and_reactions(admin_client, company):
    gid, ((anna, anna_api), _) = _group(admin_client, company, "Анна", "Борис")
    one = admin_client.post(msgs(gid), {"text": "один"}, format="json").json()
    cursor = one["updated_at"]
    anna_api.post(f"{msgs(gid)}{one['id']}/react/", {"emoji": "🔥"}, format="json")
    changed = admin_client.get(msgs(gid), {"since": cursor}).json()["results"]
    assert [m["id"] for m in changed] == [one["id"]] and changed[0]["reactions"][0]["emoji"] == "🔥"


def test_threads(admin_client, company):
    gid, ((anna, anna_api), _) = _group(admin_client, company, "Анна", "Борис")
    root = admin_client.post(msgs(gid), {"text": "Обсудим груз"}, format="json").json()
    reply = anna_api.post(msgs(gid), {"text": "В ветке", "thread_root": root["id"]}, format="json")
    assert reply.status_code == 201
    # в основном чате ответа в ветке нет, у корня - счётчик и отметка «есть новое»
    main = admin_client.get(msgs(gid)).json()["results"]
    assert [m["text"] for m in main] == ["Обсудим груз"]
    assert main[0]["thread_count"] == 1 and main[0]["thread_has_new"] is True
    opened = admin_client.get(f"{msgs(gid)}{root['id']}/thread/").json()
    assert opened["root"]["id"] == root["id"] and [m["text"] for m in opened["results"]] == [
        "В ветке"
    ]
    assert admin_client.get(msgs(gid)).json()["results"][0]["thread_has_new"] is False
    assert (
        admin_client.post(
            msgs(gid), {"text": "x", "thread_root": reply.json()["id"]}, format="json"
        ).status_code
        == 400
    )
    # поиск находит и ответы в ветках
    assert [m["text"] for m in admin_client.get(msgs(gid), {"q": "ветке"}).json()["results"]] == [
        "В ветке"
    ]


def test_forward_and_global_search(admin_client, company):
    gid, ((anna, anna_api), (boris, _)) = _group(admin_client, company, "Анна", "Борис")
    direct = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()[
        "id"
    ]
    src = admin_client.post(
        msgs(gid), {"text": "Склад закрыт до понедельника"}, format="json"
    ).json()
    r = admin_client.post(
        f"{msgs(gid)}{src['id']}/forward/", {"conversation_ids": [direct]}, format="json"
    )
    assert r.status_code == 200 and r.json()["count"] == 1
    got = anna_api.get(msgs(direct)).json()["results"][0]
    assert got["text"] == "Склад закрыт до понедельника" and got["forwarded_from_name"]
    assert (
        admin_client.post(
            f"{msgs(gid)}{src['id']}/forward/", {"conversation_ids": []}, format="json"
        ).status_code
        == 400
    )
    assert (
        admin_client.post(
            f"{msgs(gid)}{src['id']}/forward/", {"conversation_ids": [999]}, format="json"
        ).status_code
        == 400
    )
    hits = admin_client.get("/api/messenger/search/", {"q": "склад"}).json()
    assert {h["conversation_id"] for h in hits} == {gid, direct}
    assert {h["conversation_title"] for h in hits} == {"Рейс", "Анна"}
    assert admin_client.get("/api/messenger/search/", {"q": "с"}).status_code == 400


def test_around_window_and_users_have_phone(admin_client, company):
    anna, _ = make_user(company, "Менеджер", "Анна")
    anna.phone = "+77011112233"
    anna.save(update_fields=["phone"])
    assert admin_client.get("/api/messenger/users/").json()[0]["phone"] == "+77011112233"
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    ids = [
        admin_client.post(msgs(cid), {"text": f"м{i}"}, format="json").json()["id"]
        for i in range(10)
    ]
    win = admin_client.get(msgs(cid), {"around": ids[5], "limit": 4}).json()
    texts = [m["text"] for m in win["results"]]
    assert "м5" in texts and win["has_more"] and win["has_newer"]
    members = admin_client.get(CONV).json()[0]["members"]
    assert {m["phone"] for m in members} >= {"+77011112233"}


def test_star_and_archive_are_personal(admin_client, admin_user, company):
    anna, anna_api = make_user(company, "Менеджер", "Анна")
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    flags = f"{CONV}{cid}/flags/"
    row = admin_client.post(flags, {"starred": True, "archived": True}, format="json").json()
    assert row["starred"] is True and row["archived"] is True
    other = anna_api.get(CONV).json()[0]
    assert other["starred"] is False and other["archived"] is False
    # новое сообщение не достаёт переписку из архива, но непрочитанное видно
    anna_api.post(msgs(cid), {"text": "Привет"}, format="json")
    mine = admin_client.get(CONV).json()[0]
    assert mine["archived"] is True and mine["unread"] == 1
    row = admin_client.post(flags, {"archived": False}, format="json").json()
    assert row["archived"] is False and row["starred"] is True
    assert admin_client.post(flags, {"starred": "да"}, format="json").status_code == 400
    _, stranger = make_user(company, "Менеджер", "Олег")
    assert stranger.post(flags, {"starred": True}, format="json").status_code == 404


def test_messages_carry_server_time_and_bad_links_are_400(admin_client, company):
    anna, _ = make_user(company, "Менеджер", "Анна")
    cid = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    body = admin_client.get(msgs(cid)).json()
    assert body["synced_at"]
    for field in ("reply_to", "thread_root"):
        bad = admin_client.post(msgs(cid), {"text": "x", field: "abc"}, format="json")
        assert bad.status_code == 400, bad.content


def test_forwarding_does_not_mark_the_target_chat_as_read(admin_client, admin_user, company):
    anna, anna_api = make_user(company, "Менеджер", "Анна")
    oleg, _ = make_user(company, "Менеджер", "Олег")
    a = admin_client.post(CONV, {"kind": "direct", "user": anna.pk}, format="json").json()["id"]
    o = admin_client.post(CONV, {"kind": "direct", "user": oleg.pk}, format="json").json()["id"]
    source = admin_client.post(msgs(o), {"text": "Перешлите"}, format="json").json()["id"]
    anna_api.post(msgs(a), {"text": "Непрочитанное"}, format="json")
    r = admin_client.post(
        f"{CONV}{o}/messages/{source}/forward/", {"conversation_ids": [a]}, format="json"
    )
    assert r.status_code < 300, r.content
    chats = admin_client.get(CONV).json()
    rows = chats["results"] if isinstance(chats, dict) else chats
    assert next(c for c in rows if c["id"] == a)["unread"] == 1


def test_group_gets_a_new_admin_when_the_admin_is_disabled(admin_client, company):
    anna, anna_api = make_user(company, "Менеджер", "Анна")
    oleg, _ = make_user(company, "Менеджер", "Олег")
    group = anna_api.post(
        CONV, {"kind": "group", "title": "Рейсы", "users": [oleg.pk]}, format="json"
    ).json()
    member = Membership.objects.get(user=anna, company=company)
    member.is_active = False
    member.save()
    with tenant_context(company.id):
        assert Conversation.objects.get(pk=group["id"]).created_by_id == oleg.pk
