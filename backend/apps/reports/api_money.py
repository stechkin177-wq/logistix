"""API рейсового учёта: расходы рейсов, зарплаты, авансы, ставки, рейтинг, настройки отчётности."""

from datetime import date, timedelta

from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.audit import services as audit
from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import get_current_company_id
from apps.drivers.models import Driver
from apps.forwarding.models import Trip

from . import accounting as acc
from . import cash, services
from . import payroll as pay
from .models import DriverAdvance, DriverPayout, TripReport
from .moves import claim_carry
from .trip_money import trip_money


class FinanceBase(APIView):
    """Деньги по водителям и рейсам: модуль финансов и права finance.*."""

    write_permission = "finance.update"

    def get_permissions(self):
        perm = (
            self.write_permission if self.request.method not in ("GET", "HEAD") else "finance.view"
        )
        return [ModuleRequired("finance")(), permission_required(perm)()]


class DriversBase(APIView):
    write_permission = "drivers.update"

    def get_permissions(self):
        perm = (
            self.write_permission if self.request.method not in ("GET", "HEAD") else "drivers.view"
        )
        return [ModuleRequired("drivers")(), permission_required(perm)()]


def _period(request) -> dict:
    start, end = acc.parse_period(request.query_params)
    return {"from": start.isoformat(), "to": end.isoformat()}, start, end


def _currency(code) -> HandbookValue:
    value = HandbookValue.objects.filter(
        handbook__code="currency", code=str(code or ""), is_active=True
    ).first()
    if value is None:
        raise ValidationError({"currency": "Выберите валюту"})
    return value


def _decimal(data, key, *, positive=False):
    from decimal import Decimal, InvalidOperation

    try:
        v = Decimal(
            str(data.get(key) if data.get(key) not in (None, "") else "0").replace(",", ".")
        )
    except InvalidOperation:
        raise ValidationError({key: "Неверное число"}) from None
    if not v.is_finite():
        raise ValidationError({key: "Неверное число"})
    v = v.quantize(pay.CENT)
    if v < 0 or (positive and v <= 0) or v > Decimal("999999999"):
        raise ValidationError({key: "Неверное значение"})
    return v


def _driver(drivers, pk) -> Driver:
    if not str(pk or "").isdigit():
        raise ValidationError({"driver": "Выберите водителя"})
    return get_object_or_404(drivers, pk=pk)


def _sane_day(day: date, key: str) -> None:
    """Опечатка в годе: такая выдача не попала бы ни в один расчёт."""
    today = timezone.localdate()
    if not today - timedelta(days=3 * 366) <= day <= today + timedelta(days=31):
        raise ValidationError({key: "Проверьте дату"})


class TripCostsView(FinanceBase):
    def get(self, request):
        period, start, end = _period(request)
        return Response({"period": period, "results": acc.trip_costs(start, end)})


class TripMoneyView(FinanceBase):
    """Доход, расходы с зарплатой водителя и прибыль одного рейса."""

    def get(self, request, pk):
        trip = get_object_or_404(
            Trip.objects.select_related("company", "currency", "driver"), pk=pk
        )
        return Response(trip_money(trip, request.membership))


class PayrollView(FinanceBase):
    def get(self, request):
        # from - запросы ещё не обновлённых вкладок сайта
        month = pay.parse_month(
            request.query_params.get("month") or request.query_params.get("from")
        )
        rows = pay.payroll(month, everyone=month == pay.parse_month(None))
        return Response({"month": month.isoformat()[:7], "results": rows})


class PayoutsView(FinanceBase):
    """Отметить зарплату водителя за месяц выплаченной."""

    write_permission = "finance.create"

    def post(self, request):
        # уволенному (в корзине) последняя зарплата и долг выплачиваются так же
        # (all_objects не ограничен компанией сам)
        driver = _driver(
            Driver.all_objects.filter(company_id=get_current_company_id()),
            request.data.get("driver"),
        )
        if not request.data.get("month"):
            raise ValidationError({"month": "Укажите месяц"})
        try:
            paid_on = date.fromisoformat(str(request.data.get("paid_on") or ""))
        except ValueError:
            raise ValidationError({"paid_on": "Формат даты ГГГГ-ММ-ДД"}) from None
        _sane_day(paid_on, "paid_on")
        payout = pay.pay(
            driver, pay.parse_month(request.data["month"]),
            _decimal(request.data, "amount", positive=True).quantize(pay.CENT), paid_on,
            _decimal(request.data, "expected"), request.user,
        )  # fmt: skip
        return Response({"id": payout.pk}, status=201)


class PayoutDetailView(FinanceBase):
    write_permission = "finance.create"

    def delete(self, request, pk):
        pay.undo(get_object_or_404(DriverPayout, pk=pk), request.user)
        return Response(status=204)


class RatesView(FinanceBase):
    """GET - все активные водители с нынешними ставками; PUT - ставка одного водителя с месяца
    since (ГГГГ-ММ, по умолчанию текущий): прошлые месяцы она не пересчитывает."""

    def get(self, request):
        rates, today = pay.RateBook(), pay.parse_month(None)
        drivers = Driver.objects.exclude(status=Driver.INACTIVE).order_by("full_name")
        currencies = [
            {"code": v.code, "name": v.name}
            for v in HandbookValue.objects.filter(
                handbook__code="currency", is_active=True
            ).order_by("order")
        ]
        return Response(
            {
                "results": [acc.rate_json(d, rates.on(d.pk, today)) for d in drivers],
                "currencies": currencies,
            }
        )

    def put(self, request):
        driver = _driver(Driver.objects, request.data.get("driver"))
        values = {k: _decimal(request.data, k) for k in ("per_km", "per_day", "per_trip")}
        values["currency"] = _currency(request.data.get("currency"))
        since = pay.parse_month(request.data.get("since"))
        rate = pay.set_rate(driver, since, values, request.user)
        return Response(acc.rate_json(driver, rate))


class AdvancesView(FinanceBase):
    write_permission = "finance.create"

    def get(self, request):
        period, start, end = _period(request)
        qs = DriverAdvance.objects.select_related("driver", "trip", "currency")
        trip = request.query_params.get("trip", "")
        if trip.isdigit():  # всё выданное по рейсу, без периода
            qs = qs.filter(trip_id=int(trip))
        else:
            qs = qs.filter(given_on__gte=start, given_on__lte=end)
        return Response({"period": period, "results": [acc.advance_json(a) for a in qs]})

    def post(self, request):
        driver = _driver(Driver.objects, request.data.get("driver"))
        purpose = request.data.get("purpose") or DriverAdvance.SALARY
        if purpose not in dict(DriverAdvance.PURPOSES):
            raise ValidationError({"purpose": "Выберите: в счёт зарплаты или на рейс"})
        trip = None
        if request.data.get("trip"):
            if not str(request.data["trip"]).isdigit():
                raise ValidationError({"trip": "Выберите рейс"})
            trip = get_object_or_404(Trip, pk=request.data["trip"])
            if trip.driver_id != driver.pk:
                raise ValidationError({"trip": "Этот рейс ведёт другой водитель"})
        elif purpose == DriverAdvance.SALARY:  # к последнему рейсу: аванс виден при приёмке
            trip = (
                Trip.objects.filter(driver=driver).exclude(status__code="CANCELLED")
                .order_by("-created_at", "-id").first()
            )  # fmt: skip
        if purpose == DriverAdvance.TRIP and trip is not None:
            _open_report(trip)
        try:
            given_on = date.fromisoformat(
                str(request.data.get("given_on") or timezone.localdate().isoformat())
            )
        except ValueError:
            raise ValidationError({"given_on": "Формат даты ГГГГ-ММ-ДД"}) from None
        _sane_day(given_on, "given_on")
        a = DriverAdvance.objects.create(
            driver=driver, trip=trip, amount=_decimal(request.data, "amount", positive=True),
            currency=_currency(request.data.get("currency")), given_on=given_on, purpose=purpose,
            note=str(request.data.get("note") or "")[:255], created_by=request.user,
        )  # fmt: skip
        audit.log("create", a, request.user, audit.diff({}, audit.snapshot(a)))
        if purpose == DriverAdvance.TRIP and trip is None:
            claim_carry(driver.pk)  # рейс, в котором водитель сейчас; нет такого - ждёт выезда
            a.refresh_from_db()
        if purpose == DriverAdvance.TRIP and a.trip_id:
            services.issued_changed(a.trip, request.user)
        return Response(acc.advance_json(a), status=201)


def _open_report(trip) -> None:
    """Деньги «на рейс» меняют расчёт отчёта, поэтому после приёмки их уже не правят."""
    report = TripReport.objects.select_for_update().filter(trip=trip).first()
    if report is not None and report.status == TripReport.ACCEPTED:
        raise ValidationError({"trip": f"Отчёт по рейсу {trip.number} уже принят"})


class AdvanceDetailView(FinanceBase):
    write_permission = "finance.create"

    def delete(self, request, pk):
        a = get_object_or_404(DriverAdvance, pk=pk)
        if a.purpose == DriverAdvance.TRIP and a.trip_id:
            _open_report(a.trip)
        audit.log("delete", a, request.user, audit.diff(audit.snapshot(a), {}))
        a.delete()
        if a.purpose == DriverAdvance.TRIP and a.trip_id:
            services.issued_changed(a.trip, request.user)
        return Response(status=204)


class RatingView(DriversBase):
    def get(self, request):
        period, start, end = _period(request)
        cfg = acc.get_settings()
        return Response(
            {
                "period": period,
                "results": acc.rating(start, end),
                "settings": settings_json(cfg),
            }
        )


FLAGS = ("auto_accept", "remind_driver", "notify_office_overdue", "block_departure", "salary_in_trip")


def settings_json(cfg) -> dict:
    return {
        "report_due_days": cfg.report_due_days, "weight_on_time": cfg.weight_on_time,
        "weight_clean": cfg.weight_clean, **{k: getattr(cfg, k) for k in FLAGS},
        "countries": cfg.countries or [], "main_expenses": cfg.main_expenses or [],
    }  # fmt: skip


def clean_countries(rows) -> list[dict]:
    """Страны рейсов с нормой суточных: [{code, name, amount, currency}]."""
    if not isinstance(rows, list) or len(rows) > 40:
        raise ValidationError({"countries": "Не больше 40 стран"})
    currencies = set(
        HandbookValue.objects.filter(handbook__code="currency", is_active=True)
        .values_list("code", flat=True)
    )  # fmt: skip
    out, seen = [], set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValidationError({"countries": "Неверная строка"})
        code, name = str(row.get("code") or "").strip().upper(), str(row.get("name") or "").strip()
        if len(code) != 2 or not code.isalpha() or not name:
            raise ValidationError({"countries": "Выберите страну"})
        if code in seen:
            raise ValidationError({"countries": f"{name}: страна уже есть в списке"})
        amount = cash.number(row.get("amount") or 0)
        if amount is None or amount < 0 or amount > 9_999_999:
            raise ValidationError({"countries": f"{name}: введите норму в день числом"})
        if row.get("currency") not in currencies:
            raise ValidationError({"countries": f"{name}: выберите валюту"})
        seen.add(code)
        out.append({"code": code, "name": name[:60], "amount": str(amount),
                    "currency": row["currency"]})  # fmt: skip
    return out


def clean_words(rows) -> list[str]:
    if not isinstance(rows, list) or len(rows) > 30:
        raise ValidationError({"main_expenses": "Не больше 30 расходов"})
    return list(dict.fromkeys(w for x in rows if (w := str(x or "").strip()[:40])))


class ReportingSettingsView(DriversBase):
    def get(self, request):
        return Response(settings_json(acc.get_settings()))

    def put(self, request):
        cfg = acc.get_settings()
        before = audit.snapshot(cfg)
        for key, lo, hi in (
            ("report_due_days", 1, 60),
            ("weight_on_time", 0, 100),
            ("weight_clean", 0, 100),
        ):
            if key in request.data:
                try:
                    v = int(request.data[key])
                except (TypeError, ValueError):
                    raise ValidationError({key: "Нужно целое число"}) from None
                if not lo <= v <= hi:
                    raise ValidationError({key: f"От {lo} до {hi}"})
                setattr(cfg, key, v)
        for key in FLAGS:
            if key in request.data:
                if not isinstance(request.data[key], bool):
                    raise ValidationError({key: "Нужно да или нет"})
                setattr(cfg, key, request.data[key])
        if "countries" in request.data:
            cfg.countries = clean_countries(request.data["countries"])
        if "main_expenses" in request.data:
            cfg.main_expenses = clean_words(request.data["main_expenses"])
        if cfg.weight_on_time + cfg.weight_clean == 0:
            raise ValidationError({"weight_on_time": "Хотя бы один вес должен быть больше нуля"})
        cfg.save()
        if changes := audit.diff(before, audit.snapshot(cfg)):
            audit.log("update", cfg, request.user, changes)
        return Response(settings_json(cfg))
