"""Внутренний мессенджер: кто может переписываться, разговоры, сообщения, непрочитанные.

Права в группе: админ (создатель) меняет название и значок, добавляет и убирает участников;
остальные пишут, отвечают, реагируют, закрепляют и могут выйти. Вышедший (или убранный) видит
переписку до момента выхода, но писать не может."""

from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, OuterRef, Q, Subquery
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from apps.core.models import Membership, User
from apps.core.tenancy import get_current_company_id

from .models import Conversation, ConversationMember, Message, Reaction, ThreadRead

PERMISSION = "messenger.use"
MAX_GROUP_MEMBERS = 50
MAX_TITLE = 120
MAX_ICON = 100_000
MAX_FORWARD = 20
MAX_MENTIONS = 50
MAX_QUOTE = 500
#: реакции, которые можно поставить (как у TransPRO)
EMOJIS = ("👍", "❤️", "🔥", "😀", "🙏", "👌")
#: правка и удаление своего сообщения - в течение двух недель
EDIT_WINDOW = timedelta(days=14)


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


def clean_icon(value) -> str:
    """Значок группы: пусто (убрать) или маленькая картинка data:image/..."""
    if value in (None, ""):
        return ""
    if not isinstance(value, str) or not value.startswith("data:image/"):
        raise ValidationError({"icon": "Значок должен быть картинкой"})
    if len(value) > MAX_ICON:
        raise ValidationError({"icon": "Картинка слишком большая"})
    return value


@transaction.atomic
def create_group(me: User, title, users: list[User], icon=None) -> Conversation:
    title = clean_title(title)
    icon = clean_icon(icon)
    if not users:
        raise ValidationError({"users": "Добавьте хотя бы одного участника"})
    if len(users) + 1 > MAX_GROUP_MEMBERS:
        raise ValidationError({"users": f"В группе не больше {MAX_GROUP_MEMBERS} участников"})
    conversation = Conversation.objects.create(
        kind=Conversation.GROUP,
        title=title,
        icon=icon,
        created_by=me,
        last_message_at=timezone.now(),
    )
    for user in [me, *users]:
        ConversationMember.objects.create(conversation=conversation, user=user)
    return conversation


def membership_of(user: User, pk) -> ConversationMember:
    """Участие пользователя в разговоре (в том числе уже вышедшего: читать можно);
    чужой или несуществующий разговор - 404."""
    member = (
        ConversationMember.objects.filter(user=user, conversation_id=pk)
        .select_related("conversation")
        .first()
    )
    if member is None:
        raise NotFound("Разговор не найден")
    return member


def active_membership_of(user: User, pk) -> ConversationMember:
    """Участие, с которым можно писать: из группы вышедшему писать нельзя."""
    member = membership_of(user, pk)
    if member.left_at is not None:
        raise PermissionDenied("Вы вышли из этой группы: писать больше нельзя")
    return member


def is_admin(member: ConversationMember) -> bool:
    c = member.conversation
    return (
        c.kind == Conversation.GROUP
        and member.left_at is None
        and c.created_by_id == member.user_id
    )


def _require_admin(member: ConversationMember) -> None:
    if member.conversation.kind != Conversation.GROUP:
        raise PermissionDenied("Это действие есть только у группы")
    if not is_admin(member):
        raise PermissionDenied("Менять группу может только её админ")


def update_group(member: ConversationMember, title, icon, *, has_icon: bool) -> None:
    _require_admin(member)
    conversation = member.conversation
    conversation.title = clean_title(title)
    fields = ["title"]
    if has_icon:
        conversation.icon = clean_icon(icon)
        fields.append("icon")
    conversation.save(update_fields=fields)


def clean_text(value) -> str:
    text = value.strip() if isinstance(value, str) else ""
    if not text:
        raise ValidationError({"text": "Напишите сообщение"})
    if len(text) > Message.MAX_LENGTH:
        raise ValidationError({"text": f"Не длиннее {Message.MAX_LENGTH} символов"})
    return text


def clean_mentions(conversation: Conversation, ids, me: User) -> list[int]:
    """Кого позвали через «@»: только действующие участники разговора, не сам автор."""
    if not isinstance(ids, list):
        return []
    wanted = [i for i in dict.fromkeys(ids) if isinstance(i, int) and i != me.pk]
    if not wanted:
        return []
    members = set(
        ConversationMember.objects.filter(
            conversation=conversation, user_id__in=wanted, left_at__isnull=True
        ).values_list("user_id", flat=True)
    )
    return [i for i in wanted if i in members][:MAX_MENTIONS]


def message_of(member: ConversationMember, pk) -> Message:
    qs = Message.objects.filter(pk=pk, conversation_id=member.conversation_id)
    if member.left_at is not None:  # вышедшему доступна переписка только до его выхода
        qs = qs.filter(created_at__lte=member.left_at)
    message = qs.select_related("author", "reply_to", "reply_to__author").first()
    if message is None:
        raise NotFound("Сообщение не найдено")
    return message


def _touch(*ids) -> None:
    Message.objects.filter(pk__in=[i for i in ids if i]).update(updated_at=timezone.now())


@transaction.atomic
def send(
    member: ConversationMember,
    text,
    *,
    reply_to=None,
    quote="",
    mention_ids=None,
    thread_root=None,
    forwarded_from="",
    opened=True,
) -> Message:
    """opened - пишущий видит этот разговор: всё в нём считается прочитанным."""
    conversation = member.conversation
    body = clean_text(text)
    reply = None
    for field, value in (("reply_to", reply_to), ("thread_root", thread_root)):
        if value not in (None, "") and not (str(value).isascii() and str(value).isdigit()):
            raise ValidationError({field: "Сообщение не найдено"})
    if reply_to not in (None, ""):
        reply = Message.objects.filter(
            pk=reply_to, conversation=conversation, removed_at__isnull=True
        ).first()
        if reply is None:
            raise ValidationError({"reply_to": "Сообщение, на которое вы отвечаете, не найдено"})
    root = None
    if thread_root not in (None, ""):
        root = Message.objects.filter(
            pk=thread_root,
            conversation=conversation,
            thread_root__isnull=True,
            removed_at__isnull=True,
        ).first()
        if root is None:
            raise ValidationError({"thread_root": "Ветку можно начать только от сообщения чата"})
    cut = quote.strip()[:MAX_QUOTE] if isinstance(quote, str) else ""
    message = Message.objects.create(
        conversation=conversation,
        author=member.user,
        text=body,
        reply_to=reply,
        reply_quote=cut if reply is not None and cut and cut in reply.text else "",
        mentions=clean_mentions(conversation, mention_ids, member.user),
        thread_root=root,
        forwarded_from_name=forwarded_from,
    )
    Conversation.objects.filter(pk=conversation.pk).update(last_message_at=message.created_at)
    if opened:
        ConversationMember.objects.filter(pk=member.pk).update(last_read_id=message.pk)
    if root is not None:
        _touch(root.pk)
        ThreadRead.objects.update_or_create(
            user=member.user, root=root, defaults={"last_read_id": message.pk}
        )
    return message


def _own_editable(member: ConversationMember, message: Message) -> None:
    if message.author_id != member.user_id:
        raise PermissionDenied("Менять можно только свои сообщения")
    if message.removed_at is not None:
        raise PermissionDenied("Сообщение уже удалено")
    if timezone.now() - message.created_at > EDIT_WINDOW:
        raise PermissionDenied("Сообщение старше двух недель: изменить или удалить его нельзя")


def edit(member: ConversationMember, message: Message, text, mention_ids=None) -> Message:
    _own_editable(member, message)
    message.text = clean_text(text)
    message.mentions = clean_mentions(member.conversation, mention_ids, member.user)
    message.edited_at = timezone.now()
    message.save(update_fields=["text", "mentions", "edited_at", "updated_at"])
    return message


@transaction.atomic
def remove(member: ConversationMember, message: Message) -> Message:
    _own_editable(member, message)
    message.text = ""
    message.mentions = []
    message.reply_quote = ""
    message.pinned_at = None
    message.pinned_by = None
    message.removed_at = timezone.now()
    message.save(
        update_fields=[
            "text",
            "mentions",
            "reply_quote",
            "pinned_at",
            "pinned_by",
            "removed_at",
            "updated_at",
        ]
    )
    Reaction.objects.filter(message=message).delete()
    if message.thread_root_id:
        _touch(message.thread_root_id)
    return message


@transaction.atomic
def react(member: ConversationMember, message: Message, emoji) -> Message:
    if emoji not in EMOJIS:
        raise ValidationError({"emoji": "Такой реакции нет"})
    if message.removed_at is not None:
        raise PermissionDenied("Сообщение удалено")
    existing = Reaction.objects.filter(message=message, user=member.user, emoji=emoji)
    if existing.exists():
        existing.delete()
    else:
        Reaction.objects.create(message=message, user=member.user, emoji=emoji)
    _touch(message.pk)
    message.refresh_from_db()
    return message


def toggle_pin(member: ConversationMember, message: Message) -> Message:
    if message.removed_at is not None or message.thread_root_id is not None:
        raise PermissionDenied("Закрепить можно только сообщение основного чата")
    if message.pinned_at is None:
        message.pinned_at = timezone.now()
        message.pinned_by = member.user
    else:
        message.pinned_at = None
        message.pinned_by = None
    message.save(update_fields=["pinned_at", "pinned_by", "updated_at"])
    return message


@transaction.atomic
def forward(member: ConversationMember, message: Message, conversation_ids) -> int:
    """Пересылает сообщение в другие разговоры, где пишущий - действующий участник."""
    if message.removed_at is not None:
        raise PermissionDenied("Удалённое сообщение переслать нельзя")
    if not isinstance(conversation_ids, list) or not conversation_ids:
        raise ValidationError({"conversation_ids": "Выберите, куда переслать"})
    if len(conversation_ids) > MAX_FORWARD:
        raise ValidationError({"conversation_ids": "Не больше двадцати разговоров за раз"})
    if not all(isinstance(i, int) for i in conversation_ids):
        raise ValidationError({"conversation_ids": "Выберите разговоры из списка"})
    targets = list(
        ConversationMember.objects.filter(
            user=member.user, conversation_id__in=set(conversation_ids), left_at__isnull=True
        ).select_related("conversation")
    )
    if len(targets) != len(set(conversation_ids)):
        raise ValidationError({"conversation_ids": "Один из разговоров недоступен"})
    origin = message.forwarded_from_name or user_name(message.author)
    for target in targets:
        send(target, message.text, forwarded_from=origin, opened=False)
    return len(targets)


def mark_read(member: ConversationMember) -> None:
    last = (
        Message.objects.filter(conversation_id=member.conversation_id)
        .order_by("-id")
        .values_list("id", flat=True)
        .first()
    )
    if member.left_at is None and last is not None and last > member.last_read_id:
        ConversationMember.objects.filter(pk=member.pk).update(last_read_id=last)


def mark_thread_read(member: ConversationMember, root: Message) -> None:
    last = (
        Message.objects.filter(thread_root=root)
        .order_by("-id")
        .values_list("id", flat=True)
        .first()
    )
    if last is not None:
        ThreadRead.objects.update_or_create(
            user=member.user, root=root, defaults={"last_read_id": last}
        )


@transaction.atomic
def add_members(member: ConversationMember, users: list[User]) -> None:
    _require_admin(member)
    conversation = member.conversation
    rows = {m.user_id: m for m in ConversationMember.objects.filter(conversation=conversation)}
    fresh = [u for u in users if u.pk not in rows or rows[u.pk].left_at is not None]
    active = sum(1 for m in rows.values() if m.left_at is None)
    if active + len(fresh) > MAX_GROUP_MEMBERS:
        raise ValidationError({"users": f"В группе не больше {MAX_GROUP_MEMBERS} участников"})
    # новый участник не видит как непрочитанное то, что было до него
    last = (
        Message.objects.filter(conversation=conversation)
        .order_by("-id")
        .values_list("id", flat=True)
    ).first() or 0
    for user in fresh:
        row = rows.get(user.pk)
        if row is None:
            ConversationMember.objects.create(
                conversation=conversation, user=user, last_read_id=last
            )
        else:  # вернули вышедшего
            row.left_at = None
            row.last_read_id = last
            row.save(update_fields=["left_at", "last_read_id"])


def remove_member(member: ConversationMember, user_id: int) -> None:
    _require_admin(member)
    if user_id == member.user_id:
        raise ValidationError({"user": "Из группы можно выйти, но не убрать себя"})
    target = ConversationMember.objects.filter(
        conversation=member.conversation, user_id=user_id, left_at__isnull=True
    ).first()
    if target is None:
        raise NotFound("Участник не найден")
    _leave(target)


def _leave(member: ConversationMember) -> None:
    last = (
        Message.objects.filter(conversation_id=member.conversation_id)
        .order_by("-id")
        .values_list("id", flat=True)
        .first()
    )
    member.left_at = timezone.now()
    member.last_read_id = max(member.last_read_id, last or 0)
    member.save(update_fields=["left_at", "last_read_id"])


@transaction.atomic
def leave(member: ConversationMember) -> None:
    conversation = member.conversation
    if conversation.kind != Conversation.GROUP:
        raise PermissionDenied("Из личного разговора выйти нельзя")
    if member.left_at is not None:
        return
    was_admin = is_admin(member)
    _leave(member)
    if was_admin:
        _hand_over(conversation, member.user_id)


def _hand_over(conversation: Conversation, old_admin: int) -> None:
    """Группа не остаётся без админа: им становится самый давний из работающих участников."""
    heir = (
        ConversationMember.objects.filter(
            conversation=conversation, left_at__isnull=True, user_id__in=list(chat_users())
        )
        .exclude(user_id=old_admin)
        .order_by("joined_at", "id")
        .first()
    )
    if heir is not None:
        conversation.created_by_id = heir.user_id
        conversation.save(update_fields=["created_by"])


def employee_left(company_id: int, user_id: int) -> None:
    """Сотрудника отключили: его группы получают нового админа."""
    from apps.core.tenancy import tenant_context

    with tenant_context(company_id):
        groups = Conversation.objects.filter(kind=Conversation.GROUP, created_by_id=user_id)
        for conversation in groups:
            _hand_over(conversation, user_id)


def unread_subquery(user: User):
    """Число чужих сообщений новее last_read_id участника (для annotate по ConversationMember)."""
    return Coalesce(
        Subquery(
            Message.objects.filter(
                conversation_id=OuterRef("conversation_id"),
                id__gt=OuterRef("last_read_id"),
                removed_at__isnull=True,
            )
            .exclude(author=user)
            .order_by()
            .values("conversation_id")
            .annotate(c=Count("id"))
            .values("c")
        ),
        0,
    )


def mentions_subquery(user: User):
    """Сколько непрочитанных сообщений зовут пользователя через «@»."""
    return Coalesce(
        Subquery(
            Message.objects.filter(
                conversation_id=OuterRef("conversation_id"),
                id__gt=OuterRef("last_read_id"),
                removed_at__isnull=True,
                mentions__contains=[user.pk],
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
    return ConversationMember.objects.filter(user=user).annotate(
        unread=unread_subquery(user), mention_count=mentions_subquery(user)
    )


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
    return qs.filter(Q(text__icontains=q), removed_at__isnull=True) if q else qs
