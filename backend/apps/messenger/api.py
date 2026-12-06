"""Внутренний мессенджер: /api/messenger/. Право messenger.use; видны только свои разговоры.

Сообщения приходят опросом: клиент спрашивает `unread/` и сообщения новее известного id."""

from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required

from . import services
from .models import Conversation, ConversationMember, Message

PAGE = 50
MAX_PAGE = 100


class SendThrottle(UserRateThrottle):
    scope = "messenger_send"


class MessengerView(APIView):
    def get_permissions(self):
        return [ModuleRequired("messenger")(), permission_required(services.PERMISSION)()]


def _message(m: Message, me) -> dict:
    return {
        "id": m.pk,
        "text": m.text,
        "author": m.author_id,
        "author_name": services.user_name(m.author),
        "created_at": m.created_at,
        "mine": m.author_id == me.pk,
    }


def _conversations(me, members) -> list[dict]:
    members = list(
        members.select_related("conversation").order_by("-conversation__last_message_at")
    )
    ids = [m.conversation_id for m in members]
    last = services.last_messages(ids)
    people: dict[int, list] = {}
    for row in ConversationMember.objects.filter(conversation_id__in=ids).select_related("user"):
        people.setdefault(row.conversation_id, []).append(row.user)
    out = []
    for m in members:
        conv = m.conversation
        users = people.get(conv.pk, [])
        others = [u for u in users if u.pk != me.pk]
        title = conv.title if conv.kind == Conversation.GROUP else None
        if title is None:
            title = services.user_name(others[0]) if others else services.user_name(me)
        message = last.get(conv.pk)
        out.append(
            {
                "id": conv.pk,
                "kind": conv.kind,
                "title": title,
                "members": [{"id": u.pk, "name": services.user_name(u)} for u in users],
                "unread": m.unread,
                "last_message_at": conv.last_message_at,
                "last_message": None
                if message is None
                else {
                    "text": message.text[:200],
                    "author_name": services.user_name(message.author),
                    "created_at": message.created_at,
                    "mine": message.author_id == me.pk,
                },
            }
        )
    return out


class UsersView(MessengerView):
    """С кем можно переписываться: сотрудники компании с доступом к мессенджеру."""

    def get(self, request):
        users = services.chat_users()
        rows = sorted(
            (
                {"id": u.pk, "name": services.user_name(u)}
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
            conversation = services.create_group(me, request.data.get("title"), users)
        else:
            raise ValidationError({"kind": "Выберите: личный разговор или группа"})
        members = services.memberships_with_unread(me).filter(conversation_id=conversation.pk)
        return Response(_conversations(me, members)[0], status=status.HTTP_201_CREATED)


class ConversationView(MessengerView):
    def _own(self, request, pk):
        members = services.memberships_with_unread(request.user).filter(conversation_id=pk)
        if not members.exists():
            services.membership_of(request.user, pk)  # 404
        return members

    def get(self, request, pk):
        return Response(_conversations(request.user, self._own(request, pk))[0])

    def patch(self, request, pk):
        member = services.membership_of(request.user, pk)
        if member.conversation.kind != Conversation.GROUP:
            raise PermissionDenied("Назвать можно только группу")
        member.conversation.title = services.clean_title(request.data.get("title"))
        member.conversation.save(update_fields=["title"])
        return Response(_conversations(request.user, self._own(request, pk))[0])


class MembersView(MessengerView):
    def post(self, request, pk):
        member = services.membership_of(request.user, pk)
        users = services.pick_users(request.data.get("users"), exclude=request.user)
        services.add_members(member, users)
        members = services.memberships_with_unread(request.user).filter(conversation_id=pk)
        return Response(_conversations(request.user, members)[0])


class LeaveView(MessengerView):
    def post(self, request, pk):
        services.leave(services.membership_of(request.user, pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class MessagesView(MessengerView):
    """GET: последние сообщения (по возрастанию); after=<id> - только новее; before=<id> - старше;
    q - поиск по тексту. POST {text} - отправить."""

    def get_throttles(self):
        return [SendThrottle()] if self.request.method == "POST" else []

    def get(self, request, pk):
        member = services.membership_of(request.user, pk)
        qs = services.search_filter(
            Message.objects.filter(conversation_id=member.conversation_id).select_related("author"),
            request.query_params.get("q", ""),
        )
        try:
            limit = max(1, min(int(request.query_params.get("limit", PAGE)), MAX_PAGE))
            after = int(request.query_params["after"]) if "after" in request.query_params else None
            before = (
                int(request.query_params["before"]) if "before" in request.query_params else None
            )
        except ValueError:
            limit, after, before = PAGE, None, None
        if after is not None:
            rows = list(qs.filter(id__gt=after).order_by("id")[:limit])
            more = False
        else:
            if before is not None:
                qs = qs.filter(id__lt=before)
            rows = list(qs.order_by("-id")[: limit + 1])
            more = len(rows) > limit
            rows = list(reversed(rows[:limit]))
        return Response(
            {
                "results": [_message(m, request.user) for m in rows],
                "has_more": more,
                "last_read_id": member.last_read_id,
            }
        )

    def post(self, request, pk):
        member = services.membership_of(request.user, pk)
        message = services.send(member, request.data.get("text"))
        return Response(_message(message, request.user), status=status.HTTP_201_CREATED)


class ReadView(MessengerView):
    def post(self, request, pk):
        services.mark_read(services.membership_of(request.user, pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class UnreadView(MessengerView):
    """Сводка для значка в меню и уведомлений браузера: сколько непрочитанного и в каких
    разговорах (с последним сообщением каждого)."""

    def get(self, request):
        members = services.memberships_with_unread(request.user).filter(unread__gt=0)
        rows = _conversations(request.user, members)
        return Response({"total": sum(r["unread"] for r in rows), "conversations": rows})
