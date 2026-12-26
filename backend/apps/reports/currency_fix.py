"""Валюта строк в уже принятых отчётах: список сомнительных и исправление по решению офиса.

Сам список ничего не меняет. Исправление меняет валюту строки отчёта и, если строка в учёте,
аннулирует её расход и создаёт такой же в верной валюте (сумма, дата, статья и доли прежние)."""

from collections import defaultdict

from django.db import transaction
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.core.handbooks.models import HandbookValue

from . import cash, checks, history, services
from .api import OfficeBase
from .models import ReportLine, TripReport
from .sheet import expected_lines

REASON = "Исправлена валюта строки отчёта"


def _reports(ids=None):
    qs = TripReport.objects.filter(status=TripReport.ACCEPTED)
    if ids is not None:
        qs = qs.filter(pk__in=ids)
    return (
        qs.select_related("trip", "driver")
        .prefetch_related("lines__currency", "lines__category", "lines__expense", "documents")
        .order_by("-submitted_at", "-id")
    )


def doubtful(ids=None) -> list[dict]:
    """[{report, line, reason, options}] - где лист или цена литра говорят о другой валюте.
    Решённое офисом («оставить как есть») и расходы, аннулированные руками, не показываются."""
    out = []
    for report in _reports(ids):
        expected = {
            (doc.pk, item["key"]): item
            for doc in report.documents.all() if doc.removed_from_report_at is None
            for item in expected_lines(doc)
        }  # fmt: skip
        done = set(report.resolved or [])
        for d in checks.currency_doubts(report, list(report.lines.all()), expected):
            line = d["line"]
            if not d["sure"] or f"currency:{line.pk}" in done:
                continue
            if line.expense_id and line.expense.status != "active":
                continue
            out.append({"report": report, **d})
    return out


def row_json(d: dict) -> dict:
    report, line = d["report"], d["line"]
    return {
        "line": line.pk, "report": report.pk, "trip_number": report.trip.number,
        "driver_name": report.driver.full_name if report.driver_id else "",
        "title": line.note or line.category.name, "date": line.spent_on.isoformat(),
        "amount": str(line.amount), "currency": line.currency.code,
        "options": [c for c in d["options"] if c != line.currency.code],
        "reason": d["reason"], "booked": line.expense_id is not None,
    }  # fmt: skip


def _replace_expense(line: ReportLine, currency, *, company, user, perms) -> None:
    from apps.finance import expenses, periods

    old = line.expense
    shares = expenses.alloc_state(old)
    expenses.void_expense(
        old, user=user, reason=REASON, can_adjust=periods.ADJUST_PERMISSION in perms
    )
    line.expense = expenses.create_expense(
        company, title=old.title, category=old.category, amount=old.amount, currency=currency,
        expense_date=old.expense_date, user=user, perms=perms, adjust_reason=REASON,
        trip=old.trip, carrier=old.carrier, allocations=shares or None,
        requires_full_allocation=old.requires_full_allocation,
    )  # fmt: skip


def _recount_cash(report: TripReport) -> bool:
    """Наличные отчёта по новым валютам. Обмен, найденный системой, ищется заново. Решения людей
    (недостача, касса...) не трогаем: если с ними больше не сходится - отчёт снова на проверку."""
    report.cash_entries.filter(auto=True).delete()
    cash.auto_match(report)
    report.checks = services.checks_for_office(report)
    codes = ("cash_remaining", "cash_empty", "cash_unreceived")
    open_ = any(c["code"] in codes and not c["resolved"] for c in report.checks)
    by_hand = report.cash_entries.filter(auto=False).exclude(kind__in=cash.LEFT_KINDS)
    back = open_ and by_hand.exists()
    if not back:  # долг водителю - по новым суммам; куда ушёл остаток, офис уже решил
        cash.settle(report, cash.decided(report), only_decided=True)
        report.checks = services.checks_for_office(report)
    if back:
        report.status = TripReport.SUBMITTED
        report.archived_at = None  # снова ждёт решения: из архива возвращается в список
    report.save()
    return back


def apply(items, *, company, user, perms) -> dict:
    """items: [{line, currency}]; currency = прежняя валюта - «оставить как есть»."""
    if not isinstance(items, list) or not items or len(items) > 500:
        raise ValidationError({"items": "Выберите строки"})
    wanted = {}
    for x in items:
        if not isinstance(x, dict) or not str(x.get("line") or "").isdigit():
            raise ValidationError({"items": "Неверный запрос"})
        wanted[int(x["line"])] = str(x.get("currency") or "")
    currencies = {
        v.code: v for v in HandbookValue.objects.filter(handbook__code="currency", is_active=True)
    }
    if any(code not in currencies for code in wanted.values()):
        raise ValidationError({"items": "Выберите валюту"})
    by_report = defaultdict(list)
    ids = set(ReportLine.objects.filter(pk__in=wanted).values_list("report_id", flat=True))
    for d in doubtful(ids):
        if d["line"].pk in wanted:
            by_report[d["report"].pk].append(d["line"].pk)
    fixed, returned, errors = 0, [], []
    for report_id, lines in by_report.items():
        try:
            with transaction.atomic():
                count, back = _apply_report(
                    report_id, {pk: currencies[wanted[pk]] for pk in lines},
                    company=company, user=user, perms=perms,
                )  # fmt: skip
        except _finance_error() as exc:  # закрытый период и т.п.: остальные отчёты исправляются
            number = TripReport.objects.get(pk=report_id).trip.number
            errors.append({"trip_number": number, "detail": str(exc)})
            continue
        fixed += count
        if back:
            returned.append(back)
    return {"fixed": fixed, "returned": returned, "errors": errors}


def _finance_error():
    from apps.finance.errors import FinanceError

    return FinanceError


def _apply_report(report_id, wanted: dict, *, company, user, perms):
    report = TripReport.objects.select_for_update().get(pk=report_id)
    if report.status != TripReport.ACCEPTED:
        return 0, None
    done, fixed, before = set(report.resolved or []), 0, history.state(report)
    for line in report.lines.select_for_update(of=("self",)).filter(pk__in=wanted):
        currency = wanted[line.pk]
        done.add(f"currency:{line.pk}")
        if currency.pk == line.currency_id:
            continue
        if line.expense_id:
            _replace_expense(line, currency, company=company, user=user, perms=perms)
        line.currency = currency
        line.save(update_fields=["currency", "expense"])
        fixed += 1
    report.resolved = sorted(done)
    report.save(update_fields=["resolved", "updated_at"])
    back = _recount_cash(report) if fixed else False
    history.log(report, before, user)
    return fixed, report.trip.number if back else None


class ReportCurrencyView(OfficeBase):
    """GET - строки принятых отчётов с сомнительной валютой, POST {items} - исправить выбранные."""

    def get_permissions(self):
        self.write = self.request.method == "POST"
        return super().get_permissions()

    def get(self, request):
        return Response({"results": [row_json(d) for d in doubtful()]})

    def post(self, request):
        from apps.billing.permissions import effective_modules
        from apps.finance import periods

        perms = periods.request_perms(request)
        if "finance" in effective_modules(request) and "finance.create" not in perms:
            raise PermissionDenied("Нет права вносить расходы")
        return Response(apply(
            request.data.get("items"), company=request.membership.company, user=request.user,
            perms=perms,
        ))  # fmt: skip
