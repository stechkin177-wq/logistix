from django.db.models import Count
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired, company_enabled_modules
from apps.core.api_permissions import permission_required
from apps.core.handbooks.models import HandbookValue
from apps.drivers.mobile import _own_trip, current_driver, driver_permissions
from apps.finance import periods

from . import services
from .models import TripReport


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


def report_json(report: TripReport, *, detail=True) -> dict:
    trip = report.trip
    base = {
        "id": report.pk, "status": report.status, "trip_id": trip.pk, "trip_number": trip.number,
        "driver_name": report.driver.full_name if report.driver_id else "",
        "vehicle_plate": trip.vehicle.plate if trip.vehicle_id else trip.vehicle_plate,
        "submitted_at": report.submitted_at, "reviewed_at": report.reviewed_at,
        "review_note": report.review_note, "totals": _totals(report),
        "updated_at": report.updated_at,
    }  # fmt: skip
    if detail:
        schema = report.schema or [f.as_schema() for f in services.active_fields()]
        base.update(
            values=report.values or {},
            schema=schema,
            lines=[
                services.line_json(x) for x in report.lines.select_related("category", "currency")
            ],
        )
    return base


# --- водитель ---


class DriverReportView(APIView):
    """Форма отчёта по своему рейсу: GET - форма и текущий отчёт, PUT - сохранить черновик."""

    def get_permissions(self):
        return driver_permissions()

    def _report(self, request, pk):
        trip = _own_trip(request, pk)
        return trip, services.get_or_create_report(trip, current_driver(request))

    def get(self, request, pk):
        trip, report = self._report(request, pk)
        return Response(
            {
                "fields": [services.field_json(f) for f in services.active_fields()],
                "categories": _handbook_options("expense_category"),
                "currencies": _handbook_options("currency"),
                "report": report_json(report),
            }
        )

    def put(self, request, pk):
        trip, report = self._report(request, pk)
        services.save_draft(
            report, values=request.data.get("values"), lines=request.data.get("lines")
        )
        return Response(report_json(report))


class DriverReportSubmitView(DriverReportView):
    def post(self, request, pk):
        trip, report = self._report(request, pk)
        if "values" in request.data or "lines" in request.data:
            services.save_draft(
                report, values=request.data.get("values"), lines=request.data.get("lines")
            )
        services.submit(report)
        from apps.notifications import services as ns

        ns.notify(
            "trip_report.submitted", ns.office_users("ocr.update"),
            {"number": trip.number, "driver": report.driver.full_name if report.driver_id else ""},
            link="/reports", actor=request.user,
        )  # fmt: skip
        return Response(report_json(report))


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
        qs = TripReport.objects.select_related("trip", "driver", "trip__vehicle")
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
        return Response(report_json(report))


class ReportReviewView(OfficeBase):
    write = True

    def post(self, request, pk):
        report = get_object_or_404(TripReport.objects.select_related("trip", "driver"), pk=pk)
        decision = request.data.get("decision")
        if decision not in ("accept", "reject"):
            raise ValidationError({"decision": "accept или reject"})
        services.review(
            report,
            accept=decision == "accept",
            user=request.user,
            note=request.data.get("note", ""),
        )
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
        return Response(report_json(report))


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
