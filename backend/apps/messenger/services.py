"""Внутренний мессенджер: кто может переписываться, разговоры, сообщения, непрочитанные."""

from django.db import IntegrityError, transaction
from django.db.models import Count, OuterRef, Q, Subquery
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from apps.core.models import Membership, User
from apps.core.tenancy import get_current_company_id

from .models import Conversation, ConversationMember, Message

PERMISSION = "messenger.use"
MAX_GROUP_MEMBERS = 50
MAX_TITLE = 120


def user_name(user) -> str:
    if user is None:
        return "Удалённый пользователь"
    return user.full_name or str(user)


def chat_users():
    """Сотрудники текущей компании, которым доступен мессенджер: {id: User}."""
    memberships = Membership.objects.filter(
        company_id=get_current_company_id(),
        is_active=True,
        user__is_active=True,
        role__permissions__contains=[PERMISSION],
    ).select_related("user")
    return {m.user_id: m.user for m in memberships}


def pick_users(ids, *, exclude: User) -> list[User]:
    """Адресаты из списка id: только сотрудники компании с доступом к мессенджеру, не сам автор."""
    if not isinstance(ids, list) or not all(isinstance(i, int) for i in ids):
        raise ValidationError({"users": "Выберите сотрудников из списка"})
    wanted = list(dict.fromkeys(i for i in ids if i != exclude.pk))
    available = chat_users()
    missing = [i for i in wanted if i not in available]
    if missing:
        raise ValidationError({"users": "Этот сотрудник недоступен для переписки"})
    return [available[i] for i in wanted]


def _direct_key(a: int, b: int) -> str:
    return f"{min(a, b)}:{max(a, b)}"


@transaction.atomic
def open_direct(me: User, other: User) -> Conversation:
    if other.pk == me.pk:
        raise ValidationError({"user": "Нельзя написать самому себе"})
    key = _direct_key(me.pk, other.pk)
    conversation = Conversation.objects.filter(direct_key=key).first()
    if conversation is not None:
        return conversation
    try:
        with transaction.atomic():
            conversation = Conversation.objects.create(
                kind=Conversation.DIRECT,
                direct_key=key,
                created_by=me,
                last_message_at=timezone.now(),
            )
    except IntegrityError:  # одновременно создали с другой стороны
        return Conversation.objects.get(direct_key=key)
    ConversationMember.objects.create(conversation=conversation, user=me)
    ConversationMember.objects.create(conversation=conversation, user=other)
    return conversation


def clean_title(value) -> str:
    title = value.strip() if isinstance(value, str) else ""
    if not title:
        raise ValidationError({"title": "Назовите группу"})
    if len(title) > MAX_TITLE:
        raise ValidationError({"title": f"Не длиннее {MAX_TITLE} символов"})
    return title


@transaction.atomic
def create_group(me: User, title, users: list[User]) -> Conversation:
    title = clean_title(title)
    if not users:
        raise ValidationError({"users": "Добавьте хотя бы одного участника"})
    if len(users) + 1 > MAX_GROUP_MEMBERS:
        raise ValidationError({"users": f"В группе не больше {MAX_GROUP_MEMBERS} участников"})
    conversation = Conversation.objects.create(
        kind=Conversation.GROUP, title=title, created_by=me, last_message_at=timezone.now()
    )
    for user in [me, *users]:
        ConversationMember.objects.create(conversation=conversation, user=user)
    return conversation


def membership_of(user: User, pk) -> ConversationMember:
    """Участие пользователя в разговоре; чужой или несуществующий разговор - 404."""
    member = (
        ConversationMember.objects.filter(user=user, conversation_id=pk)
        .select_related("conversation")
        .first()
    )
    if member is None:
        raise NotFound("Разговор не найден")
    return member


def clean_text(value) -> str:
    text = value.strip() if isinstance(value, str) else ""
    if not text:
        raise ValidationError({"text": "Напишите сообщение"})
    if len(text) > Message.MAX_LENGTH:
        raise ValidationError({"text": f"Не длиннее {Message.MAX_LENGTH} символов"})
    return text


@transaction.atomic
def send(member: ConversationMember, text) -> Message:
    message = Message.objects.create(
        conversation=member.conversation, author=member.user, text=clean_text(text)
    )
    Conversation.objects.filter(pk=member.conversation_id).update(
        last_message_at=message.created_at
    )
    # своё сообщение сразу прочитано
    ConversationMember.objects.filter(pk=member.pk).update(last_read_id=message.pk)
    return message


def mark_read(member: ConversationMember) -> None:
    last = (
        Message.objects.filter(conversation_id=member.conversation_id)
        .order_by("-id")
        .values_list("id", flat=True)
        .first()
    )
    if last is not None and last > member.last_read_id:
        ConversationMember.objects.filter(pk=member.pk).update(last_read_id=last)


def add_members(member: ConversationMember, users: list[User]) -> None:
    conversation = member.conversation
    if conversation.kind != Conversation.GROUP:
        raise PermissionDenied("В личный разговор участников добавить нельзя")
    current = set(conversation.members.values_list("user_id", flat=True))
    fresh = [u for u in users if u.pk not in current]
    if len(current) + len(fresh) > MAX_GROUP_MEMBERS:
        raise ValidationError({"users": f"В группе не больше {MAX_GROUP_MEMBERS} участников"})
    # новый участник не видит как непрочитанное то, что было до него
    last = (
        Message.objects.filter(conversation=conversation)
        .order_by("-id")
        .values_list("id", flat=True)
    ).first() or 0
    for user in fresh:
        ConversationMember.objects.create(conversation=conversation, user=user, last_read_id=last)


def leave(member: ConversationMember) -> None:
    if member.conversation.kind != Conversation.GROUP:
        raise PermissionDenied("Из личного разговора выйти нельзя")
    member.delete()


def unread_subquery(user: User):
    """Число чужих сообщений новее last_read_id участника (для annotate по ConversationMember)."""
    return Coalesce(
        Subquery(
            Message.objects.filter(
                conversation_id=OuterRef("conversation_id"), id__gt=OuterRef("last_read_id")
            )
            .exclude(author=user)
            .order_by()
            .values("conversation_id")
            .annotate(c=Count("id"))
            .values("c")
        ),
        0,
    )


def memberships_with_unread(user: User):
    return ConversationMember.objects.filter(user=user).annotate(unread=unread_subquery(user))


def last_messages(conversation_ids) -> dict[int, Message]:
    rows = (
        Message.objects.filter(conversation_id__in=conversation_ids)
        .select_related("author")
        .order_by("conversation_id", "-id")
        .distinct("conversation_id")
    )
    return {m.conversation_id: m for m in rows}


def search_filter(qs, q: str):
    q = (q or "").strip()
    return qs.filter(Q(text__icontains=q)) if q else qs
