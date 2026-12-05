from django.db.models import Count, Q
from django.http import HttpResponse
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required

from .. import catalog, checklist, editing, gotenberg, services
from ..errors import DocumentError
from ..models import KINDS, TemplateSeal
from .http import PdfDownloadThrottle, PreviewThrottle, TemplateUploadThrottle, file_response
from .issued import NoFormatOverride
from .serializers import (
    ChecklistSerializer,
    PreviewSerializer,
    SealSerializer,
    TemplateCreateSerializer,
    TemplatePatchSerializer,
    seal_data,
    template_data,
    version_data,
)

VIEW, UPDATE = "documents.view", "documents.update"
PERMISSIONS = {
    "list": VIEW,
    "retrieve": VIEW,
    "placeholders": VIEW,
    "preview": VIEW,
    "preview_new": VIEW,
    "pdf": VIEW,
    "pdf_new": VIEW,
    "checklist": VIEW,
    "checklist_new": VIEW,
    "versions": VIEW,
    "seal_image": VIEW,
    "create": "documents.create",
    "partial_update": UPDATE,
    "restore": UPDATE,
    "reset": UPDATE,
    "seals": UPDATE,
    "seal_detail": UPDATE,
    "destroy": "documents.delete",
}
CONTENT_KEYS = ("body_html", "header_html", "footer_html", "css", "page")


def _content_data(validated: dict) -> dict:
    """Поля содержимого из проверенного тела: None -> '' (страница - как есть)."""
    out = {}
    for key in CONTENT_KEYS:
        if key in validated:
            value = validated[key]
            out[key] = value if key == "page" else (value or "")
    return out


class TemplateViewSet(viewsets.GenericViewSet):
    """HTML-шаблоны документов компании: /api/documents/templates/."""

    parser_classes = [JSONParser, MultiPartParser, FormParser]
    pagination_class = None
    content_negotiation_class = NoFormatOverride  # ?format=pdf - формат файла предпросмотра

    def get_permissions(self):
        code = PERMISSIONS.get(self.action, "documents.delete")
        return [ModuleRequired("documents")(), permission_required(code)()]

    def _wants_pdf(self) -> bool:
        return self.request.query_params.get("format") == "pdf"

    def get_throttles(self):
        if self.action in ("preview", "preview_new"):
            return [PdfDownloadThrottle() if self._wants_pdf() else PreviewThrottle()]
        if self.action in ("pdf", "pdf_new"):
            return [PdfDownloadThrottle()]
        if self.action == "seals":
            return [TemplateUploadThrottle()]
        return super().get_throttles()

    def get_queryset(self):
        return editing.visible_templates().annotate(
            versions_count=Count("versions", distinct=True),
            seals_count=Count("seals", filter=Q(seals__deleted=False), distinct=True),
        )

    def respond(self, template, code=status.HTTP_200_OK):
        fresh = self.get_queryset().get(pk=template.pk)
        seals = TemplateSeal.objects.filter(template=fresh, deleted=False).defer("image")
        return Response(template_data(fresh, full=True, seals=seals), status=code)

    # --- CRUD ---------------------------------------------------------------------------------

    def list(self, request):
        qs = self.get_queryset().defer("body_html", "header_html", "footer_html", "css")
        return Response([template_data(t) for t in qs])

    def retrieve(self, request, pk=None):
        return self.respond(self.get_object())

    def create(self, request):
        ser = TemplateCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        v = ser.validated_data
        template = editing.create_template(
            v["kind"], (v.get("name") or "").strip(), v["language"], request.user
        )
        return self.respond(template, status.HTTP_201_CREATED)

    def partial_update(self, request, pk=None):
        template = self.get_object()
        ser = TemplatePatchSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = dict(ser.validated_data)
        # снять «по умолчанию» - право documents.delete; повтор false у неактивного - не правка
        if (
            data.get("is_active") is False
            and template.is_active
            and "documents.delete" not in request.membership.role.permissions
        ):
            raise PermissionDenied("Недостаточно прав для отключения шаблона")
        content = editing.clean_content(_content_data(data))
        meta = {k: data[k] for k in ("name", "kind", "language", "is_active") if k in data}
        editing.update_template(template, {**meta, **content}, request.user)
        return self.respond(template)

    def destroy(self, request, pk=None):
        editing.delete_template(self.get_object(), request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)

    # --- каталог значений, предпросмотр, PDF, чеклист -------------------------------------------

    @action(detail=False, methods=["get"], url_path="placeholders")
    def placeholders(self, request):
        kind = request.query_params.get("kind", "")
        if kind not in KINDS:
            raise ValidationError({"kind": f"Допустимо: {', '.join(KINDS)}"})
        language = request.query_params.get("language") or "ru"
        return Response(catalog.placeholder_tree(kind, language))

    def _preview_input(self, request, template):
        ser = PreviewSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = dict(ser.validated_data)
        if template is None and not data.get("kind"):
            raise ValidationError({"kind": "Укажите вид документа."})
        return {**data, **_content_data(data)}

    def _preview(self, request, template):
        if self._wants_pdf():  # тот же предпросмотр, но серверным PDF (?format=pdf)
            return self._pdf(request, template)
        html, missing, _ = editing.render_preview(template, self._preview_input(request, template))
        return Response({"html": html, "missing": missing})

    def _pdf(self, request, template):
        if not gotenberg.available():
            raise DocumentError(
                "pdf_unavailable", "Формирование PDF сейчас недоступно.", status_code=503
            )
        data = self._preview_input(request, template)
        html, _, page = editing.render_preview(template, data)
        content = gotenberg.html_to_pdf(html, page)
        kind = data.get("kind") or template.kind
        return file_response(content, services.PDF_TYPE, services.safe_filename(kind, "", "pdf"))

    @action(detail=True, methods=["post"], url_path="preview")
    def preview(self, request, pk=None):
        return self._preview(request, self.get_object())

    @action(detail=False, methods=["post"], url_path="preview")
    def preview_new(self, request):
        return self._preview(request, None)

    @action(detail=True, methods=["post"], url_path="pdf")
    def pdf(self, request, pk=None):
        return self._pdf(request, self.get_object())

    @action(detail=False, methods=["post"], url_path="pdf")
    def pdf_new(self, request):
        return self._pdf(request, None)

    @action(detail=True, methods=["get"], url_path="checklist")
    def checklist(self, request, pk=None):
        t = self.get_object()
        return Response(checklist.evaluate(t.kind, t.body_html, t.header_html, t.footer_html))

    @action(detail=False, methods=["post"], url_path="checklist")
    def checklist_new(self, request):
        ser = ChecklistSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        v = ser.validated_data
        return Response(
            checklist.evaluate(
                v["kind"],
                v.get("body_html") or "",
                v.get("header_html") or "",
                v.get("footer_html") or "",
            )
        )

    # --- версии -------------------------------------------------------------------------------

    @action(detail=True, methods=["get"], url_path="versions")
    def versions(self, request, pk=None):
        template = self.get_object()
        qs = (
            template.versions.select_related("uploaded_by")
            .defer("content", "snapshot")
            .order_by("-number")
        )
        return Response([version_data(v, template.current_version_id) for v in qs])

    @action(detail=True, methods=["post"], url_path=r"versions/(?P<number>\d+)/restore")
    def restore(self, request, pk=None, number=None):
        template = self.get_object()
        editing.restore_version(template, int(number), request.user)
        return self.respond(template)

    @action(detail=True, methods=["post"], url_path="reset")
    def reset(self, request, pk=None):
        template = self.get_object()
        editing.reset_to_starter(template, request.user)
        return self.respond(template)

    # --- печати -------------------------------------------------------------------------------

    def _seal(self, template, seal_id, *, with_deleted=False):
        qs = TemplateSeal.objects.filter(template=template, pk=seal_id)
        if not with_deleted:
            qs = qs.filter(deleted=False)
        seal = qs.first()
        if seal is None:
            raise NotFound("Печать не найдена.")
        return seal

    def _seal_fields(self, request):
        ser = SealSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        return dict(ser.validated_data)

    @action(detail=True, methods=["post"], url_path="seals")
    def seals(self, request, pk=None):
        template = self.get_object()
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": "Приложите картинку печати (PNG, JPEG или WebP)."})
        if upload.size > editing.MAX_SEAL_BYTES:
            raise DocumentError("seal_too_large", "Картинка печати больше 1 МБ.")
        data = upload.read(editing.MAX_SEAL_BYTES + 1)
        seal = editing.add_seal(template, data, self._seal_fields(request), request.user)
        return Response(seal_data(seal), status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["patch", "delete"], url_path=r"seals/(?P<seal_id>\d+)")
    def seal_detail(self, request, pk=None, seal_id=None):
        template = self.get_object()
        seal = self._seal(template, seal_id)
        if request.method == "DELETE":
            editing.delete_seal(template, seal, request.user)
            return Response(status=status.HTTP_204_NO_CONTENT)
        seal = editing.update_seal(template, seal, self._seal_fields(request), request.user)
        return Response(seal_data(seal))

    @action(detail=True, methods=["get"], url_path=r"seals/(?P<seal_id>\d+)/image")
    def seal_image(self, request, pk=None, seal_id=None):
        seal = self._seal(self.get_object(), seal_id, with_deleted=True)
        response = HttpResponse(bytes(seal.image), content_type=seal.content_type)
        response["Cache-Control"] = "private, max-age=3600"
        response["X-Content-Type-Options"] = "nosniff"
        response["Content-Security-Policy"] = "default-src 'none'; sandbox"
        return response
