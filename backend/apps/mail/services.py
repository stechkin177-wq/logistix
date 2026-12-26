"""Исходящая почта: проверка SMTP-сервера, подстановки шаблона, отправка письма компании."""

import ipaddress
import re
import smtplib
import socket
import ssl
from datetime import timedelta

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import EmailMultiAlternatives, get_connection
from django.core.validators import validate_email
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from apps.documents import services as document_services

from . import crypto
from .models import MailAccount, MailAttachment, MailMessage

ALLOWED_PORTS = {25, 465, 587, 2525}
MAX_RECIPIENTS = 10
MAX_ATTACHMENTS = 20  # выданные документы и файлы с диска вместе
MAX_FILE_BYTES = 4 * 1024 * 1024  # запрос больше 4,5 МБ не пропускает площадка
MAX_TOTAL_BYTES = 25 * 1024 * 1024
FILE_SUFFIXES = {
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".jpg", ".jpeg", ".png", ".gif", ".txt",
    ".zip", ".rtf", ".odt", ".ods",
}  # fmt: skip
PLACEHOLDER = re.compile(r"\{\{\s*([a-z_]+)\s*\}\}")


class MailNotConfigured(APIException):
    status_code = 409
    default_detail = "Почтовый ящик компании не настроен или выключен"
    default_code = "mail_not_configured"


class MailLimitReached(APIException):
    status_code = 429
    default_detail = "Достигнут суточный предел писем компании"
    default_code = "mail_daily_limit"


def render_template(text: str, context: dict) -> str:
    """Подставляет {{ имя }} из разрешённого набора; неизвестное имя остаётся как есть."""
    return PLACEHOLDER.sub(lambda m: str(context.get(m.group(1), m.group(0))), text or "")


def clean_addresses(values, field: str, *, required: bool) -> list[str]:
    if not isinstance(values, list):
        raise ValidationError({field: "Ожидается список адресов"})
    out: list[str] = []
    for raw in values:
        if not isinstance(raw, str):
            raise ValidationError({field: "Адрес должен быть строкой"})
        value = raw.strip()
        if not value:
            continue
        if "\n" in value or "\r" in value or "," in value:
            raise ValidationError({field: f"Некорректный адрес: {value[:60]}"})
        try:
            validate_email(value)
        except DjangoValidationError:
            raise ValidationError({field: f"Некорректный адрес: {value[:60]}"}) from None
        if value.lower() not in {x.lower() for x in out}:
            out.append(value)
    if required and not out:
        raise ValidationError({field: "Укажите хотя бы одного получателя"})
    if len(out) > MAX_RECIPIENTS:
        raise ValidationError({field: f"Не больше {MAX_RECIPIENTS} адресов"})
    return out


def ensure_public_host(host: str) -> None:
    """SMTP-сервер не должен указывать во внутреннюю сеть (защита от SSRF)."""
    if getattr(settings, "MAIL_ALLOW_PRIVATE_HOSTS", False):
        return
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        raise ValidationError({"host": "Не удалось найти SMTP-сервер по этому адресу"}) from None
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise ValidationError(
                {"host": "Адрес сервера ведёт во внутреннюю сеть: он не разрешён"}
            )


def validate_account_fields(host: str, port: int) -> None:
    if port not in ALLOWED_PORTS:
        raise ValidationError(
            {"port": f"Допустимые порты: {', '.join(map(str, sorted(ALLOWED_PORTS)))}"}
        )
    ensure_public_host(host)


def _connection(account: MailAccount):
    return get_connection(
        backend="django.core.mail.backends.smtp.EmailBackend",
        host=account.host,
        port=account.port,
        username=account.username or None,
        password=crypto.decrypt(account.password_enc) or None,
        use_ssl=account.security == MailAccount.SSL,
        use_tls=account.security == MailAccount.STARTTLS,
        timeout=getattr(settings, "MAIL_SMTP_TIMEOUT", 15),
        fail_silently=False,
    )


def _from_header(account: MailAccount) -> str:
    name = account.from_name.replace("\n", " ").replace("\r", " ").replace('"', "").strip()
    return f'"{name}" <{account.from_email}>' if name else account.from_email


def _short_error(exc: Exception) -> str:
    """Короткая причина без секретов: класс ошибки и начало сообщения сервера."""
    text = " ".join(str(exc).split())[:200]
    return f"{type(exc).__name__}: {text}" if text else type(exc).__name__


def _daily_count() -> int:
    since = timezone.now() - timedelta(days=1)
    return MailMessage.objects.filter(state=MailMessage.SENT, sent_at__gte=since).count()


def default_account(user=None, accounts=None) -> MailAccount | None:
    """Ящик для письма по умолчанию. Если у пользователя есть свой включённый ящик, то он;
    иначе ящик компании по умолчанию; если не помечен - первый включённый. `accounts` -
    ящики, доступные пользователю (по умолчанию все ящики компании)."""
    accounts = list(MailAccount.objects.all() if accounts is None else accounts)
    if user is not None and getattr(user, "pk", None):
        for acc in accounts:
            if acc.owner_id == user.pk and acc.is_active:
                return acc
    shared = [a for a in accounts if a.owner_id is None]
    for acc in shared:
        if acc.is_default and acc.is_active:
            return acc
    return next((a for a in shared + accounts if a.is_active), None)


def send_message(message: MailMessage, *, account: MailAccount | None = None) -> MailMessage:
    """Отправляет письмо ящиком письма (поле «От кого»), иначе ящиком по умолчанию, и
    записывает результат (sent или failed + причина)."""
    account = account or message.account or default_account(message.created_by)
    if account is None or not account.is_active:
        raise MailNotConfigured()
    if _daily_count() >= getattr(settings, "MAIL_DAILY_LIMIT", 200):
        raise MailLimitReached()
    email = EmailMultiAlternatives(
        subject=message.subject,
        body=message.body or _plain_from_html(message.body_html),
        from_email=_from_header(account),
        to=list(message.to),
        cc=list(message.cc),
        bcc=list(message.bcc),
        connection=_connection(account),
    )
    if message.body_html:
        email.attach_alternative(f"<div>{message.body_html}</div>", "text/html")
    try:  # адрес мог стать внутренним уже после сохранения
        ensure_public_host(account.host)
    except ValidationError:
        message.state = MailMessage.FAILED
        message.error = "Сервер почты недоступен или не разрешён"
        message.save(update_fields=["state", "error"])
        return message
    for att in message.attachments.select_related("document__template_version"):
        if att.document is not None:
            content, content_type, name = document_services.render_attachment(att.document)
            email.attach(_attachment_name(att.filename, name), content, content_type)
        elif att.file:
            try:
                with att.file.open("rb") as fh:
                    data = fh.read()
            except OSError:
                message.state = MailMessage.FAILED
                message.error = f"Файл вложения не найден: {att.filename}"[:300]
                message.save(update_fields=["state", "error"])
                return message
            email.attach(att.filename or "file", data, _guess_type(att.filename))
        else:  # документ убрали навсегда: письмо без обещанного вложения не уходит
            message.state = MailMessage.FAILED
            message.error = f"Вложения больше нет: {att.filename or 'документ'}"[:300]
            message.save(update_fields=["state", "error"])
            return message
    message.attempts += 1
    if message.account_id != account.pk:
        message.account = account
    try:
        email.send(fail_silently=False)
    except (smtplib.SMTPException, OSError, ssl.SSLError) as exc:
        message.state = MailMessage.FAILED
        message.error = _short_error(exc)
    else:
        message.state = MailMessage.SENT
        message.error = ""
        message.sent_at = timezone.now()
    message.save(update_fields=["state", "error", "sent_at", "attempts", "account"])
    return message


def _plain_from_html(html: str) -> str:
    from .html import html_to_text

    return html_to_text(html)


def _guess_type(filename: str) -> str:
    import mimetypes

    return mimetypes.guess_type(filename or "")[0] or "application/octet-stream"


def _attachment_name(stored: str, rendered: str) -> str:
    """Имя вложения: сохранённое имя с расширением фактически собранного файла
    (HTML-документ уходит PDF или HTML, устаревший - DOCX)."""
    if not stored:
        return rendered
    ext = rendered.rsplit(".", 1)[-1] if "." in rendered else ""
    stem = stored.rsplit(".", 1)[0] if "." in stored else stored
    return f"{stem}.{ext}" if ext else stored


def attach_documents(message: MailMessage, documents) -> None:
    for doc in documents:
        ext = document_services.attachment_extension(doc)
        MailAttachment.objects.create(
            message=message, document=doc, filename=f"{doc.number or doc.kind}.{ext}"
        )


def validate_upload(upload) -> str:
    """Проверка файла с диска (тип по расширению, размер); возвращает безопасное имя файла."""
    name = (upload.name or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    name = "".join(ch for ch in name if ch >= " " and ch not in '"<>|?*:')[:255] or "file"
    suffix = ("." + name.rsplit(".", 1)[-1]).lower() if "." in name else ""
    if suffix not in FILE_SUFFIXES:
        raise ValidationError(
            {"file": "Допустимы PDF, Word, Excel, изображения, TXT, ZIP и похожие файлы"}
        )
    if upload.size <= 0:
        raise ValidationError({"file": "Файл пустой"})
    if upload.size > MAX_FILE_BYTES:
        raise ValidationError({"file": f"Файл больше {MAX_FILE_BYTES // (1024 * 1024)} МБ"})
    return name


def attach_uploads(message: MailMessage, uploads) -> None:
    """Привязывает загруженные заранее файлы к письму (общий размер ограничен)."""
    if sum(u.size for u in uploads) > MAX_TOTAL_BYTES:
        raise ValidationError(
            {"attachments": f"Вложения больше {MAX_TOTAL_BYTES // (1024 * 1024)} МБ"}
        )
    for upload in uploads:
        upload.message = message
        upload.save(update_fields=["message"])
