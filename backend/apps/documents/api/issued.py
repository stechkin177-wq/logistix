from types import SimpleNamespace

from django.db.models import Q
from django.db.models.fields.json import KT, KeyTransform
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.negotiation import DefaultContentNegotiation
from rest_framework.response import Response

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.pagination import StandardPagination
from apps.core.visibility import restrict
from apps.finance.models import Invoice
from apps.forwarding.orders.filters import date_param, int_param

from .. import access, editing, invoice_doc, order_docs, providers, services
from ..errors import DocumentError
from ..issuing import issue_for_subject
from ..models import KINDS, IssuedDocument
from ..sanitize import check_css, sanitize_html
from .http import PdfDownloadThrottle, PreviewThrottle, file_response
from .serializers import (
    IssuedContentSerializer,
    IssuedPreviewSerializer,
    IssueSerializer,
    issued_content_data,
    issued_data,
    revision_data,
)

SOURCE_PERMISSION = access.SOURCE_PERMISSION
PERMISSIONS = {
    "list": "documents.view",
    "retrieve": "documents.view",
    "download": "documents.view",
    "revisions": "documents.view",
    "preview": "documents.view",
    # правка печатной формы счёта - тому, кто её выдаёт; удаление - только по праву documents.delete
    "destroy": "documents.delete",
}
RELATED = ("client", "order", "trip", "invoice", "created_by")
VERSION = ("template_version", "template_version__template")
DEFERRED = (
    "snapshot",
    "template_version__content",
    "template_version__snapshot",
    "template_version__template__body_html",
    "template_version__template__header_html",
    "template_version__template__footer_html",
    "template_version__template__css",
)


# имя стороны из снимка документа: у договора-заявки это перевозчик, у письма - адресат
PARTY_NAMES = {
    "party_carrier": KT("snapshot__carrier__name"),
    "party_counterparty": KT("snapshot__counterparty__name"),
    "party_client": KT("snapshot__client__name"),
    "party_recipient": KT("snapshot__letter__recipient"),
    "trip_orders": KeyTransform("orders", KeyTransform("trip", "snapshot")),
}


class NoFormatOverride(DefaultContentNegotiation):
    """`?format=` здесь - формат файла (docx|pdf), а не переопределение рендерера DRF."""

    settings = SimpleNamespace(URL_FORMAT_OVERRIDE=None)


class IssuedViewSet(viewsets.GenericViewSet):
    """Журнал выданных документов: /api/documents/issued/ (удаление - в корзину)."""

    pagination_class = StandardPagination
    content_negotiation_class = NoFormatOverride

    def get_permissions(self):
        code = PERMISSIONS.get(self.action, "documents.create")
        if self.action == "content" and self.request.method == "GET":
            code = "documents.view"
        return [ModuleRequired("documents")(), permission_required(code)()]

    def get_throttles(self):
        if self.action == "preview":
            return [PreviewThrottle()]
        if self.action == "download" and self.request.query_params.get("format") == "pdf":
            return [PdfDownloadThrottle()]
        return super().get_throttles()

    def get_queryset(self):
        qs = IssuedDocument.objects.select_related(*RELATED, *VERSION).defer(*DEFERRED)
        qs = qs.annotate(**PARTY_NAMES)
        membership = self.request.membership
        qs = access.readable(restrict(qs, membership), membership.role.permissions)
        if self.action == "list":
            qs = self.filter(qs)
        return qs

    def filter(self, qs):
        params = self.request.query_params
        if kind := params.get("kind"):
            if kind not in KINDS:
                raise ValidationError({"kind": f"Допустимо: {', '.join(KINDS)}"})
            qs = qs.filter(kind=kind)
        for name in ("client", "order", "trip", "invoice"):
            if (value := int_param(params, name)) is not None:
                qs = qs.filter(**{f"{name}_id": value})
        if params.get("without_order_docs") == "1":
            # карточка контрагента: документы вкладки «Документы» заказа живут только в заказе
            qs = qs.exclude(contracts__order__isnull=False)
        if subject_type := params.get("subject_type"):
            qs = qs.filter(subject_type=subject_type)
        if (value := int_param(params, "subject_id")) is not None:
            qs = qs.filter(subject_id=value)
        if (day := date_param(params, "date_from")) is not None:
            qs = qs.filter(issue_date__gte=day)
        if (day := date_param(params, "date_to")) is not None:
            qs = qs.filter(issue_date__lte=day)
        if term := (params.get("search") or "").strip():
            qs = qs.filter(Q(number__icontains=term) | Q(client__name__icontains=term))
        return qs

    def list(self, request):
        page = self.paginate_queryset(self.get_queryset())
        return self.get_paginated_response([issued_data(d) for d in page])

    def retrieve(self, request, pk=None):
        return Response(issued_data(self.get_object()))

    def create(self, request):
        data = request.data if hasattr(request.data, "get") else {}
        kind = data.get("kind")
        if not isinstance(kind, str) or kind not in KINDS:
            raise DocumentError("kind_invalid", "Неизвестный вид документа.")
        needed = SOURCE_PERMISSION.get(kind)
        if kind == "letter" and data.get("order") not in (None, ""):
            needed = "orders.view"
        subject_type = data.get("subject_type")
        if subject_type:
            provider = (
                providers.find_provider(kind, subject_type)
                if isinstance(subject_type, str)
                else None
            )
            if provider is None:
                raise DocumentError("kind_invalid", "Неизвестный вид документа или субъект.")
            access.require_module(provider.module_code)
            needed = provider.required_permission(kind)
        # доступ к источнику проверяется раньше разбора id, чтобы не раскрывать чужие записи
        if needed and needed not in request.membership.role.permissions:
            raise PermissionDenied("Нет доступа к источнику документа")
        ser = IssueSerializer(data=request.data, context={"request": request})
        ser.is_valid(raise_exception=True)
        v = ser.validated_data
        choice = {"template_id": v.get("template"), "seal_ids": v.get("seals")}
        if v.get("subject_type"):
            doc = issue_for_subject(
                v["kind"],
                v["subject_type"],
                v["subject_id"],
                user=request.user,
                language=v.get("language"),
                params=v.get("params"),
                **choice,
            )
            return self._created(doc)
        doc = services.issue_document(
            v["kind"],
            user=request.user,
            client=v.get("client"),
            order=v.get("order"),
            trip=v.get("trip"),
            invoice=v.get("invoice"),
            letter=v.get("letter"),
            language=v.get("language"),
            **choice,
        )
        return self._created(doc)

    def _created(self, doc):
        fresh = (
            IssuedDocument.objects.select_related(*RELATED, *VERSION)
            .defer(*DEFERRED)
            .annotate(**PARTY_NAMES)
            .get(pk=doc.pk)
        )
        return Response(issued_data(fresh), status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="download")
    def download(self, request, pk=None):
        doc = IssuedDocument.objects.select_related("template_version").get(pk=self.get_object().pk)
        default = "html" if doc.template_version.is_html else "docx"
        fmt = request.query_params.get("format") or default
        allowed = ("html", "pdf") if doc.template_version.is_html else ("docx", "pdf")
        if fmt not in allowed:
            raise ValidationError({"format": f"Допустимо: {' или '.join(allowed)}"})
        content, content_type, name = services.render_issued(doc, fmt)
        return file_response(content, content_type, name)

    # --- печатная форма счёта как редактируемый документ ---------------------------------------

    def _invoice_doc(self, pk=None) -> IssuedDocument:
        doc = (
            IssuedDocument.objects.select_related(
                "template_version", "template_version__template", "invoice", "edited_by",
                "client", "order", "trip", "created_by",
            )
            .get(pk=self.get_object().pk)
        )  # fmt: skip
        if not doc.template_version.is_html:
            raise DocumentError("not_editable", "Этот документ нельзя править.")
        self._require_source(doc)
        return doc

    def _require_source(self, doc):
        need = "finance.view" if doc.kind == invoice_doc.KIND else SOURCE_PERMISSION.get(doc.kind)
        if need and need not in self.request.membership.role.permissions:
            raise PermissionDenied("Нет доступа к источнику документа")

    def _content(self, doc, code=status.HTTP_200_OK):
        _, page = services.issued_page_html(doc)
        return Response(
            issued_content_data(doc, invoice_doc.status_of(doc), page=page), status=code
        )

    @action(detail=False, methods=["post"], url_path="for-invoice")
    def for_invoice(self, request):
        """Печатная форма счёта: найти документ счёта или создать (одна на счёт)."""
        if "finance.view" not in request.membership.role.permissions:
            raise PermissionDenied("Нет доступа к источнику документа")
        raw = request.data.get("invoice") if hasattr(request.data, "get") else None
        visible = restrict(Invoice.objects.all(), request.membership)
        invoice = visible.filter(pk=raw).first() if isinstance(raw, int) else None
        if invoice is None:
            raise DocumentError("source_not_ready", "Счёт не найден или удалён.", status_code=404)
        doc, created = invoice_doc.ensure_for_invoice(invoice, request.user)
        state = invoice_doc.status_of(doc)
        return Response(
            {"id": doc.pk, "created": created, **state},
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["get", "put"], url_path="content")
    def content(self, request, pk=None):
        doc = self._invoice_doc()
        if request.method == "PUT":
            ser = IssuedContentSerializer(data=request.data)
            ser.is_valid(raise_exception=True)
            invoice_doc.save(doc, request.user, dict(ser.validated_data))
            doc = self._invoice_doc()
        return self._content(doc)

    @action(detail=True, methods=["post"], url_path="reset")
    def reset(self, request, pk=None):
        """«Из счёта»: пересобрать текст по счёту и шаблону (правки руками заменяются)."""
        doc = self._invoice_doc()
        if doc.kind == invoice_doc.KIND:
            invoice_doc.regenerate(doc, request.user)
        else:
            order_docs.regenerate_for_order(doc, request.user)
        return self._content(self._invoice_doc())

    @action(detail=True, methods=["get"], url_path="revisions")
    def revisions(self, request, pk=None):
        doc = self._invoice_doc()
        return Response([revision_data(r) for r in invoice_doc.revisions(doc)])

    @action(detail=True, methods=["post"], url_path=r"revisions/(?P<number>\d+)/restore")
    def revision_restore(self, request, pk=None, number=None):
        invoice_doc.restore_revision(self._invoice_doc(), request.user, int(number))
        return self._content(self._invoice_doc())

    @action(detail=True, methods=["post"], url_path="preview")
    def preview(self, request, pk=None):
        """Страница документа из текущего состояния редактора (или из ревизии), без сохранения."""
        doc = self._invoice_doc()
        ser = IssuedPreviewSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        v = ser.validated_data
        snapshot = doc.template_version.snapshot or {}
        seals = editing.seal_images(snapshot.get("seals") or [], doc.seal_ids or [])
        if v.get("revision"):
            rev = doc.revisions.filter(number=v["revision"]).first()
            if rev is None:
                raise DocumentError("revision_missing", "Такой версии документа нет.", 404)
            content = {
                "body_html": rev.body_html,
                "header_html": rev.header_html,
                "footer_html": rev.footer_html,
            }
            css = rev.css
        else:
            content = invoice_doc.effective_content(doc)
            for field in invoice_doc.SECTIONS:
                if v.get(field) is not None:
                    content[field] = sanitize_html(v[field], label=editing.HTML_LABELS[field])
            css = check_css(v["css"]) if v.get("css") is not None else doc.custom_css
        html, _ = invoice_doc.page_html(doc, seals, content, css)
        return Response({"html": html})

    def destroy(self, request, pk=None):
        """В корзину уходит документ любого вида, в том числе прежний DOCX."""
        doc = self.get_object()
        self._require_source(doc)
        invoice_doc.delete(doc, request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)
