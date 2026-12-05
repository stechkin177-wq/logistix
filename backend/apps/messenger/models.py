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
    text = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["conversation", "id"], name="message_conv_idx")]

    def __str__(self):
        return self.text[:50]
