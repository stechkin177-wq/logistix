"""Внутренний мессенджер: /api/messenger/. Право messenger.use; видны только свои разговоры.

Сообщения приходят опросом: клиент спрашивает `unread/` и изменившиеся сообщения открытого
разговора (`since=<updated_at>`: новые, правки, удаления, реакции, закрепления)."""

from collections import defaultdict
from datetime import timedelta

from django.db.models import Count, F, OuterRef, Subquery
from django.db.models.functions import Coalesce
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required

from . import services
from .models import Conversation, ConversationMember, Message, Reaction, ThreadRead

PAGE = 50
MAX_PAGE = 100
SEARCH_LIMIT = 30
#: перекрытие окна опроса: сообщение, закоммиченное чуть позже соседнего, не потеряется
SINCE_OVERLAP = timedelta(seconds=2)


class SendThrottle(UserRateThrottle):
    scope = "messenger_send"


class MessengerView(APIView):
    def get_permissions(self):
        return [ModuleRequired("messenger")(), permission_required(services.PERMISSION)()]


def _snippet(m: Message) -> str:
    return "" if m.removed_at else m.text[:200]


def _messages(rows: list[Message], me) -> list[dict]:
    """Сообщения для клиента: реакции, ответ, ветка и отметка «есть новое» пакетом запросов."""
    ids = [m.pk for m in rows]
    reactions: dict[int, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for r in Reaction.objects.filter(message_id__in=ids).select_related("user").order_by("id"):
        reactions[r.message_id][r.emoji].append(r.user)
    replies = Message.objects.filter(thread_root_id__in=ids, removed_at__isnull=True)
    counts = {
        row["thread_root_id"]: row["c"]
        for row in replies.values("thread_root_id").order_by().annotate(c=Count("id"))
    }
    read = Subquery(
        ThreadRead.objects.filter(user=me, root_id=OuterRef("thread_root_id")).values(
            "last_read_id"
        )[:1]
    )
    fresh = set(
        replies.exclude(author=me)
        .annotate(seen=Coalesce(read, 0))
        .filter(id__gt=F("seen"))
        .values_list("thread_root_id", flat=True)
    )
    out = []
    for m in rows:
        removed = m.removed_at is not None
        reply = m.reply_to
        out.append(
            {
                "id": m.pk,
                "text": m.text,
                "author": m.author_id,
                "author_name": services.user_name(m.author),
                "created_at": m.created_at,
                "updated_at": m.updated_at,
                "edited_at": m.edited_at,
                "removed": removed,
                "mine": m.author_id == me.pk,
                "reply_to": None
                if reply is None
                else {
                    "id": reply.pk,
                    "author_name": services.user_name(reply.author),
                    "text": "" if reply.removed_at else (m.reply_quote or reply.text[:200]),
                    "removed": reply.removed_at is not None,
                },
                "mentions": m.mentions,
                "reactions": []
                if removed
                else [
                    {
                        "emoji": emoji,
                        "count": len(users),
                        "mine": any(u.pk == me.pk for u in users),
                        "names": [services.user_name(u) for u in users],
                    }
                    for emoji, users in reactions.get(m.pk, {}).items()
                ],
                "pinned_at": m.pinned_at,
                "forwarded_from_name": m.forwarded_from_name,
                "thread_root": m.thread_root_id,
                "thread_count": counts.get(m.pk, 0),
                "thread_has_new": m.pk in fresh,
            }
        )
    return out


def _one(message: Message, me) -> dict:
    message = (
        Message.objects.select_related("author", "reply_to", "reply_to__author")
        .filter(pk=message.pk)
        .get()
    )
    return _messages([message], me)[0]


def _conversations(me, members, *, brief=False) -> list[dict]:
    """Строки разговоров; brief - для частого опроса: без состава групп и отметок прочтения."""
    members = list(
        members.select_related("conversation").order_by("-conversation__last_message_at")
    )
    ids = [m.conversation_id for m in members]
    last = services.last_messages([m.conversation_id for m in members if m.left_at is None])
    for m in members:  # вышедший видит последнее до своего выхода
        if m.left_at is not None:
            row = (
                Message.objects.filter(conversation_id=m.conversation_id, created_at__lte=m.left_at)
                .select_related("author")
                .order_by("-id")
                .first()
            )
            if row is not None:
                last[m.conversation_id] = row
    people: dict[int, list] = {}
    reads: dict[int, dict[int, int]] = {}
    shown = [m.conversation_id for m in members if m.conversation.kind != Conversation.GROUP]
    for row in ConversationMember.objects.filter(
        conversation_id__in=shown if brief else ids, left_at__isnull=True
    ).select_related("user"):
        people.setdefault(row.conversation_id, []).append(row.user)
        reads.setdefault(row.conversation_id, {})[row.user_id] = row.last_read_id
    out = []
    for m in members:
        conv = m.conversation
        users = people.get(conv.pk, [])
        others = [u for u in users if u.pk != me.pk]
        group = conv.kind == Conversation.GROUP
        if group:
            title = conv.title
        else:
            title = services.user_name(others[0]) if others else services.user_name(me)
        message = last.get(conv.pk)
        left = m.left_at is not None
        out.append(
            {
                "id": conv.pk,
                "kind": conv.kind,
                "title": title,
                "icon": conv.icon if group else "",
                "is_admin": services.is_admin(m),
                "left": left,
                "starred": m.starred_at is not None,
                "archived": m.archived_at is not None,
                "members": [
                    {
                        "id": u.pk,
                        "name": services.user_name(u),
                        "phone": u.phone or "",
                        "is_admin": group and conv.created_by_id == u.pk,
                    }
                    for u in users
                ],
                "unread": 0 if left else m.unread,
                "mentions": 0 if left else m.mention_count,
                "last_message_at": conv.last_message_at,
                # кто из остальных прочитал: по ним строятся галочки «прочитано»
                "readers": []
                if left
                else [
                    {
                        "id": u.pk,
                        "name": services.user_name(u),
                        "last_read_id": reads[conv.pk][u.pk],
                    }
                    for u in others
                ],
                "last_message": None
                if message is None
                else {
                    "text": _snippet(message),
                    "removed": message.removed_at is not None,
                    "author_name": services.user_name(message.author),
                    "created_at": message.created_at,
                    "mine": message.author_id == me.pk,
                },
            }
        )
    return out


def _one_conversation(me, pk) -> dict:
    members = services.memberships_with_unread(me).filter(conversation_id=pk)
    return _conversations(me, members)[0]


def _visible(member: ConversationMember, qs):
    """Вышедшему видна переписка только до его выхода."""
    return qs if member.left_at is None else qs.filter(created_at__lte=member.left_at)


class UsersView(MessengerView):
    """С кем можно переписываться: сотрудники компании с доступом к мессенджеру."""

    def get(self, request):
        users = services.chat_users()
        rows = sorted(
            (
                {"id": u.pk, "name": services.user_name(u), "phone": u.phone or ""}
                for u in users.values()
                if u.pk != request.user.pk
            ),
            key=lambda r: r["name"].lower(),
        )
        return Response(rows)


class ConversationsView(MessengerView):
    def get(self, request):
        members = services.memberships_with_unread(request.user)
        return Response(_conversations(request.user, members))

    def post(self, request):
        me = request.user
        kind = request.data.get("kind")
        if kind == Conversation.DIRECT:
            other = request.data.get("user")
            if not isinstance(other, int):
                raise ValidationError({"user": "Выберите сотрудника"})
            if other == me.pk:
                raise ValidationError({"user": "Нельзя написать самому себе"})
            conversation = services.open_direct(me, services.pick_users([other], exclude=me)[0])
        elif kind == Conversation.GROUP:
            users = services.pick_users(request.data.get("users"), exclude=me)
            conversation = services.create_group(
                me, request.data.get("title"), users, request.data.get("icon")
            )
        else:
            raise ValidationError({"kind": "Выберите: личный разговор или группа"})
        return Response(_one_conversation(me, conversation.pk), status=status.HTTP_201_CREATED)


class ConversationView(MessengerView):
    def get(self, request, pk):
        services.membership_of(request.user, pk)
        return Response(_one_conversation(request.user, pk))

    def patch(self, request, pk):
        member = services.active_membership_of(request.user, pk)
        services.update_group(
            member,
            request.data.get("title"),
            request.data.get("icon"),
            has_icon="icon" in request.data,
        )
        return Response(_one_conversation(request.user, pk))


class MembersView(MessengerView):
    def post(self, request, pk):
        member = services.active_membership_of(request.user, pk)
        users = services.pick_users(request.data.get("users"), exclude=request.user)
        services.add_members(member, users)
        return Response(_one_conversation(request.user, pk))


class MemberView(MessengerView):
    def delete(self, request, pk, user_id):
        member = services.active_membership_of(request.user, pk)
        services.remove_member(member, user_id)
        return Response(_one_conversation(request.user, pk))


class FlagsView(MessengerView):
    """Личные пометки разговора: {starred?: bool, archived?: bool}. Вышедший из группы тоже может
    убрать её в архив."""

    def post(self, request, pk):
        member = services.membership_of(request.user, pk)
        fields = []
        for name in ("starred", "archived"):
            if name not in request.data:
                continue
            value = request.data[name]
            if not isinstance(value, bool):
                raise ValidationError({name: "true или false"})
            field = f"{name}_at"
            if value != (getattr(member, field) is not None):
                setattr(member, field, timezone.now() if value else None)
                fields.append(field)
        if fields:
            member.save(update_fields=fields)
        return Response(_one_conversation(request.user, pk))


class LeaveView(MessengerView):
    def post(self, request, pk):
        services.leave(services.membership_of(request.user, pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


def _int_param(request, name):
    if name not in request.query_params:
        return None
    try:
        return int(request.query_params[name])
    except ValueError:
        return None


class MessagesView(MessengerView):
    """GET: последние сообщения основного чата (по возрастанию); after=<id> - только новее;
    before=<id> - старше; around=<id> - окно вокруг сообщения; since=<updated_at> - изменившиеся
    (новые, правки, удаления, реакции); q - поиск по тексту (и в ветках). POST {text, reply_to,
    quote, mention_ids, thread_root} - отправить."""

    def get_throttles(self):
        return [SendThrottle()] if self.request.method == "POST" else []

    def get(self, request, pk):
        member = services.membership_of(request.user, pk)
        qs = Message.objects.filter(conversation_id=member.conversation_id).select_related(
            "author", "reply_to", "reply_to__author"
        )
        qs = _visible(member, qs)
        q = request.query_params.get("q", "")
        if q.strip():
            qs = services.search_filter(qs, q)
        else:
            qs = qs.filter(thread_root__isnull=True)
        limit = _int_param(request, "limit")
        limit = max(1, min(limit or PAGE, MAX_PAGE))
        after, before, around = (_int_param(request, n) for n in ("after", "before", "around"))
        since = parse_datetime(request.query_params.get("since", "") or "")
        synced_at = timezone.now()  # до чтения: следующий опрос начнётся с этого момента
        more = False
        newer = False
        if since is not None:
            rows = list(
                qs.filter(updated_at__gt=since - SINCE_OVERLAP).order_by("updated_at", "id")[
                    :MAX_PAGE
                ]
            )
        elif after is not None:
            rows = list(qs.filter(id__gt=after).order_by("id")[:limit])
        elif around is not None:
            half = limit // 2
            older = list(qs.filter(id__lte=around).order_by("-id")[: half + 2])
            more = len(older) > half + 1
            newer_rows = list(qs.filter(id__gt=around).order_by("id")[: half + 1])
            newer = len(newer_rows) > half
            rows = list(reversed(older[: half + 1])) + newer_rows[:half]
        else:
            if before is not None:
                qs = qs.filter(id__lt=before)
            rows = list(qs.order_by("-id")[: limit + 1])
            more = len(rows) > limit
            rows = list(reversed(rows[:limit]))
        return Response(
            {
                "results": _messages(rows, request.user),
                "has_more": more,
                "has_newer": newer,
                "last_read_id": member.last_read_id,
                "synced_at": synced_at,
            }
        )

    def post(self, request, pk):
        member = services.active_membership_of(request.user, pk)
        message = services.send(
            member,
            request.data.get("text"),
            reply_to=request.data.get("reply_to"),
            quote=request.data.get("quote") or "",
            mention_ids=request.data.get("mention_ids"),
            thread_root=request.data.get("thread_root"),
        )
        return Response(_one(message, request.user), status=status.HTTP_201_CREATED)


class MessageView(MessengerView):
    """PATCH {text, mention_ids} - изменить своё; DELETE - удалить своё (остаётся пометка)."""

    def patch(self, request, pk, message_id):
        member = services.active_membership_of(request.user, pk)
        message = services.message_of(member, message_id)
        services.edit(member, message, request.data.get("text"), request.data.get("mention_ids"))
        return Response(_one(message, request.user))

    def delete(self, request, pk, message_id):
        member = services.active_membership_of(request.user, pk)
        message = services.remove(member, services.message_of(member, message_id))
        return Response(_one(message, request.user))


class ReactView(MessengerView):
    def post(self, request, pk, message_id):
        member = services.active_membership_of(request.user, pk)
        message = services.react(
            member, services.message_of(member, message_id), request.data.get("emoji")
        )
        return Response(_one(message, request.user))


class PinView(MessengerView):
    """POST: закрепить, если не закреплено, иначе открепить."""

    def post(self, request, pk, message_id):
        member = services.active_membership_of(request.user, pk)
        message = services.toggle_pin(member, services.message_of(member, message_id))
        return Response(_one(message, request.user))


class PinnedView(MessengerView):
    def get(self, request, pk):
        member = services.membership_of(request.user, pk)
        rows = _visible(
            member,
            Message.objects.filter(conversation_id=member.conversation_id, pinned_at__isnull=False)
            .select_related("author", "reply_to", "reply_to__author")
            .order_by("-pinned_at"),
        )
        return Response({"results": _messages(list(rows), request.user)})


class ForwardView(MessengerView):
    def post(self, request, pk, message_id):
        member = services.membership_of(request.user, pk)
        message = services.message_of(member, message_id)
        count = services.forward(member, message, request.data.get("conversation_ids"))
        return Response({"count": count})


class ThreadView(MessengerView):
    """Ветка под сообщением: корень и ответы по возрастанию. Открытие отмечает ветку прочитанной."""

    def get(self, request, pk, message_id):
        member = services.membership_of(request.user, pk)
        root = services.message_of(member, message_id)
        if root.thread_root_id is not None:
            raise ValidationError({"message": "Это сообщение уже внутри ветки"})
        replies = list(
            _visible(
                member,
                Message.objects.filter(thread_root=root).select_related(
                    "author", "reply_to", "reply_to__author"
                ),
            ).order_by("id")
        )
        # собрать до отметки прочитанного: ответ клиенту несёт состояние «было новое»
        payload = _messages([root, *replies], request.user)
        if member.left_at is None:
            services.mark_thread_read(member, root)
        return Response({"root": payload[0], "results": payload[1:]})


class ReadView(MessengerView):
    def post(self, request, pk):
        services.mark_read(services.membership_of(request.user, pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class SearchView(MessengerView):
    """Поиск сообщений по всем своим разговорам (или в одном: conversation=<id>), от двух букв."""

    def get(self, request):
        q = request.query_params.get("q", "").strip()
        if len(q) < 2:
            raise ValidationError({"q": "Слишком короткий запрос"})
        me = request.user
        only = _int_param(request, "conversation")
        members = ConversationMember.objects.filter(user=me).select_related("conversation")
        if only is not None:
            members = members.filter(conversation_id=only)
        members = list(members)
        titles = {
            c["id"]: c["title"]
            for c in _conversations(
                me, services.memberships_with_unread(me).filter(pk__in=[m.pk for m in members])
            )
        }
        hits: list[Message] = []
        for m in members:
            rows = _visible(
                m,
                services.search_filter(
                    Message.objects.filter(conversation_id=m.conversation_id).select_related(
                        "author"
                    ),
                    q,
                ),
            ).order_by("-id")[:SEARCH_LIMIT]
            hits.extend(rows)
        hits.sort(key=lambda x: -x.pk)
        return Response(
            [
                {
                    "id": h.pk,
                    "conversation_id": h.conversation_id,
                    "conversation_title": titles.get(h.conversation_id, ""),
                    "author_name": services.user_name(h.author),
                    "mine": h.author_id == me.pk,
                    "text": h.text[:300],
                    "thread_root": h.thread_root_id,
                    "created_at": h.created_at,
                }
                for h in hits[:SEARCH_LIMIT]
            ]
        )


class UnreadView(MessengerView):
    """Сводка для значка в меню и уведомлений браузера: сколько непрочитанного и в каких
    разговорах (с последним сообщением каждого)."""

    def get(self, request):
        members = services.memberships_with_unread(request.user).filter(
            unread__gt=0, left_at__isnull=True
        )
        rows = _conversations(request.user, members, brief=True)
        return Response({"total": sum(r["unread"] for r in rows), "conversations": rows})
