from django.db import transaction
from django.db.models import Count
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired, effective_modules
from apps.core.api_permissions import permission_required
from apps.core.handbooks.models import HandbookValue
from apps.core.visibility import restrict
from apps.drivers.mobile import _own_trip, current_driver, driver_permissions
from apps.finance import periods
from apps.forwarding.trips.plan import trip_routes
from apps.ocr import services as ocr_services
from apps.ocr.api import UploadThrottle
from apps.ocr.models import OcrDocType, OcrFile, ScannedDocument

from . import accounting, cash, moves, services, sheet, trip_data
from .models import DriverAdvance, ReportingSettings, ReportLine, TripReport


def _handbook_options(code: str) -> list[dict]:
    return [
        {"code": v.code, "name": v.name}
        for v in HandbookValue.objects.filter(handbook__code=code, is_active=True).order_by(
            "order", "name"
        )
    ]


def _totals(report: TripReport, *, per_diem=True, skip=()) -> dict:
    out: dict[str, float] = {}
    liters = 0.0
    for line in report.lines.all():
        if line.pk in skip:
            continue
        if line.liters:
            liters += float(line.liters)
        if not line.amount or (not per_diem and line.source == ReportLine.PERDIEM):
            continue
        out[line.currency.code] = out.get(line.currency.code, 0) + float(line.amount)
    return {"by_currency": out, "liters": liters}


def documents_of(reports) -> dict[int, list[dict]]:
    """Документы нескольких отчётов разом: {отчёт: [документ]}."""
    names = ocr_services.doc_type_names()
    docs = list(
        ScannedDocument.objects.filter(
            trip_report__in=reports, removed_from_report_at__isnull=True
        ).order_by("created_at", "id")
    )
    with_db = set(OcrFile.objects.filter(document__in=docs).values_list("document_id", flat=True))
    out: dict[int, list[dict]] = {}
    for d in docs:
        out.setdefault(d.trip_report_id, []).append(_document_json(d, names, with_db))
    return out


def _document_json(d, names, with_db) -> dict:
    return {
        "id": d.pk, "doc_type": d.doc_type, "doc_type_name": names.get(d.doc_type, d.doc_type),
        "status": d.status, "error": d.error, "created_at": d.created_at,
        "has_file": bool(d.file_key) or d.pk in with_db,
        "flags_count": len((d.sheet or {}).get("flags") or {}),
    }  # fmt: skip


def documents_json(report: TripReport) -> list[dict]:
    return documents_of([report]).get(report.pk, [])


def report_json(report: TripReport, *, detail=True) -> dict:
    trip = report.trip
    base = {
        "id": report.pk, "status": report.status, "trip_id": trip.pk, "trip_number": trip.number,
        "driver_name": report.driver.full_name if report.driver_id else "",
        "vehicle_plate": trip.vehicle.plate if trip.vehicle_id else trip.vehicle_plate,
        "submitted_at": report.submitted_at, "reviewed_at": report.reviewed_at,
        "review_note": report.review_note, "totals": _totals(report),
        "archived": report.archived_at is not None,
        "updated_at": report.updated_at, "returns_count": report.returns_count,
        "reviewed_by_name": (
            (report.reviewed_by.full_name or report.reviewed_by.email or "")
            if report.reviewed_by_id else ""
        ),
        # замечания сверки на момент сдачи: warning - проверить обязательно, info - к сведению
        "warnings": sum(1 for c in report.checks or [] if c.get("level") == "warning" and not c.get("resolved")),
        "notes": sum(1 for c in report.checks or [] if c.get("level") != "warning"),
    }  # fmt: skip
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
                for a in DriverAdvance.objects.filter(
                    trip=trip, purpose=DriverAdvance.SALARY
                ).select_related("driver", "currency")
            ],
            cash_entries=[
                cash.entry_json(e) for e in cash.entries_of(report) if e.kind not in cash.LEFT_KINDS
            ],
            moves=[
                *(moves.issued_json(a) for a in moves.issued_of(report)),
                *(moves.move_json(m) for m in moves.moves_of(report)),
            ],
            trip_data=report.trip_data or {},
            days=trip_data.days_of(report),
            money=cash.money_rows(report),
            lines=[
                services.line_json(x) for x in report.lines.select_related("category", "currency")
            ],
        )
    return base


# --- водитель ---


def driver_json(report: TripReport) -> dict:
    """Отчёт для приложения водителя: замечания сверки, авансы, недостачи и долг компании перед
    ним видит только офис."""
    out = report_json(report)
    office = set(report.cash_entries.filter(line__isnull=False).values_list("line_id", flat=True))
    out["lines"] = [
        x for x in out["lines"] if x["source"] != ReportLine.PERDIEM and x["id"] not in office
    ]  # строку «расход без чека» записал офис
    out["trip_data"] = {k: v for k, v in out["trip_data"].items() if k != "received"}
    return {
        **out, "checks": [], "advances": [], "cash_entries": [], "money": [],
        "totals": _totals(report, per_diem=False, skip=office), "warnings": 0, "notes": 0,
    }  # fmt: skip


def frequent_notes(driver) -> list[str]:
    """Слова, которыми водитель чаще всего подписывает расходы, - кнопки быстрого ввода."""
    rows = (
        ReportLine.objects.filter(
            report__driver=driver, kind=ReportLine.EXPENSE, source=ReportLine.MANUAL
        )
        .exclude(note="").exclude(cash_entry__isnull=False)
        .values_list("note").annotate(n=Count("id")).order_by("-n", "note")[:8]
    )  # fmt: skip
    return [note for note, _ in rows if len(note) <= 40]


def form_json(report: TripReport, driver) -> dict:
    from apps.drivers.mobile import refrigerated_units

    cfg = ReportingSettings.objects.first() or ReportingSettings.objects.create()
    main = [str(x) for x in cfg.main_expenses or []]
    seen, chips = set(), []
    for note in [*frequent_notes(driver), *main]:
        if note.lower() not in seen:
            seen.add(note.lower())
            chips.append(note)
    start, end = trip_data.period(report)
    last = report.lines.filter(source=ReportLine.MANUAL).order_by("-id").select_related("currency").first()
    return {
        "chips": chips[:14],
        "countries": [{"code": c["code"], "name": c["name"]} for c in cfg.countries or []],
        "reefer": bool(refrigerated_units(report.trip)),
        "last_currency": last.currency.code if last else "",
        "departed_on": start.isoformat() if start else None,
        "arrived_on": end.isoformat() if end else None,
        "started": bool(start), "completed": report.trip.status.code in ("COMPLETED", "CANCELLED"),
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
        moves.claim_carry(trip.driver_id)
        return Response(
            {
                "form": form_json(report, current_driver(request)),
                "fields": [services.field_json(f) for f in services.active_fields()],
                "categories": _handbook_options("expense_category"),
                "currencies": _handbook_options("currency"),
                "report": driver_json(report),
            }
        )

    def _save(self, report, request) -> None:
        services.save_draft(
            report, values=request.data.get("values"), lines=request.data.get("lines"),
            known_docs=request.data.get("known_docs"), moves=request.data.get("moves"),
            data=request.data.get("trip_data"),
        )  # fmt: skip

    def put(self, request, pk):
        trip, report = self._report(request, pk)
        self._save(report, request)
        return Response(driver_json(report))


class DriverReportSubmitView(DriverReportView):
    def post(self, request, pk):
        trip, report = self._report(request, pk)
        seen = request.data.get("returns")
        if isinstance(seen, int) and report.returns_count > seen:
            # телефон досылает черновик, записанный до возврата: он бы встал на проверку без правок
            raise ValidationError({"detail": "Отчёт вернули на исправление. Откройте его и сдайте снова"})
        if {"values", "lines", "moves", "trip_data"} & set(request.data):
            self._save(report, request)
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


class ChatThrottle(UserRateThrottle):
    scope = "driver_chat"


class DriverReportChatView(DriverReportView):
    """POST - фраза водителя (text или audio) -> проверенные записи. В отчёт ничего не пишет:
    сохраняет телефон обычным черновиком, после того как водитель их увидел."""

    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def get_throttles(self):
        return [ChatThrottle()] if self.request.method == "POST" else []

    def post(self, request, pk):
        from . import chat

        trip = _own_trip(request, pk)
        driver = current_driver(request)
        report = services.get_or_create_report(trip, driver)
        _editable(report)
        audio = request.FILES.get("audio")
        if audio is not None and audio.size > chat.MAX_AUDIO:
            raise ValidationError({"audio": "Запись слишком длинная: говорите до минуты"})
        return Response(chat.answer(
            report, form_json(report, driver), text=request.data.get("text"),
            audio=audio.read() if audio else b"", history=request.data.get("history"),
            country=request.data.get("country"), currency=request.data.get("currency"),
        ))  # fmt: skip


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


def _office_report(request, pk) -> TripReport:
    qs = TripReport.objects.select_related("trip", "driver")
    return get_object_or_404(restrict(qs, request.membership), pk=pk)


MONEY_CHECKS = {
    "cash", "double_salary", "days", "per_diem", "move_currency", "previous",
    "cash_debt", "cash_empty", "cash_unreceived", "cash_remaining",
}  # fmt: skip


def _sees_money(request) -> bool:
    return bool({"finance.view", "ocr.update"} & set(periods.request_perms(request)))


def _office_json(request, report: TripReport, *, detail=True) -> dict:
    """Отчёт для офиса. Выданные деньги, авансы и сверку наличных видят проверяющий отчёты и тот,
    кто видит финансы; остальным (механику) - рейс, пробег и документы."""
    out = report_json(report, detail=detail)
    if _sees_money(request):
        return out
    hidden = {"advances": [], "cash_entries": [], "moves": [], "money": []}
    seen = [c for c in report.checks or [] if c.get("code") not in MONEY_CHECKS]
    out["warnings"] = sum(1 for c in seen if c.get("level") == "warning" and not c.get("resolved"))
    out["notes"] = sum(1 for c in seen if c.get("level") != "warning")
    if detail:
        out["trip_data"] = {k: v for k, v in out["trip_data"].items() if k != "received"}
        out.update(hidden)
    return out


class ReportListView(OfficeBase):
    def get(self, request):
        qs = restrict(
            TripReport.objects.select_related("trip", "driver", "trip__vehicle", "reviewed_by"),
            request.membership,
        )
        status = request.query_params.get("status")
        if status:
            if status not in {s for s, _ in TripReport.STATUSES}:
                raise ValidationError({"status": "Неизвестный статус"})
            qs = qs.filter(status=status)
        else:
            qs = qs.exclude(status=TripReport.DRAFT)
        if trip := request.query_params.get("trip"):
            if not trip.isdigit():
                raise ValidationError({"trip": "Неверный номер рейса"})
            qs = qs.filter(trip_id=request.query_params["trip"])
        else:  # архив - отдельным списком; отчёт конкретного рейса находим и там
            qs = qs.filter(archived_at__isnull=request.query_params.get("archived") != "1")
        # ждущие решения - целиком (спрятать нельзя: не попадут в расчёт), остальные - частями
        open_statuses = [TripReport.SUBMITTED, TripReport.REJECTED]
        qs = qs.prefetch_related("lines__currency").order_by("-submitted_at", "-id")
        closed = qs.exclude(status__in=open_statuses)
        rows = [*qs.filter(status__in=open_statuses), *closed[: self._limit(request)]]
        counts = dict(
            restrict(TripReport.objects.exclude(status=TripReport.DRAFT), request.membership)
            .values_list("status")
            .annotate(n=Count("id"))
        )
        out = [_office_json(request, r, detail=False) for r in rows]
        routes = trip_routes({r.trip_id for r in rows})
        docs = documents_of(rows)  # вложения в строке списка: метки и просмотр
        for row in out:
            row["route"] = routes.get(row["trip_id"], "")
            row["documents"] = docs.get(row["id"], [])
        return Response({"results": out, "counts": counts, "closed_total": closed.count()})

    @staticmethod
    def _limit(request) -> int:
        raw = request.query_params.get("limit") or "50"
        if not raw.isdigit() or not 1 <= int(raw) <= 1000:
            raise ValidationError({"limit": "Число от 1 до 1000"})
        return int(raw)


class ReportDetailView(OfficeBase):
    def get(self, request, pk):
        report = _office_report(request, pk)
        body = _office_json(request, report)
        if report.status != TripReport.ACCEPTED:  # офис видит сверку по текущим данным
            body["checks"] = services.checks_for_office(report)
        if not _sees_money(request):
            body["checks"] = [c for c in body["checks"] if c.get("code") not in MONEY_CHECKS]
        body["salary"] = _salary(request, report)
        return Response(body)


def _salary(request, report: TripReport) -> dict | None:
    """Зарплата за рейс и что к ней добавит этот отчёт; только тем, кто видит финансы."""
    if "finance" not in effective_modules(request) or "finance.view" not in periods.request_perms(request):
        return None
    from . import payroll

    return payroll.trip_preview(report)


class ReportFixView(OfficeBase):
    """Офис правит замечание сверки: значение шапки/строки, удаление строки или «принять как есть»."""

    write = True

    def post(self, request, pk):
        report = _office_report(request, pk)
        services.apply_fix(report, request.data, request.user)
        body = report_json(report)
        body["checks"] = services.checks_for_office(report)
        body["salary"] = _salary(request, report)
        return Response(body)


class ReportReviewView(OfficeBase):
    write = True

    def post(self, request, pk):
        report = _office_report(request, pk)
        decision = request.data.get("decision")
        if decision not in ("accept", "reject"):
            raise ValidationError({"decision": "accept или reject"})
        transfer = decision == "accept" and request.data.get("transfer") in (True, "true", 1, "1")
        perms = periods.request_perms(request)
        if transfer and (
            "finance" not in effective_modules(request) or "finance.create" not in perms
        ):
            raise PermissionDenied("Нет права вносить расходы: примите отчёт без переноса")
        with transaction.atomic():
            services.review(
                report,
                accept=decision == "accept",
                user=request.user,
                note=request.data.get("note", ""),
                leave=request.data.get("leave"),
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


class ReportArchiveView(OfficeBase):
    """Принятый отчёт - в архив и обратно: {archived: bool}. Деньги и зарплата не меняются."""

    write = True

    def post(self, request, pk):
        report = _office_report(request, pk)
        archived = request.data.get("archived")
        if not isinstance(archived, bool):
            raise ValidationError({"archived": "true или false"})
        if archived and report.status != TripReport.ACCEPTED:
            raise ValidationError({"archived": "В архив уходят только принятые отчёты"})
        report.archived_at = timezone.now() if archived else None
        report.save(update_fields=["archived_at"])
        return Response(report_json(report, detail=False))


class ReportToExpensesView(OfficeBase):
    write = True

    def post(self, request, pk):
        if "finance" not in effective_modules(request):
            raise ValidationError({"detail": "Модуль финансов не подключён"})
        perms = periods.request_perms(request)
        if "finance.create" not in perms:
            raise PermissionDenied("Нет права вносить расходы")
        report = _office_report(request, pk)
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
