"""Документы заказа: /api/order-documents/?order=<id> (вкладка «Документы» карточки заказа).

Тот же документ контрагента (Contract), привязанный к заказу: создаётся по шаблону компании (документ
собирается из данных заказа и пишется в журнал документов) или из прикреплённого файла. Права - по
разделу документов: documents.view / create / update (атрибуты, пересоздание) / delete.
"""

from __future__ import annotations

from datetime import date

from django.db import IntegrityError, transaction
from django.http import FileResponse
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.audit.mixins import AuditedMixin
from apps.core.files import open_or_404
from apps.core.handbooks.models import HandbookValue
from apps.core.pagination import StandardPagination
from apps.core.visibility import restrict_orders
from apps.documents import invoice_doc, order_docs
from apps.documents.access import denied_kinds
from apps.documents.errors import DocumentError
from apps.documents.models import DocumentTemplate

from .contracts_api import FILE_SUFFIXES, KIND_BY_TYPE_CODE, MAX_FILE_BYTES, ContractSerializer
from .models import Contract
from .orders.models import Order

PERMISSIONS = {
    "list": "documents.view",
    "retrieve": "documents.view",
    "file": "documents.view",
    "currency_check": "documents.view",
    "create": "documents.create",
    "partial_update": "documents.update",
    "regenerate": "documents.update",
    "destroy": "documents.delete",
}


class OrderDocumentPermission(BasePermission):
    """Право раздела документов по действию + доступ к самому заказу (орг. ограничения заказов)."""

    def has_permission(self, request, view):
        code = PERMISSIONS.get(getattr(view, "action", None) or "", "documents.update")
        return permission_required(code)().has_permission(request, view)


def _visible_order(request, pk) -> Order:
    qs = restrict_orders(Order.objects.select_related("client"), request.membership)
    try:
        return qs.get(pk=int(pk))
    except (Order.DoesNotExist, TypeError, ValueError):
        raise ValidationError({"order": "Заказ не найден"}) from None


class OrderDocumentSerializer(ContractSerializer):
    document_kind = serializers.SerializerMethodField()
    regenerable = serializers.SerializerMethodField()
    order = serializers.PrimaryKeyRelatedField(read_only=True)
    trip = serializers.SerializerMethodField()

    class Meta(ContractSerializer.Meta):
        fields = [
            *ContractSerializer.Meta.fields,
            "order",
            "document_kind",
            "regenerable",
            "trip",
        ]
        read_only_fields = [*ContractSerializer.Meta.read_only_fields, "order"]

    def _doc(self, obj):
        return obj.document if obj.document_id else None

    def get_document_kind(self, obj):
        doc = self._doc(obj)
        return doc.kind if doc else None

    def get_regenerable(self, obj):
        doc = self._doc(obj)
        return bool(doc and doc.template_version.is_html and doc.kind in order_docs.ORDER_KINDS)

    def get_trip(self, obj):
        doc = self._doc(obj)
        return doc.trip_id if doc else None

    def get_party_name(self, obj):
        return (obj.client or obj.carrier).name


def _truthy(value) -> bool:
    return str(value).lower() in ("1", "true", "yes", "on")


class OrderDocumentViewSet(AuditedMixin, viewsets.ModelViewSet):
    serializer_class = OrderDocumentSerializer
    pagination_class = StandardPagination
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        return [ModuleRequired("documents")(), OrderDocumentPermission()]

    def get_queryset(self):
        qs = Contract.objects.filter(order__isnull=False).select_related(
            "client", "doc_type", "status", "template", "created_by", "document",
            "document__template_version",
        )  # fmt: skip
        qs = qs.exclude(document__kind__in=denied_kinds(self.request.membership.role.permissions))
        if self.action == "list":
            order = _visible_order(self.request, self.request.query_params.get("order"))
            return qs.filter(order=order)
        visible = restrict_orders(Order.objects.all(), self.request.membership)
        return qs.filter(order__in=visible)

    # --- создание -----------------------------------------------------------------------------

    def _clean(self, data, instance=None) -> dict:
        """Общие атрибуты документа из запроса (создание и правка)."""
        out: dict = {}
        for name in ("number", "title", "comment"):
            if name in data:
                out[name] = (
                    str(data.get(name) or "").strip()
                    if name != "comment"
                    else str(data.get(name) or "")
                )
        if "date" in data:
            raw = data.get("date")
            try:
                out["date"] = date.fromisoformat(str(raw)) if raw else date.today()
            except ValueError:
                raise ValidationError({"date": "Дата в формате ГГГГ-ММ-ДД"}) from None
        if "valid_until" in data:
            raw = data.get("valid_until")
            try:
                out["valid_until"] = date.fromisoformat(str(raw)) if raw else None
            except ValueError:
                raise ValidationError({"valid_until": "Дата в формате ГГГГ-ММ-ДД"}) from None
        if "currency" in data:
            out["currency"] = ContractSerializer().validate_currency(
                str(data.get("currency") or "")
            )
        if "is_default" in data:
            out["is_default"] = _truthy(data.get("is_default"))
        for name, code in (("status", "document_status"), ("doc_type", "party_document_kind")):
            if name in data:
                raw = data.get(name)
                if raw in (None, "", "null"):
                    out[name] = None
                else:
                    value = HandbookValue.objects.filter(
                        handbook__code=code,
                        pk=int(raw) if str(raw).isdigit() else 0,
                        is_active=True,
                    ).first()
                    if value is None and not (
                        instance is not None
                        and getattr(instance, f"{name}_id")
                        == (int(raw) if str(raw).isdigit() else None)
                    ):
                        raise ValidationError({name: "Недопустимое значение справочника"})
                    out[name] = value or getattr(instance, name)
        start = out.get("date", getattr(instance, "date", None))
        end = out.get("valid_until", getattr(instance, "valid_until", None))
        if start and end and end < start:
            raise ValidationError({"valid_until": "Срок действия раньше даты документа"})
        return out

    @staticmethod
    def _check_file(upload):
        suffix = ("." + upload.name.rsplit(".", 1)[-1]).lower() if "." in upload.name else ""
        if suffix not in FILE_SUFFIXES:
            raise ValidationError({"file": "Допустимы PDF, Word, Excel, изображения, ZIP, TXT"})
        if upload.size > MAX_FILE_BYTES:
            raise ValidationError({"file": "Файл больше 15 МБ"})

    @staticmethod
    def _apply(contract: Contract, attrs: dict) -> None:
        """Записать атрибуты в документ заказа; «по умолчанию» снимает прежний основной у клиента."""
        make_default = attrs.pop("is_default", None)
        doc_type = attrs.get("doc_type")
        if doc_type is not None and contract.document_id is None:
            attrs.setdefault("kind", KIND_BY_TYPE_CODE.get(doc_type.code, "other"))
        for key, value in attrs.items():
            setattr(contract, key, value)
        try:
            contract.save()
        except IntegrityError:
            raise ValidationError(
                {"number": "Документ с таким номером у клиента уже есть"}
            ) from None
        if make_default is not None:
            if make_default:
                ContractSerializer._clear_other_defaults(contract)
            Contract.objects.filter(pk=contract.pk).update(is_default=make_default)
            contract.is_default = make_default

    def _sync_issued(self, contract: Contract, attrs: dict) -> None:
        """Номер, дата и название документа из шаблона следуют за строкой списка."""
        doc = contract.document
        if doc is None:
            return
        changed = []
        if "number" in attrs and attrs["number"] != doc.number:
            doc.number = attrs["number"]
            changed.append("number")
            doc.snapshot = {
                **doc.snapshot,
                "doc": {**(doc.snapshot or {}).get("doc", {}), "number": attrs["number"]},
            }
            changed.append("snapshot")
        if "date" in attrs and attrs["date"] != doc.issue_date:
            from apps.documents.context import _date
            from apps.documents.words import date_long

            doc.issue_date = attrs["date"]
            doc.snapshot = {
                **doc.snapshot,
                "doc": {
                    **(doc.snapshot or {}).get("doc", {}),
                    "date": _date(attrs["date"]),
                    "date_long": date_long(attrs["date"], doc.language),
                },
            }
            changed += ["issue_date", "snapshot"]
        if "title" in attrs and attrs["title"] != doc.title:
            doc.title = attrs["title"]
            changed.append("title")
        if changed:
            try:
                doc.save(update_fields=sorted(set(changed)))
            except IntegrityError:
                raise ValidationError(
                    {"number": "Документ такого вида с этим номером уже есть"}
                ) from None
            if "snapshot" in changed and doc.template_version.is_html and not doc.manual_edited:
                from apps.documents import invoice_doc

                invoice_doc.rematerialize(doc, self.request.user, "Новый номер или дата")

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        data = request.data
        order = _visible_order(request, data.get("order"))
        source = data.get("source")
        if source not in ("template", "file"):
            raise ValidationError({"source": "Выберите шаблон или файл"})
        attrs = self._clean(data)
        attrs.setdefault("date", date.today())
        if "status" not in attrs or attrs["status"] is None:
            attrs["status"] = HandbookValue.objects.filter(
                handbook__code="document_status", code="draft", is_active=True
            ).first()
        user = request.user
        if source == "template":
            raw = data.get("template")
            template = (
                DocumentTemplate.objects.filter(hidden_at__isnull=True, pk=int(raw)).first()
                if str(raw or "").isdigit()
                else None
            )
            if template is None:
                raise ValidationError({"template": "Выберите шаблон"})
            trip = int(data["trip"]) if str(data.get("trip") or "").isdigit() else None
            try:
                doc = order_docs.issue_for_order(
                    order, template, user, trip_id=trip, currency=attrs.get("currency", "")
                )
            except DocumentError as error:
                raise ValidationError({"detail": str(error.detail)}) from None
            contract = order_docs.adopt(doc, user)
            chosen = {k: v for k, v in attrs.items() if k in ("number", "date", "title") and v}
            attrs["title"] = attrs.get("title") or template.name
            if not attrs.get("number"):
                attrs.pop("number", None)  # номер остаётся тем, что выдал журнал (или пустым)
            attrs.pop("doc_type", None)
            self._apply(contract, dict(attrs))
            contract.created_by = user
            contract.save(update_fields=["created_by"])
            self._sync_issued(contract, {**chosen, "title": attrs["title"]})
        else:
            upload = request.FILES.get("file")
            if upload is None:
                raise ValidationError({"file": "Выберите файл"})
            self._check_file(upload)
            contract = Contract(
                client=order.client, order=order, kind="other", created_by=user,
                file=upload, file_name=upload.name[:255],
            )  # fmt: skip
            attrs.setdefault("number", "")
            attrs.setdefault("title", "")
            self._apply(contract, dict(attrs))
        contract.refresh_from_db()
        self.audit_created(contract)
        return Response(self.get_serializer(contract).data, status=status.HTTP_201_CREATED)

    # --- правка и удаление --------------------------------------------------------------------

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        contract = self.get_object()
        attrs = self._clean(request.data, contract)
        attrs.pop("doc_type", None) if contract.document_id else None
        number = attrs.get("number")
        if (
            number
            and Contract.objects.filter(client=contract.client, number=number)
            .exclude(pk=contract.pk)
            .exists()
        ):
            raise ValidationError({"number": "Документ с таким номером у клиента уже есть"})
        old_currency = contract.currency
        self._apply(contract, dict(attrs))
        self._sync_issued(contract, attrs)
        trip = request.data.get("trip") if hasattr(request.data, "get") else None
        doc = contract.document if contract.document_id else None
        if doc is not None and doc.template_version.is_html and doc.kind in order_docs.ORDER_KINDS:
            want = doc.trip_id
            if trip is not None:
                want = int(trip) if str(trip).isdigit() else None
            trip_changed = want != doc.trip_id and doc.kind in ("carrier_order", "cmr")
            # «Смена валюты (рейсов) пересоберёт документ заново по шаблону» (как у TransPRO)
            currency_changed = "currency" in attrs and attrs["currency"] != old_currency
            if trip_changed or currency_changed:
                try:
                    order_docs.regenerate_for_order(
                        doc, request.user, trip_id=want, currency=contract.currency
                    )
                except DocumentError as error:
                    raise ValidationError({"detail": str(error.detail)}) from None
        contract.refresh_from_db()
        return Response(self.get_serializer(contract).data)

    @action(detail=False, methods=["get"], url_path="currency-check")
    def currency_check(self, request):
        """Есть ли счёт в валюте документа у нашего юрлица, клиента и перевозчика рейса.

        ?order=<id>&currency=USD[&trip=<id>] - окно «Новый документ» показывает предупреждение, если
        счёта в этой валюте нет (документ тогда создаётся без банковских реквизитов этой валюты), и
        если нет курса для пересчёта сумм заказа (суммы остаются в валюте заказа)."""
        from apps.documents.context import _target

        from .requisites import account_in_currency

        order = _visible_order(request, request.query_params.get("order"))
        currency = request.query_params.get("currency", "").strip().upper()
        if not currency:
            return Response({"currency": "", "missing": [], "rate_missing": False})
        entity = order.legal_entity
        owners = [("company", entity), ("client", order.client)]
        raw_trip = request.query_params.get("trip", "")
        if raw_trip.isdigit():
            trip = next((t for t in order_docs._order_trips(order) if t.pk == int(raw_trip)), None)
            if trip is not None and trip.carrier_id:
                owners.append(("carrier", trip.carrier))
        missing = [
            {"role": role, "name": owner.name}
            for role, owner in owners
            if owner is not None and account_in_currency(owner, currency) is None
        ]
        shown, _factor = _target(order.currency, currency, date.today())
        rate_missing = (
            bool(order.currency_id) and order.currency.code != currency and shown != currency
        )
        return Response({"currency": currency, "missing": missing, "rate_missing": rate_missing})

    @action(detail=True, methods=["post"], url_path="regenerate")
    def regenerate(self, request, pk=None):
        """«Пересоздать по шаблону с текущими данными»: свежий снимок заказа, правки руками убираются."""
        contract = self.get_object()
        if contract.document_id is None or not contract.document.template_version.is_html:
            raise ValidationError({"detail": "Пересоздать можно только документ из шаблона"})
        try:
            if contract.document.kind == invoice_doc.KIND and contract.document.invoice_id:
                invoice_doc.regenerate(contract.document, request.user)
            else:
                order_docs.regenerate_for_order(contract.document, request.user)
        except DocumentError as error:
            raise ValidationError({"detail": str(error.detail)}) from None
        contract.refresh_from_db()
        return Response(self.get_serializer(contract).data)

    @action(detail=True, methods=["get"], url_path="file")
    def file(self, request, pk=None):
        contract = self.get_object()
        if not contract.file:
            raise ValidationError({"file": "Файл не прикреплён"})
        return FileResponse(
            open_or_404(contract.file), as_attachment=True, filename=contract.file_name or "document"
        )
