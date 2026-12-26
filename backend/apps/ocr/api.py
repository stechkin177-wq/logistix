import hmac
import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date

from django.conf import settings
from django.db.models import Count, Exists, OuterRef, Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import SectionPermissionMixin, permission_required
from apps.core.handbooks.models import HandbookValue
from apps.core.pagination import StandardPagination

from . import crypto, engines, expenses_transfer, handwriting, services, storage
from .models import OcrDocType, OcrFile, OcrSettings, ScannedDocument

FIELD_KEYS = ("date", "amount", "liters", "price_per_liter", "fuel_type", "plate", "note")
MAX_FIELD_LEN = 200
MODEL_RE = re.compile(r"^[A-Za-z0-9._-]{1,60}$")
MAX_REVIEW_ITEMS = 600


class UploadThrottle(UserRateThrottle):
    scope = "ocr_upload"


class DocumentSerializer(serializers.ModelSerializer):
    has_file = serializers.SerializerMethodField()
    uploaded_by_name = serializers.SerializerMethodField()
    doc_type_name = serializers.SerializerMethodField()
    trip_number = serializers.CharField(source="trip.number", read_only=True, default="")
    driver_name = serializers.CharField(source="driver.full_name", read_only=True, default="")
    vehicle_plate = serializers.CharField(source="vehicle.plate", read_only=True, default="")

    class Meta:
        model = ScannedDocument
        fields = [
            "id", "doc_type", "doc_type_name", "status", "engine", "original_name", "size",
            "has_file", "text", "fields", "sheet", "review", "error", "uploaded_by_name",
            "created_at", "processed_at", "source", "trip", "trip_number", "route", "driver",
            "driver_name", "vehicle", "vehicle_plate", "reviewed_at", "archived_at",
            "driver_archived_at", "trip_report",
        ]  # fmt: skip
        read_only_fields = [f for f in fields if f not in ("doc_type", "fields")]

    def get_has_file(self, obj):
        flag = getattr(obj, "has_db_file", None)
        if flag is None:
            flag = OcrFile.objects.filter(document_id=obj.pk).exists()
        return bool(flag or obj.file_key)

    def get_doc_type_name(self, obj):
        names = self.context.get("type_names")
        if names is None:
            names = services.doc_type_names()
        return names.get(obj.doc_type, obj.doc_type)

    def get_uploaded_by_name(self, obj):
        user = obj.uploaded_by
        return (user.full_name or user.email or user.phone or "") if user else ""

    def validate_doc_type(self, value):
        if services.doc_type_or_none(value) is None:
            raise serializers.ValidationError("Неизвестный тип документа")
        return value

    def validate_fields(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError("Ожидается объект")
        clean = {}
        for key, raw in value.items():
            if key not in FIELD_KEYS:
                raise serializers.ValidationError(f"Неизвестное поле: {key}")
            if not isinstance(raw, str) or len(raw) > MAX_FIELD_LEN:
                raise serializers.ValidationError(f"{key}: текст до {MAX_FIELD_LEN} символов")
            if raw.strip():
                clean[key] = raw.strip()
        return clean


def notify_reviewed(doc, actor) -> None:
    """Водителю: офис проверил его документ (только для документов из приложения водителя)."""
    if doc.source != ScannedDocument.DRIVER_APP:
        return
    from apps.notifications import services as notifications

    notifications.report_reviewed(
        doc, services.doc_type_names().get(doc.doc_type, doc.doc_type), actor
    )


def documents_queryset():
    """Документы компании без байтов фото; has_db_file - есть ли копия для просмотра."""
    return ScannedDocument.objects.select_related(
        "uploaded_by", "trip", "driver", "vehicle"
    ).annotate(has_db_file=Exists(OcrFile.objects.filter(document=OuterRef("pk"))))


def image_response(doc: ScannedDocument) -> HttpResponse:
    """Фото документа (копия в базе); без копии - 404. Только вложение «как есть»: тип по первым
    байтам, nosniff, не кэшируется общими кэшами."""
    stored = OcrFile.objects.filter(document=doc).first()
    if stored is None:
        raise NotFound("Фото не сохранено или уже удалено по сроку архива")
    response = HttpResponse(bytes(stored.data), content_type=stored.content_type)
    response["Cache-Control"] = "private, max-age=300"
    response["X-Content-Type-Options"] = "nosniff"
    return response


def _in_report(doc) -> bool:
    from apps.reports.models import ReportLine

    return ReportLine.objects.filter(source_doc=doc).exists()


def clean_review(data) -> dict:
    """Результат сверки: {"edits": {путь: строка}, "checked": [путь]}, размеры ограничены."""
    if not isinstance(data, dict):
        raise ValidationError({"review": "Ожидается объект"})
    edits, checked = data.get("edits") or {}, data.get("checked") or []
    if not isinstance(edits, dict) or not isinstance(checked, list):
        raise ValidationError({"review": "edits - объект, checked - список"})
    if len(edits) > MAX_REVIEW_ITEMS or len(checked) > MAX_REVIEW_ITEMS:
        raise ValidationError({"review": "Слишком много значений"})
    clean_edits = {}
    for path, value in edits.items():
        if not isinstance(path, str) or len(path) > 120 or not isinstance(value, str | int | float):
            raise ValidationError({"review": "Некорректная правка"})
        clean_edits[path] = str(value).strip()[:MAX_FIELD_LEN]
    clean_checked = sorted({str(p)[:120] for p in checked})
    return {"edits": clean_edits, "checked": clean_checked}


class DocumentViewSet(SectionPermissionMixin, viewsets.ModelViewSet):
    """Распознанные документы: список по группам, загрузка (POST multipart), правка полей,
    сверка с фото, проверка и архив офиса, удаление."""

    permission_section = "ocr"
    serializer_class = DocumentSerializer
    pagination_class = StandardPagination
    parser_classes = [MultiPartParser, FormParser, *viewsets.ModelViewSet.parser_classes]
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]
    _action_map = {
        **SectionPermissionMixin._action_map,
        "review": "update",
        "archive": "update",
        "save_review": "update",
        "image": "view",
        "groups": "view",
        "by_trip": "view",
        "expense_lines": "update",
        "to_expenses": "update",
    }

    def get_throttles(self):
        return [UploadThrottle()] if self.action == "create" else super().get_throttles()

    def get_permissions(self):
        return [ModuleRequired("ocr")(), *super().get_permissions()]

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["type_names"] = services.doc_type_names()
        return context

    @staticmethod
    def _filter_id(qs, field, raw):
        """0 - «без значения» (документ не привязан), число - конкретная запись, иное - пусто."""
        if raw == "0":
            return qs.filter(**{f"{field}__isnull": True})
        return qs.filter(**{field: raw}) if raw.isdigit() else qs.none()

    def _filtered(self, *, archived_filter=True):
        qs = documents_queryset()
        p = self.request.query_params
        if status_ := p.get("status"):
            if status_ not in dict(ScannedDocument.STATUSES):
                raise ValidationError({"status": "Допустимо: processing, done, failed"})
            qs = qs.filter(status=status_)
        if doc_type := p.get("doc_type"):
            qs = qs.filter(doc_type=doc_type)
        if source := p.get("source"):
            if source not in dict(ScannedDocument.SOURCES):
                raise ValidationError({"source": "Допустимо: office, driver_app"})
            qs = qs.filter(source=source)
        if trip := p.get("trip"):
            qs = self._filter_id(qs, "trip_id", trip)
        if driver := p.get("driver"):
            qs = self._filter_id(qs, "driver_id", driver)
        if vehicle := p.get("vehicle"):
            qs = self._filter_id(qs, "vehicle_id", vehicle)
        if (reviewed := p.get("reviewed")) in ("true", "false"):
            qs = qs.filter(reviewed_at__isnull=(reviewed == "false"))
        if q := (p.get("q") or "").strip():
            qs = qs.filter(Q(original_name__icontains=q) | Q(text__icontains=q))
        if archived_filter:
            qs = qs.filter(archived_at__isnull=(p.get("archived") != "true"))
        return qs

    def get_queryset(self):
        # архив и обычные документы различаются только в списке; карточки и действия
        # доступны для любого документа
        return self._filtered(archived_filter=self.action == "list")

    @action(detail=False, methods=["get"], url_path="groups")
    def groups(self, request):
        """Разграничение документов: ?by=driver|vehicle, ?archived=true. Группа id=0 - документы без
        водителя (машины). Для каждой: всего и ожидающих проверки офисом (только водительские)."""
        by = request.query_params.get("by", "driver")
        if by not in ("driver", "vehicle"):
            raise ValidationError({"by": "Допустимо: driver, vehicle"})
        key, label = (
            ("driver_id", "driver__full_name")
            if by == "driver"
            else ("vehicle_id", "vehicle__plate")
        )
        base = ScannedDocument.objects.filter(
            archived_at__isnull=(request.query_params.get("archived") != "true")
        )
        rows = (
            base.values(key, label)
            .annotate(
                total=Count("id"),
                pending=Count("id", filter=Q(source="driver_app", reviewed_at__isnull=True)),
            )
            .order_by(label)
        )
        out = [
            {
                "id": r[key] or 0,
                "name": r[label] or "",
                "total": r["total"],
                "pending": r["pending"],
            }
            for r in rows
        ]
        return Response({"results": out})

    @action(detail=False, methods=["get"], url_path="by-trip")
    def by_trip(self, request):
        """Документы по рейсам (карточка на рейс), страницами по рейсам: ?page=, ?page_size=,
        те же фильтры, что у списка. Документы без рейса - одной группой «без рейса» (trip=null)."""
        from django.core.paginator import Paginator
        from django.db.models import Max

        qs = self._filtered(archived_filter=True)
        groups = (
            qs.values("trip_id")
            .annotate(
                last=Max("created_at"),
                pending=Count("id", filter=Q(source="driver_app", reviewed_at__isnull=True)),
            )
            .order_by("-last", "-trip_id")
        )
        try:
            size = min(max(int(request.query_params.get("page_size", 20)), 1), 100)
            page = max(int(request.query_params.get("page", 1)), 1)
        except ValueError:
            raise ValidationError({"page": "Некорректная страница"}) from None
        paginator = Paginator(groups, size)
        chunk = paginator.get_page(page)
        trip_ids = [g["trip_id"] for g in chunk]
        docs = list(qs.filter(trip_id__in=[t for t in trip_ids if t is not None]).order_by("created_at", "id"))
        if None in trip_ids:
            docs += list(qs.filter(trip_id__isnull=True).order_by("created_at", "id")[:50])
        context = self.get_serializer_context()
        by: dict = {}
        for d in docs:
            by.setdefault(d.trip_id, []).append(d)
        results = []
        for g in chunk:
            items = by.get(g["trip_id"], [])
            first = items[0] if items else None
            results.append({
                "trip": g["trip_id"],
                "trip_number": first.trip.number if first and first.trip_id else "",
                "route": next((d.route for d in items if d.route), ""),
                "driver": first.driver_id if first else None,
                "driver_name": next((d.driver.full_name for d in items if d.driver_id), ""),
                "vehicle": first.vehicle_id if first else None,
                "vehicle_plate": next((d.vehicle.plate for d in items if d.vehicle_id), ""),
                "pending": g["pending"],
                "documents": DocumentSerializer(items, many=True, context=context).data,
            })  # fmt: skip
        return Response({"count": paginator.count, "results": results})

    @action(detail=True, methods=["get"], url_path="image")
    def image(self, request, pk=None):
        return image_response(self.get_object())

    @action(detail=True, methods=["post"], url_path="review")
    def review(self, request, pk=None):
        """Отметка «проверено офисом» ({"reviewed": true|false}; по умолчанию true)."""
        doc = self.get_object()
        reviewed = request.data.get("reviewed", True) not in (False, "false", "0", 0)
        was_reviewed = doc.reviewed_at is not None
        doc.reviewed_at = timezone.now() if reviewed else None
        doc.reviewed_by = request.user if reviewed else None
        doc.save(update_fields=["reviewed_at", "reviewed_by"])
        if reviewed and not was_reviewed:
            notify_reviewed(doc, request.user)
        return Response(self.get_serializer(doc).data)

    @action(detail=True, methods=["post"], url_path="save-review")
    def save_review(self, request, pk=None):
        """Сохранение сверки с фото: правки и подтверждённые значения; done=true - ещё и отметить
        документ проверенным."""
        doc = self.get_object()
        review = clean_review(request.data)
        if review.get("edits") != (doc.review or {}).get("edits") and _in_report(doc):
            raise ValidationError(
                {"detail": "Лист уже в отчёте водителя: исправьте строку в самом отчёте"}
            )
        if transferred := (doc.review or {}).get("transferred"):
            review["transferred"] = transferred  # перенос в расходы не сбрасывается
        doc.review = review
        fields_ = ["review"]
        newly_reviewed = False
        if request.data.get("done") in (True, "true", 1, "1"):
            newly_reviewed = doc.reviewed_at is None
            doc.reviewed_at, doc.reviewed_by = timezone.now(), request.user
            fields_ += ["reviewed_at", "reviewed_by"]
        doc.save(update_fields=fields_)
        if newly_reviewed:
            notify_reviewed(doc, request.user)
        return Response(self.get_serializer(doc).data)

    @action(detail=True, methods=["get"], url_path="expense-lines")
    def expense_lines(self, request, pk=None):
        """Предложение строк для переноса проверенного листа в расходы рейса."""
        doc = self.get_object()
        return Response(
            {
                "trip": {"id": doc.trip_id, "number": doc.trip.number} if doc.trip_id else None,
                "categories": expenses_transfer.categories(),
                "currencies": list(
                    HandbookValue.objects.filter(handbook__code="currency", is_active=True)
                    .order_by("order", "id")
                    .values_list("code", flat=True)
                ),
                # лист в отчёте по рейсу: расходы создаются из отчёта, здесь переносить нечего
                "lines": []
                if doc.trip_report_id or services.handler_of(doc.doc_type) != OcrDocType.SHEET
                else expenses_transfer.proposed_lines(doc),
                "report_id": doc.trip_report_id,
            }
        )

    @action(detail=True, methods=["post"], url_path="to-expenses")
    def to_expenses(self, request, pk=None):
        """Создаёт расходы по подтверждённым строкам (категория, сумма, валюта, дата, название);
        перенесённые строки запоминаются, повторно не создаются."""
        from apps.billing.permissions import effective_modules
        from apps.finance import expenses as expense_service
        from apps.finance import periods

        if "finance" not in effective_modules(request):
            raise ValidationError({"detail": "Модуль финансов не подключён"})
        if "finance.create" not in periods.request_perms(request):
            raise PermissionDenied("Нет права вносить расходы")
        # вторая одновременная отправка ждёт первую и видит уже перенесённые строки
        doc = ScannedDocument.objects.select_for_update().get(pk=self.get_object().pk)
        if doc.trip_report_id:
            raise ValidationError(
                {"detail": "Лист входит в отчёт по рейсу: расходы создаются из отчёта"}
            )
        if services.handler_of(doc.doc_type) != OcrDocType.SHEET:
            raise ValidationError(
                {"detail": "Чеки и другие документы - подтверждение: расходы вносятся с отчётного листа"}
            )
        lines = request.data.get("lines")
        if not isinstance(lines, list) or not lines or len(lines) > MAX_REVIEW_ITEMS:
            raise ValidationError({"lines": "Выберите строки для переноса"})
        done = set((doc.review or {}).get("transferred") or [])
        created = []
        for item in lines:
            key = str(item.get("key") or "")
            if not key or key in done:
                continue
            amount = expenses_transfer.amount_of(item.get("amount"))
            category = HandbookValue.objects.filter(
                handbook__code="expense_category", code=item.get("category"), is_active=True
            ).first()
            currency = HandbookValue.objects.filter(
                handbook__code="currency", code=item.get("currency"), is_active=True
            ).first()
            if amount is None or category is None or currency is None:
                raise ValidationError(
                    {"lines": f"Строка {key}: проверьте сумму, категорию и валюту"}
                )
            try:
                when = date.fromisoformat(str(item.get("date") or ""))
            except ValueError:
                raise ValidationError({"lines": f"Строка {key}: формат даты ГГГГ-ММ-ДД"}) from None
            expense = expense_service.create_expense(
                request.membership.company,
                title=str(item.get("title") or category.name)[:255],
                category=category, amount=amount, currency=currency, expense_date=when,
                user=request.user, perms=periods.request_perms(request), trip=doc.trip,
            )  # fmt: skip
            created.append(expense.pk)
            done.add(key)
        review = dict(doc.review or {})
        review["transferred"] = sorted(done)
        doc.review = review
        doc.save(update_fields=["review"])
        return Response({"created": created, "transferred": sorted(done)})

    @action(detail=True, methods=["post"], url_path="archive")
    def archive(self, request, pk=None):
        """В архив офиса и обратно ({"archived": true|false}); файлы из архива чистятся по сроку."""
        doc = self.get_object()
        archived = request.data.get("archived", True) not in (False, "false", "0", 0)
        doc.archived_at = timezone.now() if archived else None
        doc.save(update_fields=["archived_at"])
        return Response(self.get_serializer(doc).data)

    def create(self, request, *args, **kwargs):
        upload = request.FILES.get("file")
        data, content_type = services.read_upload(upload)
        doc_type = request.data.get("doc_type") or ScannedDocument.OTHER
        if services.doc_type_or_none(doc_type) is None:
            raise ValidationError({"doc_type": "Неизвестный тип документа"})
        doc = services.scan(data, content_type, upload.name or "", doc_type, request.user)
        return Response(self.get_serializer(doc).data, status=status.HTTP_201_CREATED)

    def perform_destroy(self, instance):
        if instance.trip_report_id and instance.removed_from_report_at is None:
            raise ValidationError(
                {"detail": "Документ входит в отчёт по рейсу: его можно только отправить в архив"}
            )
        key = instance.file_key
        instance.delete()
        if key and storage.configured():
            storage.delete(key)


class DocTypeSerializer(serializers.ModelSerializer):
    used = serializers.SerializerMethodField()

    class Meta:
        model = OcrDocType
        fields = [
            "id",
            "code",
            "name",
            "handler",
            "driver_visible",
            "is_active",
            "sort_order",
            "used",
        ]
        read_only_fields = ["id", "code", "used"]

    def get_used(self, obj):
        counts = self.context.get("counts") or {}
        return counts.get(obj.code, 0)

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Укажите название")
        return value


class DocTypeViewSet(viewsets.ModelViewSet):
    """Типы документов компании: чтение по ocr.view, изменение по ocr.manage. Тип, по которому уже
    есть документы, при «удалении» отключается (документы сохраняют его название)."""

    serializer_class = DocTypeSerializer
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        code = "ocr.view" if self.request.method in ("GET", "HEAD", "OPTIONS") else "ocr.manage"
        return [ModuleRequired("ocr")(), permission_required(code)()]

    def get_queryset(self):
        services.ensure_doc_types()
        return OcrDocType.objects.all()

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["counts"] = dict(
            ScannedDocument.objects.values_list("doc_type").annotate(n=Count("id"))
        )
        return context

    def perform_create(self, serializer):
        last = OcrDocType.objects.order_by("-sort_order").first()
        order = (last.sort_order if last else 0) + 10
        serializer.save(code=f"t{uuid.uuid4().hex[:10]}", sort_order=order)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if ScannedDocument.objects.filter(doc_type=instance.code).exists():
            instance.is_active = False
            instance.save(update_fields=["is_active"])
            return Response({"deactivated": True})
        instance.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SettingsSerializer(serializers.Serializer):
    engine = serializers.ChoiceField(choices=[c for c, _ in OcrSettings.ENGINES], required=False)
    auto_fallback = serializers.BooleanField(required=False)
    google_vision_key = serializers.CharField(
        required=False, allow_blank=True, write_only=True, trim_whitespace=True
    )
    ocr_space_key = serializers.CharField(
        required=False, allow_blank=True, write_only=True, trim_whitespace=True
    )
    gemini_key = serializers.CharField(
        required=False, allow_blank=True, write_only=True, trim_whitespace=True
    )
    handwriting_enabled = serializers.BooleanField(required=False)
    handwriting_crosscheck = serializers.BooleanField(required=False)
    handwriting_model = serializers.RegexField(r"^[A-Za-z0-9._-]{1,60}$", required=False)
    handwriting_check_model = serializers.RegexField(r"^[A-Za-z0-9._-]{1,60}$", required=False)


def settings_payload(row: OcrSettings | None) -> dict:
    env = services.env_defaults()
    return {
        "engine": row.engine if row else OcrSettings.OCR_SPACE,
        "auto_fallback": row.auto_fallback if row else True,
        "has_google_vision_key": bool(row and row.google_vision_key_enc)
        or bool(env["google_vision_key"]),
        "has_ocr_space_key": bool(row and row.ocr_space_key_enc) or bool(env["ocr_space_key"]),
        "has_gemini_key": bool(row and row.gemini_key_enc)
        or bool(getattr(settings, "OCR_GEMINI_KEY", "")),
        "handwriting_enabled": row.handwriting_enabled if row else True,
        "handwriting_crosscheck": row.handwriting_crosscheck if row else False,
        "handwriting_model": row.handwriting_model if row else handwriting.DEFAULT_MODEL,
        "handwriting_check_model": (
            row.handwriting_check_model if row else handwriting.DEFAULT_CHECK_MODEL
        ),
        "google_used": services.google_used_this_month(),
        "google_limit": services.google_limit(),
        "tesseract_available": engines.Tesseract().available(),
        "storage_configured": storage.configured(),
        "engines": [{"code": c, "label": label} for c, label in OcrSettings.ENGINES],
    }


class SettingsView(APIView):
    """Настройки распознавания: GET (без ключей), PUT (пустой ключ - без изменения)."""

    def get_permissions(self):
        code = "ocr.view" if self.request.method == "GET" else "ocr.manage"
        return [ModuleRequired("ocr")(), permission_required(code)()]

    def get(self, request):
        return Response(settings_payload(OcrSettings.objects.first()))

    def put(self, request):
        ser = SettingsSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        row = OcrSettings.objects.first() or OcrSettings()
        if "engine" in data:
            row.engine = data["engine"]
        if "auto_fallback" in data:
            row.auto_fallback = data["auto_fallback"]
        if key := data.get("google_vision_key"):
            row.google_vision_key_enc = crypto.encrypt(key)
        if key := data.get("ocr_space_key"):
            row.ocr_space_key_enc = crypto.encrypt(key)
        if key := data.get("gemini_key"):
            row.gemini_key_enc = crypto.encrypt(key)
        for name in (
            "handwriting_enabled", "handwriting_crosscheck",
            "handwriting_model", "handwriting_check_model",
        ):  # fmt: skip
            if name in data:
                setattr(row, name, data[name])
        row.save()
        return Response(settings_payload(row))


class SettingsTestView(APIView):
    """Проверка движков с ключом: каждый отвечает на пробную картинку (ключи наружу не уходят)."""

    def get_permissions(self):
        return [ModuleRequired("ocr")(), permission_required("ocr.manage")()]

    def post(self, request):
        config = services.config_for_company()
        names = [n for n in engines.ENGINES if engines.make(n, config).available()]

        def check(name):
            error = engines.check_engine(name, config)
            return name, {"ok": error == "", "error": error}

        with ThreadPoolExecutor(max_workers=max(1, len(names))) as pool:
            results = dict(pool.map(check, names)) if names else {}
        return Response({"results": results})


class CronPurgeView(APIView):
    """Ежедневная очистка: удаляет фото документов старше срока архива (180 дней). Вызывается
    планировщиком Vercel с заголовком Authorization: Bearer <CRON_SECRET>; без секрета закрыт."""

    authentication_classes: list = []
    permission_classes: list = []

    def get(self, request):
        from apps.core.models import Company
        from apps.core.tenancy import tenant_context

        secret = getattr(settings, "CRON_SECRET", "")
        given = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        if not secret or not hmac.compare_digest(given.encode(), secret.encode()):
            return Response({"detail": "Нет доступа"}, status=status.HTTP_403_FORBIDDEN)
        total = 0
        for company_id in Company.objects.values_list("id", flat=True):
            with tenant_context(company_id):
                total += services.purge_old_files()
        return Response({"purged": total})
