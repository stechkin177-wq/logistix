import re
from datetime import date

from django.db import IntegrityError, transaction
from django.http import FileResponse
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response

from apps.billing.features import FeatureRequired
from apps.core.audit.mixins import AuditedMixin
from apps.core.files import open_or_404
from apps.core.pagination import StandardPagination
from apps.documents.models import DocumentTemplate

from .fields import ActiveHandbookField
from .models import Carrier, Client, Contract
from .owner_permissions import OwnerSectionPermission

CURRENCY_RE = re.compile(r"[A-Z]{3}")
MAX_FILE_BYTES = 4 * 1024 * 1024  # запрос больше 4,5 МБ не пропускает площадка
FILE_SUFFIXES = {
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".jpg", ".jpeg", ".png", ".txt", ".zip", ".rtf",
}  # fmt: skip
KIND_BY_TYPE_CODE = {"contract": "main", "supplement": "supplement"}


class ContractInUse(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "Договор выбран в заказах или рейсах и не может быть удалён"
    default_code = "contract_in_use"


class _ClientField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return Client.objects.all()


class _CarrierField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return Carrier.objects.all()


class _TemplateField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):  # шаблоны компании, не скрытые
        return DocumentTemplate.objects.filter(hidden_at__isnull=True)


class ContractSerializer(serializers.ModelSerializer):
    client = _ClientField(required=False, allow_null=True)
    carrier = _CarrierField(required=False, allow_null=True)
    doc_type = ActiveHandbookField("party_document_kind", required=False, allow_null=True)
    status = ActiveHandbookField("document_status", required=False, allow_null=True)
    template = _TemplateField(required=False, allow_null=True)
    kind = serializers.ChoiceField(choices=Contract.KINDS, required=False)
    party_name = serializers.SerializerMethodField()
    doc_type_name = serializers.SerializerMethodField()
    status_name = serializers.SerializerMethodField()
    template_name = serializers.SerializerMethodField()
    has_file = serializers.SerializerMethodField()
    is_expired = serializers.SerializerMethodField()
    in_use = serializers.SerializerMethodField()
    trips = serializers.SerializerMethodField()
    trips_count = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()
    editable = serializers.SerializerMethodField()

    class Meta:
        model = Contract
        fields = [
            "id", "client", "carrier", "party_name", "kind", "doc_type", "doc_type_name", "status",
            "status_name", "template", "template_name", "number", "date", "valid_until", "title",
            "comment", "currency", "is_default", "file_name", "has_file", "source", "document",
            "is_expired", "in_use", "trips", "trips_count", "created_by_name", "created_at", "editable",
        ]  # fmt: skip
        read_only_fields = ["id", "source", "document", "created_at", "file_name"]
        validators: list = []  # уникальность номера проверяет validate() с понятным текстом

    def get_doc_type_name(self, obj):
        return obj.doc_type.name if obj.doc_type_id else None

    def get_status_name(self, obj):
        return obj.status.name if obj.status_id else None

    def get_template_name(self, obj):
        return obj.template.name if obj.template_id else None

    def get_has_file(self, obj):
        return bool(obj.file)

    def get_trips(self, obj):
        """Рейсы, где выбран этот документ (договор перевозчика): номер и id, до 20."""
        if not obj.carrier_id:
            return []
        return [{"id": t.pk, "number": t.number} for t in obj.trips.order_by("-id")[:20]]

    def get_trips_count(self, obj):
        return obj.trips.count() if obj.carrier_id else 0

    def get_created_by_name(self, obj):
        user = obj.created_by
        return (user.full_name or user.email) if user else None

    def validate_currency(self, value):
        value = value.strip().upper()
        if value and not CURRENCY_RE.fullmatch(value):
            raise serializers.ValidationError("Код валюты из трёх латинских букв, например KZT")
        return value

    def get_party_name(self, obj):
        return (obj.client or obj.carrier).name

    def get_editable(self, obj):
        """Содержимое можно править в редакторе, если документ выдан из HTML-шаблона."""
        doc = obj.document if obj.document_id else None
        return bool(doc and doc.deleted_at is None and doc.template_version.is_html)

    def to_representation(self, instance):
        """Печатная форма в корзине: у договора её как бы нет, можно выдать новую."""
        data = super().to_representation(instance)
        if instance.document_id and instance.document.deleted_at is not None:
            data["document"] = None
        return data

    def get_is_expired(self, obj):
        return obj.valid_until is not None and obj.valid_until < date.today()

    def get_in_use(self, obj):
        return obj.orders.exists() or obj.trips.exists()

    def validate_number(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Номер договора не может быть пустым")
        return value

    def validate(self, attrs):
        parties = [f for f in ("client", "carrier") if attrs.get(f) is not None]
        if self.instance is None:
            if len(parties) != 1:
                raise serializers.ValidationError(
                    "Укажите ровно одну сторону: клиента или перевозчика"
                )
        elif any(
            f in attrs and attrs[f] != getattr(self.instance, f) for f in ("client", "carrier")
        ):
            raise serializers.ValidationError({"detail": "Сторону договора изменить нельзя"})
        start = attrs.get("date", getattr(self.instance, "date", None))
        end = attrs.get("valid_until", getattr(self.instance, "valid_until", None))
        if start and end and end < start:
            raise serializers.ValidationError({"valid_until": "Срок действия раньше даты договора"})
        party = attrs[parties[0]] if parties else (self.instance.client or self.instance.carrier)
        field = "client" if isinstance(party, Client) else "carrier"
        number = attrs.get("number", getattr(self.instance, "number", None))
        dup = Contract.objects.filter(**{field: party, "number": number})
        if self.instance is not None:
            dup = dup.exclude(pk=self.instance.pk)
        if dup.exists():
            raise serializers.ValidationError(
                {"number": "Договор с таким номером у стороны уже есть"}
            )
        return attrs

    @staticmethod
    def _sync_kind(data: dict) -> None:
        """Вид из справочника определяет прежний kind (договор / доп. соглашение / прочее)."""
        doc_type = data.get("doc_type")
        if doc_type is not None and "kind" not in data:
            data["kind"] = KIND_BY_TYPE_CODE.get(doc_type.code, "other")

    @staticmethod
    def _clear_other_defaults(contract: Contract) -> None:
        field = "client" if contract.client_id else "carrier"
        Contract.objects.filter(**{field: getattr(contract, field)}, is_default=True).exclude(
            pk=contract.pk
        ).update(is_default=False)

    @transaction.atomic
    def create(self, validated_data):
        validated_data["created_by"] = self.context["request"].user
        self._sync_kind(validated_data)
        if validated_data.get("status") is None:  # новый документ - черновик
            from apps.core.handbooks.models import HandbookValue

            validated_data["status"] = HandbookValue.objects.filter(
                handbook__code="document_status", code="draft", is_active=True
            ).first()
        make_default = validated_data.get("is_default", False)
        if make_default:
            validated_data["is_default"] = False
        contract = super().create(validated_data)
        if make_default:
            self._clear_other_defaults(contract)
            Contract.objects.filter(pk=contract.pk).update(is_default=True)
            contract.is_default = True
        return contract

    @transaction.atomic
    def update(self, instance, validated_data):
        self._sync_kind(validated_data)
        make_default = validated_data.get("is_default", False) and not instance.is_default
        if make_default:
            self._clear_other_defaults(instance)
        return super().update(instance, validated_data)


class ContractViewSet(AuditedMixin, viewsets.ModelViewSet):
    """Договоры сторон: /api/contracts/?client=|carrier=<id>; active=1 - только действующие.

    Изменение документов - только с функцией тарифа counterparty_documents (см. get_permissions)."""

    serializer_class = ContractSerializer
    permission_classes = [OwnerSectionPermission]
    owner_fields = ("client", "carrier")
    pagination_class = StandardPagination
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        """Чтение (список и карточка) открыто всегда: договор выбирается в заказах, рейсах и счетах.
        Ведение документов контрагента (создание, правка, удаление, файлы, выдача по шаблону) -
        функция тарифа counterparty_documents (модуль documents)."""
        perms = [permission() for permission in self.permission_classes]
        if getattr(self, "action", None) in ("list", "retrieve"):
            return perms
        return [FeatureRequired("counterparty_documents")(), *perms]

    def get_queryset(self):
        qs = Contract.objects.select_related(
            "client", "carrier", "doc_type", "status", "template", "created_by",
            "document__template_version",
        )
        if self.action != "list":
            return qs.filter(order__isnull=True)
        qs = qs.filter(order__isnull=True)  # документы заказа - во вкладке «Документы» заказа
        params = self.request.query_params
        for field in self.owner_fields:
            value = params.get(field)
            if value:
                if not value.isdigit():
                    raise ValidationError({field: "Ожидается числовой id"})
                qs = qs.filter(**{f"{field}_id": int(value)})
                break
        else:
            raise ValidationError({"detail": "Укажите client или carrier"})
        if params.get("active") == "1":
            today = date.today()
            qs = qs.filter(valid_until__isnull=True) | qs.filter(valid_until__gte=today)
        return qs

    def perform_destroy(self, instance):
        if instance.orders.exists() or instance.trips.exists():
            raise ContractInUse()
        super().perform_destroy(instance)

    @action(
        detail=True, methods=["post", "delete"], url_path="file", parser_classes=[MultiPartParser]
    )
    def file(self, request, pk=None):
        """POST - прикрепить файл (заменяет прежний), DELETE - убрать."""
        contract = self.get_object()
        old = contract.file.name if contract.file else ""
        if request.method == "DELETE":
            contract.file = ""
            contract.file_name = ""
        else:
            upload = request.FILES.get("file")
            if upload is None:
                raise ValidationError({"file": "Выберите файл"})
            suffix = ("." + upload.name.rsplit(".", 1)[-1]).lower() if "." in upload.name else ""
            if suffix not in FILE_SUFFIXES:
                raise ValidationError({"file": "Допустимы PDF, Word, Excel, изображения, ZIP, TXT"})
            if upload.size > MAX_FILE_BYTES:
                raise ValidationError({"file": "Файл больше 4 МБ"})
            contract.file = upload
            contract.file_name = upload.name[:255]
        contract.save(update_fields=["file", "file_name", "updated_at"])
        if old and old != (contract.file.name if contract.file else ""):
            contract.file.storage.delete(old)
        return Response(ContractSerializer(contract, context={"request": request}).data)

    @file.mapping.get
    def download(self, request, pk=None):
        contract = self.get_object()
        if not contract.file:
            raise ValidationError({"file": "Файл не прикреплён"})
        return FileResponse(
            open_or_404(contract.file), as_attachment=True, filename=contract.file_name or "document"
        )

    @action(detail=True, methods=["post"], url_path="issue")
    def issue(self, request, pk=None):
        """Сформировать файл договора клиента по выбранному шаблону (журнал документов)."""
        contract = self.get_object()
        if contract.client_id is None or contract.template_id is None:
            raise ValidationError(
                {"detail": "Формирование по шаблону: только документы клиента с выбранным шаблоном"}
            )
        if "documents.create" not in request.membership.role.permissions:
            raise PermissionDenied("Нет права выдавать документы")
        from apps.documents.services import issue_document

        try:
            with transaction.atomic():
                doc = issue_document(
                    "contract",
                    user=request.user,
                    client=contract.client,
                    template_id=contract.template_id,
                    number=contract.number,
                    issue_date=contract.date,
                    currency=contract.currency or "",
                )
        except IntegrityError:
            raise ValidationError(
                {"number": "Договор с таким номером уже есть в журнале документов"}
            ) from None
        Contract.objects.filter(pk=contract.pk).update(document=doc)
        contract.refresh_from_db()
        return Response(ContractSerializer(contract, context={"request": request}).data)
