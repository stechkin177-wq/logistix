"""Реквизиты юрлица компании: GET/PATCH /api/company/legal-entity/ (company.view / company.update).

Правится юрлицо по умолчанию (is_default). Банк и IBAN - только чтение: это зеркало счёта по
умолчанию (forwarding.BankAccount), их меняют через банковские счета юрлица. Значения идут в
шапку, реквизиты и подписи документов (company.* в apps/documents/context.py).
"""

import re
from copy import copy

from django.apps import apps as django_apps
from django.db import transaction
from django.db.models import ProtectedError
from django.http import HttpResponse
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import SAFE_METHODS
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import legal_images
from apps.core.api_permissions import permission_required
from apps.core.audit import services as audit
from apps.core.audit.mixins import AuditedMixin
from apps.core.models import LegalEntity, LegalEntityImage

EDITABLE = (
    "name", "full_name", "bin", "vat_certificate", "payment_code",
    "country", "city", "address", "postal_code", "phone", "fax", "email", "website",
    "mail_country", "mail_city", "mail_address", "mail_postal_code", "mail_phone", "mail_email",
    "signer_name", "signer_position", "signer_genitive",
    "inn", "kpp", "okpo", "ogrn",
)  # fmt: skip
EMAIL_FIELDS = ("email", "mail_email")
# что нужно для полного счёта/платёжки: ключ -> где берётся (счёт по умолчанию юрлица)
ACCOUNT_REQUIRED = ("bank", "bic", "iban", "kbe")
BIN_RE = re.compile(r"\d{12}")
PAYMENT_CODE_RE = re.compile(r"\d{3}")
EMAIL_RE = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")


class LegalEntitySerializer(serializers.ModelSerializer):
    class Meta:
        model = LegalEntity
        fields = [
            "id",
            *EDITABLE,
            "bank",
            "iban",
            "bic",
            "kbe",
            "currency",
            "is_default",
            "missing",
            "images",
        ]
        read_only_fields = ["id", "bank", "iban"]

    bic = serializers.SerializerMethodField()
    kbe = serializers.SerializerMethodField()
    currency = serializers.SerializerMethodField()
    missing = serializers.SerializerMethodField()
    images = serializers.SerializerMethodField()

    def get_images(self, obj):
        """Какие изображения загружены: stamp, signature, logo."""
        if obj.pk is None:
            return []
        return legal_images.kinds_present(obj)

    def _account(self, obj):
        if obj.pk is None:
            return None
        cache = self.context.setdefault("_accounts", {})
        if obj.pk not in cache:
            cache[obj.pk] = obj.accounts.filter(is_default=True).first()
        return cache[obj.pk]

    def get_bic(self, obj):
        a = self._account(obj)
        return a.bic if a else ""

    def get_kbe(self, obj):
        a = self._account(obj)
        return a.kbe if a else ""

    def get_currency(self, obj):
        a = self._account(obj)
        return a.currency if a else "KZT"

    def get_missing(self, obj):
        """Чего не хватает для полного счёта и платёжки: bank, bic, iban, kbe, payment_code."""
        a = self._account(obj)
        out = [f for f in ACCOUNT_REQUIRED if not (a and getattr(a, f))]
        if not obj.payment_code:
            out.append("payment_code")
        return out

    def validate_is_default(self, value):
        return value

    def _check_email(self, value):
        if value and not EMAIL_RE.fullmatch(value):
            raise serializers.ValidationError("Некорректный email")
        return value

    def validate_mail_email(self, value):
        return self._check_email(value)

    def to_internal_value(self, data):
        # строки обрезаются до проверок: «  » в названии - пусто, БИН с пробелами - ошибка формата
        if hasattr(data, "items"):
            data = {k: v.strip() if isinstance(v, str) else v for k, v in data.items()}
        return super().to_internal_value(data)

    def validate_name(self, value):
        if not value:
            raise serializers.ValidationError("Название не может быть пустым")
        return value

    def validate_bin(self, value):
        if value and not BIN_RE.fullmatch(value):
            raise serializers.ValidationError("БИН - 12 цифр")
        return value

    def validate_payment_code(self, value):
        if value and not PAYMENT_CODE_RE.fullmatch(value):
            raise serializers.ValidationError("КНП - 3 цифры, например 859")
        return value


def default_entity(*, lock: bool = False) -> LegalEntity | None:
    """Юрлицо по умолчанию; если флаг не стоит ни у одного - первое по порядку создания."""
    qs = LegalEntity.objects.order_by("-is_default", "id")
    if lock:
        qs = qs.select_for_update()
    return qs.first()


class LegalEntityView(APIView):
    def get_permissions(self):
        code = "company.update" if self.request.method == "PATCH" else "company.view"
        return [permission_required(code)()]

    def get(self, request):
        entity = default_entity()
        if entity is None:  # компания без юрлица: пустая форма, запись создаст его
            entity = LegalEntity(name="", is_default=True)
        return Response(LegalEntitySerializer(entity).data)

    def patch(self, request):
        with transaction.atomic():
            entity = default_entity(lock=True)
            created = entity is None
            serializer = LegalEntitySerializer(entity, data=request.data, partial=not created)
            serializer.is_valid(raise_exception=True)
            before = {} if created else {f: getattr(entity, f) for f in EDITABLE}
            if created:
                entity = serializer.save(is_default=True)
            else:
                entity = serializer.save()
            after = {f: getattr(entity, f) for f in EDITABLE}
            changes = audit.diff(before, after, audit.masked_fields(entity))
            if changes:
                action = "create" if created else "update"
                audit.log(action, entity, request.user, changes, ip=audit.client_ip(request))
        return Response(LegalEntitySerializer(entity).data)


class LegalEntityViewSet(AuditedMixin, viewsets.ModelViewSet):
    """Юрлица компании: /api/company/legal-entities/ (company.view / company.update).

    «Основное» - одно: выставление флага снимает его с остальных. Удалить нельзя основное юрлицо
    и юрлицо, на которое ссылаются заказы. Банковские счета - через /api/bank-accounts/.
    """

    serializer_class = LegalEntitySerializer
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        code = "company.view" if self.request.method in SAFE_METHODS else "company.update"
        return [permission_required(code)()]

    def get_queryset(self):
        return LegalEntity.objects.order_by("-is_default", "id")

    @transaction.atomic
    def perform_create(self, serializer):
        make_default = (
            serializer.validated_data.get("is_default") or not LegalEntity.objects.exists()
        )
        if make_default:
            LegalEntity.objects.filter(is_default=True).update(is_default=False)
        serializer.save(is_default=bool(make_default))
        self.audit_created(serializer.instance)

    @transaction.atomic
    def perform_update(self, serializer):
        before = audit.snapshot(serializer.instance)
        if serializer.validated_data.get("is_default"):
            LegalEntity.objects.exclude(pk=serializer.instance.pk).filter(is_default=True).update(
                is_default=False
            )
        elif (
            serializer.validated_data.get("is_default") is False and serializer.instance.is_default
        ):
            raise ValidationError({"is_default": "Выберите другое основное юрлицо"})
        serializer.save()
        self.audit_updated(before, serializer.instance)

    def perform_destroy(self, instance):
        if instance.is_default:
            raise ValidationError({"detail": "Основное юрлицо удалить нельзя: назначьте другое"})
        if django_apps.get_model("finance", "Invoice").objects.filter(legal_entity=instance).exists():
            raise ValidationError({"detail": "Юрлицо указано в счетах: убрать его нельзя"})
        before = copy(instance)
        try:
            with transaction.atomic():
                instance.delete()
        except ProtectedError as exc:
            raise ValidationError({"detail": "Юрлицо используется в заказах и договорах"}) from exc
        self.audit_deleted(before)

    @action(detail=True, methods=["get", "post", "delete"], url_path=r"images/(?P<kind>[a-z]+)")
    def image(self, request, pk=None, kind=None):
        """Печать, подпись, логотип юрлица: GET - файл, POST (multipart, поле file) - загрузить
        или заменить, DELETE - убрать. Файлы только PNG, JPEG, WebP, не больше 300 КБ."""
        if kind not in legal_images.KINDS:
            raise NotFound("Неизвестное изображение")
        entity = self.get_object()
        if request.method == "GET":
            image = LegalEntityImage.objects.filter(legal_entity=entity, kind=kind).first()
            if image is None:
                raise NotFound("Изображение не загружено")
            response = HttpResponse(bytes(image.image), content_type=image.content_type)
            response["Cache-Control"] = "private, no-cache"
            response["X-Content-Type-Options"] = "nosniff"
            response["Content-Security-Policy"] = "default-src 'none'; sandbox"
            return response
        label = legal_images.KIND_LABELS[kind]
        if request.method == "DELETE":
            deleted, _ = LegalEntityImage.objects.filter(legal_entity=entity, kind=kind).delete()
            if deleted:
                audit.log(
                    "update",
                    entity,
                    request.user,
                    {f"image_{kind}": [label, None]},
                    ip=audit.client_ip(request),
                )
            return Response(LegalEntitySerializer(entity).data)
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": "Приложите файл PNG, JPEG или WebP"})
        if upload.size > LegalEntityImage.MAX_BYTES:
            limit = LegalEntityImage.MAX_BYTES // 1024
            raise ValidationError(
                {"file": f"Картинка больше {limit} КБ: сожмите её и загрузите снова"}
            )
        legal_images.save_image(entity, kind, upload.read(LegalEntityImage.MAX_BYTES + 1))
        audit.log(
            "update",
            entity,
            request.user,
            {f"image_{kind}": [None, label]},
            ip=audit.client_ip(request),
        )
        return Response(LegalEntitySerializer(entity).data)
