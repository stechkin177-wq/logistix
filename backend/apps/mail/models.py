from django.conf import settings
from django.db import models

from apps.core.files import company_files
from apps.core.models import TenantModel


class MailAccount(TenantModel):
    """Почтовый ящик компании для исходящих писем (SMTP). Ящиков может быть несколько
    (info@, buh@...): в письме выбирается «От кого», один ящик - по умолчанию.

    Подключает сама компания (свой почтовый сервис): платного сервиса отправки мы не подключаем.
    Пароль хранится зашифрованным (apps.mail.crypto) и наружу не отдаётся."""

    SSL = "ssl"
    STARTTLS = "starttls"
    NONE = "none"
    SECURITY = [(SSL, "SSL/TLS"), (STARTTLS, "STARTTLS"), (NONE, "Без шифрования")]

    audit_masked_fields = ("password_enc", "username")

    name = models.CharField(max_length=120, blank=True)
    host = models.CharField(max_length=255)
    port = models.PositiveIntegerField(default=587)
    security = models.CharField(max_length=10, choices=SECURITY, default=STARTTLS)
    username = models.CharField(max_length=255, blank=True)
    password_enc = models.TextField(blank=True)
    from_email = models.EmailField()
    from_name = models.CharField(max_length=120, blank=True)
    is_active = models.BooleanField(default=True)
    # «только отправка»: ящик используется лишь для исходящих писем, входящие не читаются
    send_only = models.BooleanField(default=True)
    # ящик по умолчанию подставляется в новое письмо; в компании он один
    is_default = models.BooleanField(default=False)
    # подпись (простой текст: имя, должность, телефон, сайт) добавляется внизу нового письма
    signature = models.TextField(blank=True)
    # владелец ящика (например, бухгалтер): ящик и его письма видит он сам и владелец компании,
    # ему же ящик подставляется в «От кого». Один сотрудник - один ящик. Пусто - общий ящик
    # компании (виден только владельцу компании).
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-is_default", "name", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company"],
                condition=models.Q(is_default=True),
                name="mailaccount_one_default",
            ),
            models.UniqueConstraint(
                fields=["company", "owner"],
                condition=models.Q(owner__isnull=False),
                name="mailaccount_one_per_owner",
            ),
        ]

    def __str__(self):
        return self.from_email


class MailTemplate(TenantModel):
    """Шаблон письма с подстановками {{ order_number }}, {{ client_name }} и т. п."""

    name = models.CharField(max_length=120)
    subject = models.CharField(max_length=200, blank=True)
    body = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "name"], name="mailtemplate_company_name_uniq"
            ),
        ]

    def __str__(self):
        return self.name


class MailMessage(TenantModel):
    """Исходящее письмо: тема, получатели, состояние отправки, привязка к записям."""

    DRAFT = "draft"
    SENT = "sent"
    FAILED = "failed"
    STATES = [(DRAFT, "Черновик"), (SENT, "Отправлено"), (FAILED, "Ошибка")]

    audit_masked_fields = ("to", "cc", "bcc", "subject", "body", "body_html")

    to = models.JSONField(default=list)
    cc = models.JSONField(default=list)
    bcc = models.JSONField(default=list)
    subject = models.CharField(max_length=200)
    # текстовая версия письма; body_html - очищенный HTML из редактора (пусто: письмо текстом)
    body = models.TextField(blank=True)
    body_html = models.TextField(blank=True)
    account = models.ForeignKey(
        MailAccount, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    state = models.CharField(max_length=10, choices=STATES, default=DRAFT)
    error = models.CharField(max_length=300, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    order = models.ForeignKey(
        "forwarding.Order", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    trip = models.ForeignKey(
        "forwarding.Trip", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    client = models.ForeignKey(
        "forwarding.Client", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    carrier = models.ForeignKey(
        "forwarding.Carrier", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["company", "state", "created_at"], name="mailmsg_state")]

    def __str__(self):
        return self.subject


def attachment_upload_path(instance, filename: str) -> str:
    """Загруженный файл письма: случайное имя в каталоге компании (имя файла - в filename)."""
    import uuid
    from pathlib import PurePath

    suffix = PurePath(filename).suffix.lower()[:10]
    return f"mail_files/{instance.company_id}/{uuid.uuid4().hex}{suffix}"


class MailAttachment(TenantModel):
    """Вложение письма: выданный документ (файл формируется при отправке по шаблону) либо
    файл с диска. Файл загружается заранее (message пуст), при создании письма привязывается."""

    message = models.ForeignKey(
        MailMessage, null=True, blank=True, on_delete=models.CASCADE, related_name="attachments"
    )
    document = models.ForeignKey(
        "documents.IssuedDocument", null=True, on_delete=models.SET_NULL, related_name="+"
    )
    filename = models.CharField(max_length=255, blank=True)
    file = models.FileField(
        upload_to=attachment_upload_path, storage=company_files, blank=True, max_length=255
    )
    size = models.PositiveIntegerField(default=0)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True, null=True)

    class Meta:
        ordering = ["id"]
