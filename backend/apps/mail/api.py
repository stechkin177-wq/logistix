from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.db.models import Max, Q
from django.http import FileResponse
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from apps.core.api_permissions import permission_any, permission_required
from apps.core.audit import services as audit_services
from apps.core.audit.mixins import AuditedMixin
from apps.core.files import open_or_404
from apps.core.models import Company, Membership
from apps.core.pagination import StandardPagination
from apps.core.permissions_catalog import ADMIN_ROLE_NAME
from apps.core.visibility import restrict
from apps.documents.access import readable
from apps.documents.models import IssuedDocument
from apps.finance.models import Invoice
from apps.forwarding.models import Carrier, Client, Order, Trip

from . import context as mail_context
from . import crypto, services
from .html import html_to_text, sanitize_mail_html
from .models import MailAccount, MailAttachment, MailMessage, MailTemplate

OWN_ONLY = "mail.own_only"


def _can(request, code: str) -> bool:
    membership = getattr(request, "membership", None)
    role = membership.role if membership is not None else None
    return bool(role is not None and code in role.permissions)


def _own_only(request) -> bool:
    """Роль ограничена письмами самого пользователя («Видеть только свои»)."""
    return _can(request, OWN_ONLY)


def is_company_owner(request) -> bool:
    """Владелец компании: сотрудник с системной ролью «Администратор» (её получает создатель
    компании; отдельного признака владельца в проекте нет)."""
    membership = getattr(request, "membership", None)
    role = membership.role if membership is not None else None
    return bool(role is not None and role.is_system and role.name == ADMIN_ROLE_NAME)


def full_mail_access(request) -> bool:
    """Все ящики и все письма компании видит только владелец; «Видеть только свои» его сужает."""
    return is_company_owner(request) and not _own_only(request)


def visible_accounts(request):
    """Ящики, доступные пользователю: владелец компании видит все (включая общие без сотрудника),
    остальные - только свой. Право mail.manage_account чужие ящики не открывает."""
    qs = MailAccount.objects.select_related("owner")
    if full_mail_access(request):
        return qs
    return qs.filter(owner=request.user)


class MailSendThrottle(UserRateThrottle):
    scope = "mail_send"


# --- ящики компании ---


class AccountSerializer(serializers.ModelSerializer):
    password = serializers.CharField(
        write_only=True, required=False, allow_blank=True, trim_whitespace=False
    )
    has_password = serializers.SerializerMethodField()
    owner = serializers.PrimaryKeyRelatedField(
        queryset=get_user_model().objects.all(), required=False, allow_null=True
    )
    owner_name = serializers.SerializerMethodField()

    class Meta:
        model = MailAccount
        fields = [
            "id", "name", "host", "port", "security", "username", "password", "has_password",
            "from_email", "from_name", "is_active", "send_only", "is_default", "signature",
            "owner", "owner_name", "updated_at",
        ]  # fmt: skip
        read_only_fields = ["id", "updated_at"]

    def get_has_password(self, obj):
        return bool(obj.password_enc)

    def get_owner_name(self, obj):
        owner = obj.owner
        return (owner.full_name or owner.email or "") if owner else ""

    def validate_owner(self, value):
        request = self.context["request"]
        if (
            value is not None
            and not Membership.objects.filter(
                user=value, company_id=request.membership.company_id, is_active=True
            ).exists()
        ):
            raise serializers.ValidationError("Сотрудник не найден в компании")
        if value is not None:  # один сотрудник - один ящик
            taken = MailAccount.objects.filter(owner=value)
            if self.instance is not None:
                taken = taken.exclude(pk=self.instance.pk)
            if taken.exists():
                raise serializers.ValidationError("У этого сотрудника уже есть почтовый ящик")
        return value

    def validate_signature(self, value):
        if len(value) > 2000:
            raise serializers.ValidationError("Подпись не длиннее 2000 знаков")
        return value

    def validate(self, attrs):
        host = attrs.get("host", getattr(self.instance, "host", ""))
        port = attrs.get("port", getattr(self.instance, "port", 587))
        services.validate_account_fields(host, port)
        request = self.context["request"]
        if not full_mail_access(request):  # настраивающий не-владелец правит только свой ящик
            if attrs.get("owner", request.user) != request.user:
                raise serializers.ValidationError({"owner": "Можно настраивать только свой ящик"})
            if self.instance is None or "owner" in attrs:
                attrs["owner"] = request.user
                self.validate_owner(request.user)
        return attrs


class AccountViewSet(AuditedMixin, viewsets.ModelViewSet):
    """Почтовые ящики компании: список, создание, правка, удаление, проверка (пароль только
    на запись; пустой пароль при правке - без изменения). Ящик по умолчанию один."""

    serializer_class = AccountSerializer
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        return [permission_required("mail.manage_account")()]

    def get_throttles(self):
        return [MailSendThrottle()] if self.action == "test" else super().get_throttles()

    def get_queryset(self):
        return visible_accounts(self.request)

    def _save(self, serializer, **extra):
        data = dict(serializer.validated_data)
        password = data.pop("password", None)
        with transaction.atomic():
            first = not MailAccount.objects.exists()
            instance = serializer.instance
            if instance is None:
                instance = MailAccount(**data, **extra)
            else:
                moved = any(
                    key in data and data[key] != getattr(instance, key)
                    for key in ("host", "port", "security")
                )
                if moved and instance.password_enc and not password:
                    raise ValidationError(
                        {"password": "Сервер почты изменён: введите пароль ящика заново"}
                    )
                for key, value in data.items():
                    setattr(instance, key, value)
            if password:
                instance.password_enc = crypto.encrypt(password)
            if instance.owner_id is not None:
                instance.is_default = False  # ящик сотрудника не бывает общим по умолчанию
            elif first:
                instance.is_default = True
            if instance.is_default:
                MailAccount.objects.filter(is_default=True).exclude(pk=instance.pk).update(
                    is_default=False
                )
            try:
                instance.save()
            except IntegrityError:  # гонка двух запросов: ящик сотрудника уже создан
                raise ValidationError(
                    {"owner": "У этого сотрудника уже есть почтовый ящик"}
                ) from None
        serializer.instance = instance
        return instance

    def perform_create(self, serializer):
        self._save(serializer, company_id=self.request.membership.company_id)
        self.audit_created(serializer.instance)

    def perform_update(self, serializer):
        before = audit_services.snapshot(serializer.instance)
        self._save(serializer)
        self.audit_updated(before, serializer.instance)

    def perform_destroy(self, instance):
        from copy import copy

        snapshot = copy(instance)
        was_default = instance.is_default
        with transaction.atomic():
            instance.delete()
            if was_default:
                shared = MailAccount.objects.filter(owner__isnull=True)
                nxt = shared.filter(is_active=True).first() or shared.first()
                if nxt is not None:
                    nxt.is_default = True
                    nxt.save(update_fields=["is_default"])
        self.audit_deleted(snapshot)

    @action(detail=True, methods=["post"], url_path="test")
    def test(self, request, pk=None):
        """Проверочное письмо на адрес самого пользователя через этот ящик."""
        account = self.get_object()
        target = request.user.email
        if not target:
            raise ValidationError(
                {"detail": "У вашей учётной записи нет email для проверочного письма"}
            )
        message = MailMessage.objects.create(
            to=[target],
            subject="Проверка почты LogistiX",
            body="Это проверочное письмо: исходящая почта компании настроена.",
            created_by=request.user,
            account=account,
        )
        message = services.send_message(message, account=account)
        return Response({"state": message.state, "error": message.error, "to": target})


class StatusView(APIView):
    """Можно ли писать письма и от каких ящиков: включённые ящики с подписями (для интерфейса)."""

    def get_permissions(self):
        return [permission_any("mail.view", "mail.send")()]

    def get(self, request):
        accounts = [a for a in visible_accounts(request) if a.is_active]
        default = services.default_account(request.user, accounts)
        return Response(
            {
                "configured": bool(accounts),
                "from_email": default.from_email if default else "",
                "accounts": [
                    {
                        "id": a.pk,
                        "name": a.name,
                        "from_email": a.from_email,
                        "from_name": a.from_name,
                        "is_default": default is not None and a.pk == default.pk,
                        "signature": a.signature,
                        "owner": a.owner_id,
                    }
                    for a in accounts
                ],
            }
        )


class RecipientsView(APIView):
    """Адреса контрагента для письма: сначала основной контакт, потом остальные, без повторов.
    Контрагент - клиент/перевозчик из запроса либо клиент заказа, перевозчик рейса или
    контрагент выданного документа."""

    def get_permissions(self):
        return [permission_required("mail.send")()]

    def get(self, request):
        params = request.query_params
        found = _linked(
            {k: _as_int(params.get(k), k) for k in ("order", "trip", "client", "carrier")},
            request.membership,
        )
        document = None
        if raw := params.get("document"):
            document = _documents(request).filter(pk=_as_int(raw, "document")).first()
            if document is None:
                raise ValidationError({"document": "Документ не найден"})
            found["client"] = found["client"] or document.client
            found["order"] = found["order"] or document.order
            found["trip"] = found["trip"] or document.trip
        found.pop("invoice", None)
        party = mail_context.resolve_party(**found)
        kind = "client" if isinstance(party, Client) else "carrier"
        return Response(
            {
                "to": mail_context.party_emails(party),
                "party": {"kind": kind, "id": party.pk, "name": party.name} if party else None,
            }
        )


class DocumentSendsView(APIView):
    """Когда выданные документы уходили письмом: {id документа: последняя отправка}.
    Берётся из вложений отправленных писем, отдельного поля у документа нет."""

    def get_permissions(self):
        return [permission_required("mail.view")()]

    def get(self, request):
        raw = request.query_params.get("documents", "")
        ids = [int(x) for x in raw.split(",") if x.strip().isdigit()][:200]
        qs = MailAttachment.objects.filter(document_id__in=ids, message__state=MailMessage.SENT)
        qs = qs.filter(message__in=_visible_messages(request))
        rows = qs.values("document_id").annotate(last=Max("message__sent_at"))
        return Response({str(r["document_id"]): r["last"] for r in rows})


def _scope_messages(qs, request):
    """Письма, видимые пользователю: владельцу все, остальным - только письма их ящика."""
    if full_mail_access(request):
        return qs
    qs = qs.filter(account__owner=request.user)
    if _own_only(request):
        qs = qs.filter(created_by=request.user)
    return qs


def _documents(request):
    """Документы, которые сотрудник вправе открыть (и приложить к письму)."""
    membership = request.membership
    return readable(restrict(IssuedDocument.objects.all(), membership), membership.role.permissions)


def _visible_messages(request):
    return _scope_messages(MailMessage.objects.all(), request)


def _as_int(value, field: str):
    if value in (None, ""):
        return None
    if not str(value).isdigit():
        raise ValidationError({field: "Ожидается числовой id"})
    return int(value)


# --- шаблоны ---


class TemplateSerializer(serializers.ModelSerializer):
    class Meta:
        model = MailTemplate
        fields = ["id", "name", "subject", "body", "created_at"]
        read_only_fields = ["id", "created_at"]
        validators: list = []

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Название не может быть пустым")
        dup = MailTemplate.objects.filter(name__iexact=value)
        if self.instance is not None:
            dup = dup.exclude(pk=self.instance.pk)
        if dup.exists():
            raise serializers.ValidationError("Шаблон с таким названием уже есть")
        return value


def _context(request, order=None, trip=None, client=None, carrier=None, invoice=None) -> dict:
    company = Company.objects.get(pk=request.membership.company_id)
    client = client or (order.client if order is not None else None)
    if carrier is None and trip is not None and trip.carrier_id:
        carrier = trip.carrier
    if not _can(request, "finance.view"):
        invoice = None  # суммы счетов - только тем, кто видит финансы
    elif invoice is None and order is not None:
        invoice = (
            Invoice.objects.filter(order=order, direction="out")
            .exclude(status="cancelled")
            .select_related("currency")
            .order_by("-id")
            .first()
        )
    route, loading_date = mail_context.route_and_loading(order=order, trip=trip)
    return {
        "company_name": company.name,
        "client_name": client.name if client else "",
        "order_number": order.number if order else "",
        "trip_number": trip.number if trip else "",
        "carrier_name": carrier.name if carrier else "",
        "sender_name": request.user.full_name or request.user.email or "",
        **mail_context.invoice_values(invoice),
        "route": route,
        "loading_date": loading_date,
        "driver_name": trip.driver_name if trip else "",
        "vehicle_plate": trip.vehicle_plate if trip else "",
    }


def _linked(data, membership):
    """order/trip/client/carrier/invoice из тела запроса (только своей компании); None, если
    не указаны. Значения могут быть уже найденными записями."""
    found = {}
    for key, model in (
        ("order", Order),
        ("trip", Trip),
        ("client", Client),
        ("carrier", Carrier),
        ("invoice", Invoice),
    ):
        value = data.get(key)
        if value in (None, ""):
            found[key] = None
            continue
        if isinstance(value, model):
            found[key] = value
            continue
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValidationError({key: "Ожидается id"})
        obj = restrict(model.objects.filter(pk=value), membership).first()
        if obj is None:
            raise ValidationError({key: "Запись не найдена"})
        found[key] = obj
    return found


class TemplateViewSet(AuditedMixin, viewsets.ModelViewSet):
    serializer_class = TemplateSerializer
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        if self.action == "render":  # подстановка в окне письма нужна тем, кто пишет письма
            return [permission_required("mail.send")()]
        safe = self.request.method in ("GET", "HEAD", "OPTIONS")
        return [permission_required("mail.view" if safe else "mail.manage_account")()]

    def get_queryset(self):
        return MailTemplate.objects.all()

    @action(detail=True, methods=["post"], url_path="render")
    def render(self, request, pk=None):
        template = self.get_object()
        linked = _linked(
            request.data if hasattr(request.data, "get") else {}, request.membership
        )
        context = _context(request, **linked)
        return Response(
            {
                "subject": services.render_template(template.subject, context),
                "body": services.render_template(template.body, context),
            }
        )


# --- письма ---


class MessageSerializer(serializers.ModelSerializer):
    created_by_name = serializers.SerializerMethodField()
    attachments = serializers.SerializerMethodField()
    order_number = serializers.CharField(source="order.number", read_only=True, default=None)
    trip_number = serializers.CharField(source="trip.number", read_only=True, default=None)
    client_name = serializers.CharField(source="client.name", read_only=True, default=None)
    carrier_name = serializers.CharField(source="carrier.name", read_only=True, default=None)
    from_email = serializers.CharField(source="account.from_email", read_only=True, default=None)

    class Meta:
        model = MailMessage
        fields = [
            "id", "to", "cc", "bcc", "subject", "body", "body_html", "state", "error", "sent_at",
            "attempts", "order", "order_number", "trip", "trip_number", "client", "client_name",
            "carrier", "carrier_name", "account", "from_email", "created_by_name", "attachments",
            "created_at",
        ]  # fmt: skip
        read_only_fields = fields

    def get_created_by_name(self, obj):
        user = obj.created_by
        return (user.full_name or user.email or "") if user else ""

    def get_attachments(self, obj):
        return [attachment_payload(a) for a in obj.attachments.all()]


def attachment_payload(a: MailAttachment) -> dict:
    return {
        "id": a.pk,
        "document": a.document_id,
        "filename": a.filename,
        "kind": "document" if a.document_id else "file",
        "size": a.size,
    }


class UploadViewSet(viewsets.GenericViewSet):
    """Файлы с диска для письма: загружаются заранее (POST), показываются списком, убираются
    крестиком (DELETE, только свои ещё не привязанные), скачиваются из открытого письма."""

    pagination_class = None
    parser_classes = [MultiPartParser]
    throttle_scope = None

    def get_permissions(self):
        if self.action == "file":
            return [permission_required("mail.view")()]
        return [permission_required("mail.send")()]

    def get_queryset(self):
        return MailAttachment.objects.all()

    def create(self, request):
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": "Выберите файл"})
        name = services.validate_upload(upload)
        pending = MailAttachment.objects.filter(
            message__isnull=True, uploaded_by=request.user, document__isnull=True
        )
        # окно письма закрыли вместе с вкладкой: такие файлы через сутки убираются сами
        for old in pending.filter(created_at__lt=timezone.now() - timedelta(days=1)):
            storage, stored = old.file.storage, old.file.name
            old.delete()
            if stored:
                storage.delete(stored)
        if pending.count() >= services.MAX_ATTACHMENTS:
            raise ValidationError({"file": f"Не больше {services.MAX_ATTACHMENTS} вложений"})
        att = MailAttachment(
            company_id=request.membership.company_id,
            filename=name,
            file=upload,
            size=upload.size,
            uploaded_by=request.user,
        )
        att.save()
        return Response(attachment_payload(att), status=status.HTTP_201_CREATED)

    def destroy(self, request, pk=None):
        att = (
            self.get_queryset()
            .filter(pk=pk, message__isnull=True, uploaded_by=request.user)
            .first()
        )
        if att is None:
            raise ValidationError({"detail": "Вложение не найдено"})
        storage, name = att.file.storage, att.file.name
        att.delete()
        if name:
            storage.delete(name)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["get"], url_path="file")
    def file(self, request, pk=None):
        att = self.get_queryset().select_related("message").filter(pk=pk).first()
        if att is None or not att.file:
            raise NotFound("Файл не найден")
        if att.message_id is None:
            if att.uploaded_by_id != request.user.pk:
                raise NotFound("Файл не найден")
        elif not _visible_messages(request).filter(pk=att.message_id).exists():
            raise NotFound("Файл не найден")
        return FileResponse(open_or_404(att.file), as_attachment=True, filename=att.filename)


class MessageViewSet(AuditedMixin, viewsets.ReadOnlyModelViewSet):
    """Письма компании: список, карточка, создание (отправка или черновик), повтор.
    Роль с правом «Видеть только свои» получает только письма, созданные ею самой."""

    serializer_class = MessageSerializer
    pagination_class = StandardPagination

    def get_permissions(self):
        if self.action in ("create", "send"):
            return [permission_required("mail.send")()]
        return [permission_required("mail.view")()]

    def get_throttles(self):
        return (
            [MailSendThrottle()] if self.action in ("create", "send") else super().get_throttles()
        )

    def get_queryset(self):
        qs = MailMessage.objects.select_related(
            "order", "trip", "client", "carrier", "created_by", "account"
        ).prefetch_related("attachments")
        qs = _scope_messages(qs, self.request)
        if self.action != "list":
            return qs
        params = self.request.query_params
        for field in ("order", "trip", "client", "carrier"):
            value = params.get(field)
            if value:
                if not value.isdigit():
                    raise ValidationError({field: "Ожидается числовой id"})
                qs = qs.filter(**{f"{field}_id": int(value)})
        if author := params.get("author"):
            if not author.isdigit():
                raise ValidationError({"author": "Ожидается числовой id"})
            qs = qs.filter(created_by_id=int(author))
        if state := params.get("state"):
            if state == "received":
                # входящая почта пока не поддерживается: фильтр «Получено» допустим, список пуст
                return qs.none()
            if state not in dict(MailMessage.STATES):
                raise ValidationError({"state": "Допустимо: draft, sent, failed, received"})
            qs = qs.filter(state=state)
        if q := (params.get("q") or "").strip():
            qs = qs.filter(
                Q(subject__icontains=q)
                | Q(body__icontains=q)
                | Q(to__icontains=q)
                | Q(order__number__icontains=q)
                | Q(trip__number__icontains=q)
                | Q(client__name__icontains=q)
                | Q(carrier__name__icontains=q)
            )
        return qs

    @action(detail=False, methods=["get"], url_path="authors")
    def authors(self, request):
        """Авторы писем для фильтра списка (при «Видеть только свои» - только сам пользователь)."""
        qs = self.get_queryset()
        ids = set(qs.values_list("created_by_id", flat=True)) - {None}
        users = {u.pk: u for u in get_user_model().objects.filter(pk__in=ids)}
        return Response(
            [
                {"id": pk, "name": users[pk].full_name or users[pk].email or ""}
                for pk in sorted(users)
            ]
        )

    def create(self, request, *args, **kwargs):
        data = request.data if hasattr(request.data, "get") else {}
        to = services.clean_addresses(data.get("to", []), "to", required=True)
        cc = services.clean_addresses(data.get("cc", []), "cc", required=False)
        bcc = services.clean_addresses(data.get("bcc", []), "bcc", required=False)
        subject = str(data.get("subject") or "").strip()
        body = str(data.get("body") or "")
        body_html = data.get("body_html") or ""
        if not isinstance(body_html, str):
            raise ValidationError({"body_html": "Ожидается строка"})
        if not subject or len(subject) > 200 or "\n" in subject or "\r" in subject:
            raise ValidationError({"subject": "Тема обязательна, до 200 знаков, в одну строку"})
        if len(body_html) > 200_000:
            raise ValidationError({"body_html": "Текст письма не длиннее 200 000 знаков"})
        if body_html:
            body_html = sanitize_mail_html(body_html)
            if not body.strip():
                body = html_to_text(body_html)
        if len(body) > 20000:
            raise ValidationError({"body": "Текст письма не длиннее 20 000 знаков"})
        linked = _linked(data, request.membership)
        linked.pop("invoice")
        account = None
        if (account_id := data.get("account")) not in (None, ""):
            if isinstance(account_id, bool) or not isinstance(account_id, int):
                raise ValidationError({"account": "Ожидается id"})
            account = visible_accounts(request).filter(pk=account_id, is_active=True).first()
            if account is None:
                raise ValidationError({"account": "Ящик не найден или выключен"})
        else:
            account = services.default_account(request.user, visible_accounts(request))
        doc_ids = _id_list(data.get("attachments", []), "attachments")
        file_ids = _id_list(data.get("files", []), "files")
        if len(doc_ids) + len(file_ids) > services.MAX_ATTACHMENTS:
            raise ValidationError({"attachments": f"Не больше {services.MAX_ATTACHMENTS} вложений"})
        docs = list(
            _documents(request).filter(pk__in=doc_ids).select_related("template_version")
        )
        if doc_ids and not _can(request, "documents.view"):
            raise ValidationError({"attachments": "Нет права просмотра документов"})
        if len(docs) != len(set(doc_ids)):
            raise ValidationError({"attachments": "Документ не найден"})
        uploads = list(
            MailAttachment.objects.filter(
                pk__in=file_ids, message__isnull=True, uploaded_by=request.user
            )
        )
        if len(uploads) != len(set(file_ids)):
            raise ValidationError({"files": "Файл не найден"})
        with transaction.atomic():
            message = MailMessage.objects.create(
                to=to, cc=cc, bcc=bcc, subject=subject, body=body, body_html=body_html,
                account=account, created_by=request.user, **linked,
            )  # fmt: skip
            services.attach_documents(message, docs)
            services.attach_uploads(message, uploads)
            self.audit_created(message)
        if data.get("send", True):
            if account is None:  # у сотрудника без доступного ящика писать не с чего
                raise services.MailNotConfigured()
            services.send_message(message, account=account)
        return Response(MessageSerializer(message).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="send")
    def send(self, request, pk=None):
        # второе одновременное нажатие ждёт первое и видит, что письмо уже ушло
        message = MailMessage.objects.select_for_update().get(pk=self.get_object().pk)
        if message.state == MailMessage.SENT:
            raise ValidationError({"detail": "Письмо уже отправлено"})
        visible = visible_accounts(request)
        if message.account_id and not visible.filter(pk=message.account_id).exists():
            raise ValidationError({"account": "Ящик недоступен"})
        fallback = None if message.account_id else services.default_account(request.user, visible)
        if message.account_id is None and fallback is None:
            raise services.MailNotConfigured()
        services.send_message(message, account=fallback or message.account)
        return Response(MessageSerializer(message).data)


def _id_list(value, field: str) -> list[int]:
    if not isinstance(value, list) or not all(
        isinstance(i, int) and not isinstance(i, bool) for i in value
    ):
        raise ValidationError({field: "Ожидается список id"})
    return value
