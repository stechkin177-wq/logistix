from django.db import models

from apps.core.models import TenantModel


class Conversation(TenantModel):
    """Разговор сотрудников компании: личный (двое) или групповой (с названием).

    Личный разговор между двумя сотрудниками один: пара задаётся ключом direct_key
    («меньший id:больший id»), повторное «Новый разговор» открывает уже существующий."""

    DIRECT = "direct"
    GROUP = "group"
    KINDS = [(DIRECT, "Личный"), (GROUP, "Группа")]

    kind = models.CharField(max_length=8, choices=KINDS)
    title = models.CharField(max_length=120, blank=True)
    direct_key = models.CharField(max_length=40, blank=True)
    created_by = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # значок группы: маленькая картинка data:image/... (сжимается в браузере до 128x128)
    icon = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # время последнего сообщения (или создания): по нему сортируется список разговоров
    last_message_at = models.DateTimeField(db_index=True)

    class Meta:
        ordering = ["-last_message_at", "-id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "direct_key"],
                condition=~models.Q(direct_key=""),
                name="conversation_direct_key_uniq",
            ),
            models.CheckConstraint(
                condition=models.Q(kind__in=["direct", "group"]), name="conversation_kind_valid"
            ),
        ]

    def __str__(self):
        return self.title or f"{self.kind} #{self.pk}"


class ConversationMember(TenantModel):
    """Участник разговора. last_read_id - id последнего прочитанного сообщения (непрочитанные:
    сообщения других авторов с большим id)."""

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="+")
    joined_at = models.DateTimeField(auto_now_add=True)
    last_read_id = models.BigIntegerField(default=0)
    # вышел из группы (или убран админом): переписка видна до этого момента, писать нельзя
    left_at = models.DateTimeField(null=True, blank=True)
    # личные пометки участника: избранный (наверху списка) и в архиве; остальные их не видят
    starred_at = models.DateTimeField(null=True, blank=True)
    archived_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["conversation", "user"], name="conversationmember_conv_user_uniq"
            ),
        ]
        indexes = [models.Index(fields=["company", "user"], name="convmember_user_idx")]

    def __str__(self):
        return f"{self.conversation_id}: {self.user_id}"


class Message(TenantModel):
    MAX_LENGTH = 4000

    conversation = models.ForeignKey(
        Conversation, on_delete=models.CASCADE, related_name="messages"
    )
    author = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    text = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # любое изменение (правка, удаление, реакция, закрепление, ответ в ветке): по нему опрос
    # дотягивает изменившееся, а не только новое
    updated_at = models.DateTimeField(auto_now=True, db_index=True)
    edited_at = models.DateTimeField(null=True, blank=True)
    # удалённое автором: текст стирается, в чате остаётся пометка «Сообщение удалено»
    removed_at = models.DateTimeField(null=True, blank=True)
    reply_to = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # выделенный фрагмент, на который ответили (вместо всего текста)
    reply_quote = models.CharField(max_length=500, blank=True)
    forwarded_from_name = models.CharField(max_length=255, blank=True)
    pinned_at = models.DateTimeField(null=True, blank=True)
    pinned_by = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # id сотрудников, которых позвали через «@»
    mentions = models.JSONField(default=list, blank=True)
    # ответ в ветке: id корневого сообщения (в основном чате не показывается)
    thread_root = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.CASCADE, related_name="thread_replies"
    )

    class Meta:
        ordering = ["id"]
        indexes = [
            models.Index(fields=["conversation", "id"], name="message_conv_idx"),
            models.Index(fields=["conversation", "updated_at"], name="message_conv_upd_idx"),
        ]

    def __str__(self):
        return self.text[:50]


class Reaction(TenantModel):
    """Реакция сотрудника на сообщение (один и тот же эмодзи от одного человека - один раз)."""

    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="+")
    emoji = models.CharField(max_length=16)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(
                fields=["message", "user", "emoji"], name="reaction_message_user_emoji_uniq"
            ),
        ]

    def __str__(self):
        return f"{self.message_id}: {self.emoji}"


class ThreadRead(TenantModel):
    """До какого ответа сотрудник прочитал ветку (для отметки «в ветке есть новое»)."""

    user = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="+")
    root = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="+")
    last_read_id = models.BigIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "root"], name="threadread_user_root_uniq"),
        ]

    def __str__(self):
        return f"{self.root_id}: {self.user_id}"
