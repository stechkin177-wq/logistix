from django.db import transaction
from django.db.models import Count
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired, company_enabled_modules
from apps.core.api_permissions import permission_required
from apps.core.handbooks.models import HandbookValue
from apps.drivers.mobile import _own_trip, current_driver, driver_permissions
from apps.finance import periods
from apps.ocr import services as ocr_services
from apps.ocr.api import UploadThrottle
from apps.ocr.models import OcrDocType, OcrFile, ScannedDocument

from . import accounting, cash, services, sheet
from .models import DriverAdvance, TripReport


def _handbook_options(code: str) -> list[dict]:
    return [
        {"code": v.code, "name": v.name}
        for v in HandbookValue.objects.filter(handbook__code=code, is_active=True).order_by(
            "order", "name"
        )
    ]


def _totals(report: TripReport) -> dict:
    out: dict[str, float] = {}
    liters = 0.0
    for line in report.lines.all():
        out[line.currency.code] = out.get(line.currency.code, 0) + float(line.amount)
        if line.liters:
            liters += float(line.liters)
    return {"by_currency": out, "liters": liters}


def documents_json(report: TripReport) -> list[dict]:
    names = ocr_services.doc_type_names()
    docs = list(sheet.active_documents(report))
    with_db = set(
        OcrFile.objects.filter(document__in=docs).values_list("document_id", flat=True)
    )
    return [
        {
            "id": d.pk, "doc_type": d.doc_type, "doc_type_name": names.get(d.doc_type, d.doc_type),
            "status": d.status, "error": d.error, "created_at": d.created_at,
            "has_file": bool(d.file_key) or d.pk in with_db,
            "flags_count": len((d.sheet or {}).get("flags") or {}),
        }  # fmt: skip
        for d in docs
    ]


def report_json(report: TripReport, *, detail=True) -> dict:
    trip = report.trip
    base = {
        "id": report.pk, "status": report.status, "trip_id": trip.pk, "trip_number": trip.number,
        "driver_name": report.driver.full_name if report.driver_id else "",
        "vehicle_plate": trip.vehicle.plate if trip.vehicle_id else trip.vehicle_plate,
        "submitted_at": report.submitted_at, "reviewed_at": report.reviewed_at,
        "review_note": report.review_note, "totals": _totals(report),
        "updated_at": report.updated_at, "returns_count": report.returns_count,
        "reviewed_by_name": (report.reviewed_by.full_name or report.reviewed_by.email or "") if report.reviewed_by_id else "",
        # замечания сверки на момент сдачи: warning - проверить обязательно, info - к сведению
        "warnings": sum(1 for c in report.checks or [] if c.get("level") == "warning" and not c.get("resolved")),
        "notes": sum(1 for c in report.checks or [] if c.get("level") != "warning"),
    }  # fmt: skip
    if not detail:
        base["documents"] = documents_json(report)  # вложения в строке списка: метки и просмотр
    if detail:
        schema = report.schema or [f.as_schema() for f in services.active_fields()]
        base.update(
            values=report.values or {},
            schema=schema,
            documents=documents_json(report),
            sheet_header=report.sheet_header or {},
            checks=report.checks or [],
            advances=[
                accounting.advance_json(a)
                for a in DriverAdvance.objects.filter(trip=trip).select_related("driver", "currency")
            ],
            cash_entries=[cash.entry_json(e) for e in cash.entries_of(report)],
            lines=[
                services.line_json(x) for x in report.lines.select_related("category", "currency")
            ],
        )
    return base


# --- водитель ---


def driver_json(report: TripReport) -> dict:
    """Отчёт для приложения водителя: замечания сверки, авансы, недостачи и долг компании перед
    ним видит только офис."""
    return {
        **report_json(report), "checks": [], "advances": [], "cash_entries": [],
        "warnings": 0, "notes": 0,
    }  # fmt: skip


class DriverReportView(APIView):
    """Форма отчёта по своему рейсу: GET - форма и текущий отчёт, PUT - сохранить черновик."""

    def get_permissions(self):
        return driver_permissions()

    def _report(self, request, pk):
        trip = _own_trip(request, pk)
        report = services.get_or_create_report(trip, current_driver(request))
        if request.method != "GET":
            # запись в отчёт - по очереди: повтор загрузки из офлайн-очереди ждёт первую (чтение
            # листа идёт до минуты) и видит её client_id; сдача ждёт загрузку, что уже идёт
            report = TripReport.objects.select_for_update().get(pk=report.pk)
        return trip, report

    def get(self, request, pk):
        trip, report = self._report(request, pk)
        return Response(
            {
                "fields": [services.field_json(f) for f in services.active_fields()],
                "categories": _handbook_options("expense_category"),
                "currencies": _handbook_options("currency"),
                "report": driver_json(report),
            }
        )

    def put(self, request, pk):
        trip, report = self._report(request, pk)
        services.save_draft(
            report, values=request.data.get("values"), lines=request.data.get("lines"),
            known_docs=request.data.get("known_docs"),
        )
        return Response(driver_json(report))


class DriverReportSubmitView(DriverReportView):
    def post(self, request, pk):
        trip, report = self._report(request, pk)
        if "values" in request.data or "lines" in request.data:
            services.save_draft(
                report, values=request.data.get("values"), lines=request.data.get("lines"),
            known_docs=request.data.get("known_docs"),
            )
        services.submit(report)
        from apps.notifications import services as ns

        if services.auto_accept(report, company=request.membership.company):
            return Response(driver_json(report))
        ns.notify(
            "trip_report.submitted", ns.office_users("ocr.update"),
            {"number": trip.number, "driver": report.driver.full_name if report.driver_id else ""},
            link="/reports", actor=request.user,
        )  # fmt: skip
        return Response(driver_json(report))


def _editable(report: TripReport) -> None:
    if report.status not in services.EDITABLE:
        raise ValidationError({"detail": "Отчёт уже отправлен на проверку"})


class DriverReportDocumentsView(DriverReportView):
    """POST multipart (file, doc_type, client_id?) - фото листа или чека в отчёт по рейсу.
    Лист читается сразу: его строки и шапка появляются в отчёте с подсветкой сомнительного."""

    parser_classes = [MultiPartParser, FormParser]

    def get_permissions(self):
        from apps.drivers.mobile import report_permissions

        return report_permissions()

    def get_throttles(self):
        return [UploadThrottle()]

    def post(self, request, pk):
        from apps.drivers.mobile import _route_of

        trip, report = self._report(request, pk)
        client_id = str(request.data.get("client_id") or "")[:40]
        if client_id and report.documents.filter(client_id=client_id).exists():
            return Response(driver_json(report), status=200)  # повтор из офлайн-очереди
        _editable(report)
        upload = request.FILES.get("file")
        data, content_type = ocr_services.read_upload(upload)
        doc_type = request.data.get("doc_type") or "other"
        kind = ocr_services.doc_type_or_none(doc_type, for_driver=True)
        if kind is None:
            raise ValidationError({"doc_type": "Недопустимый тип документа"})
        doc = ocr_services.scan(
            data, content_type, upload.name or "", doc_type, request.user,
            driver=report.driver, trip=trip, source=ScannedDocument.DRIVER_APP,
            vehicle=trip.vehicle, route=_route_of(trip), trip_report=report,
            client_id=client_id,
        )  # fmt: skip
        if kind.handler == OcrDocType.SHEET and doc.status == ScannedDocument.DONE:
            sheet.attach_sheet(report, doc)
        return Response(driver_json(report), status=201)


class DriverReportDocumentView(DriverReportDocumentsView):
    """DELETE - убрать фото из отчёта (пересъёмка): строки листа исчезают, ручные остаются,
    документ у офиса сохраняется."""

    def get_throttles(self):
        return []

    def delete(self, request, pk, doc_id):
        trip, report = self._report(request, pk)
        doc = sheet.active_documents(report).filter(pk=doc_id).first()
        if doc is None:
            raise NotFound()
        _editable(report)
        sheet.detach_doc(report, doc)
        return Response(driver_json(report))


# --- офис ---


class OfficeBase(APIView):
    write = False

    def get_permissions(self):
        return [
            ModuleRequired("drivers")(),
            permission_required("ocr.update" if self.write else "ocr.view")(),
        ]


class ReportListView(OfficeBase):
    def get(self, request):
        qs = TripReport.objects.select_related("trip", "driver", "trip__vehicle", "reviewed_by")
        status = request.query_params.get("status")
        if status:
            if status not in {s for s, _ in TripReport.STATUSES}:
                raise ValidationError({"status": "Неизвестный статус"})
            qs = qs.filter(status=status)
        else:
            qs = qs.exclude(status=TripReport.DRAFT)
        if request.query_params.get("trip"):
            qs = qs.filter(trip_id=request.query_params["trip"])
        rows = qs.order_by("-submitted_at", "-id")[:200]
        counts = dict(
            TripReport.objects.exclude(status=TripReport.DRAFT)
            .values_list("status")
            .annotate(n=Count("id"))
        )
        return Response({"results": [report_json(r, detail=False) for r in rows], "counts": counts})


class ReportDetailView(OfficeBase):
    def get(self, request, pk):
        report = get_object_or_404(TripReport.objects.select_related("trip", "driver"), pk=pk)
        body = report_json(report)
        if report.status != TripReport.ACCEPTED:  # офис видит сверку по текущим данным
            body["checks"] = services.checks_for_office(report)
        return Response(body)


class ReportFixView(OfficeBase):
    """Офис правит замечание сверки: значение шапки/строки, удаление строки или «принять как есть»."""

    write = True

    def post(self, request, pk):
        report = get_object_or_404(TripReport.objects.select_related("trip", "driver"), pk=pk)
        services.apply_fix(report, request.data, request.user)
        body = report_json(report)
        body["checks"] = services.checks_for_office(report)
        return Response(body)


class ReportReviewView(OfficeBase):
    write = True

    def post(self, request, pk):
        report = get_object_or_404(TripReport.objects.select_related("trip", "driver"), pk=pk)
        decision = request.data.get("decision")
        if decision not in ("accept", "reject"):
            raise ValidationError({"decision": "accept или reject"})
        transfer = decision == "accept" and request.data.get("transfer") in (True, "true", 1, "1")
        perms = periods.request_perms(request)
        if transfer and (
            "finance" not in company_enabled_modules(request) or "finance.create" not in perms
        ):
            raise PermissionDenied("Нет права вносить расходы: примите отчёт без переноса")
        with transaction.atomic():
            services.review(
                report,
                accept=decision == "accept",
                user=request.user,
                note=request.data.get("note", ""),
            )
            # «Принять» в один шаг: расходы рейса создаются сразу (единственный путь в учёт)
            created = services.transfer_to_expenses(
                report, company=request.membership.company, user=request.user, perms=perms
            ) if transfer else []  # fmt: skip
        if report.driver_id and report.driver.user_id:
            from apps.notifications import services as ns

            ns.notify(
                "trip_report.reviewed", [report.driver.user],
                {
                    "number": report.trip.number,
                    "result": "принят" if decision == "accept" else "возвращён",
                    "note": report.review_note,
                },
                link=f"/driver/trips/{report.trip_id}/report", actor=request.user,
            )  # fmt: skip
        return Response({**report_json(report), "created": created})


class ReportToExpensesView(OfficeBase):
    write = True

    def post(self, request, pk):
        if "finance" not in company_enabled_modules(request):
            raise ValidationError({"detail": "Модуль финансов не подключён"})
        perms = periods.request_perms(request)
        if "finance.create" not in perms:
            raise PermissionDenied("Нет права вносить расходы")
        report = get_object_or_404(TripReport.objects.select_related("trip", "driver"), pk=pk)
        created = services.transfer_to_expenses(
            report, company=request.membership.company, user=request.user, perms=perms
        )
        return Response({"created": created, "report": report_json(report)})


class ReportFormView(OfficeBase):
    """Конструктор формы отчёта: GET - поля (в т.ч. отключённые), PUT - сохранить весь список."""

    def get_permissions(self):
        self.write = self.request.method == "PUT"
        return super().get_permissions()

    def get(self, request):
        return Response({"fields": [services.field_json(f) for f in services.ensure_fields()]})

    def put(self, request):
        rows = services.save_fields(request.data.get("fields"))
        return Response({"fields": [services.field_json(f) for f in rows]})
