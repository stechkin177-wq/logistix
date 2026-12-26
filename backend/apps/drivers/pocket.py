"""«Карман» владельца-водителя (одиночки): быстрый рейс, расходы, машина, итоги.

Всё строится на существующих сервисах: быстрый рейс создаёт служебный заказ, груз и рейс обычными
сервисами (поэтому финансы, документы и полный тариф работают как есть), расходы - сервис
финансов, обслуживание - модуль автопарка. Нового хранилища нет."""

import re
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.handbooks.models import HandbookValue
from apps.drivers import mobile
from apps.finance import expenses as expense_service
from apps.finance import periods
from apps.finance.api.ledger import expense_data
from apps.finance.errors import FinanceError
from apps.finance.models import Expense
from apps.finance.rates import rate_on
from apps.fleet import maintenance
from apps.fleet import services as fleet_services
from apps.fleet.models import (
    FuelFill,
    Insurance,
    MileageReading,
    ServiceRecord,
    Vehicle,
    VehicleDocument,
)
from apps.forwarding.models import Client, Trip, TripConsignment
from apps.forwarding.orders import services as order_services
from apps.forwarding.trips import services as trip_services
from apps.ocr import services as ocr_services
from apps.ocr.api import UploadThrottle
from apps.ocr.currency import by_price
from apps.ocr.models import ScannedDocument

ZERO = Decimal("0")
MONTH_RE = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")
SERVICE_CATEGORY = {
    "maintenance": "MAINTENANCE", "oil": "MAINTENANCE", "filters": "MAINTENANCE",
    "inspection": "MAINTENANCE", "repair": "REPAIR", "tires": "TIRES", "other": "MAINTENANCE",
}  # fmt: skip


def permissions(*codes, module="finance"):
    """Только пользователь с карточкой водителя и нужными правами/модулями (владелец-водитель)."""
    return [
        ModuleRequired("driver_app")(),
        ModuleRequired(module)(),
        permission_required("driver.use")(),
        *[permission_required(code)() for code in codes],
    ]


def month_bounds(raw) -> tuple[date, date]:
    """Месяц YYYY-MM (по умолчанию текущий): [первый день, первый день следующего)."""
    if raw:
        match = MONTH_RE.match(str(raw))
        if not match:
            raise serializers.ValidationError({"month": "Формат месяца: ГГГГ-ММ"})
        year, month = int(match[1]), int(match[2])
    else:
        today = timezone.localdate()
        year, month = today.year, today.month
    start = date(year, month, 1)
    end = date(year + (month == 12), month % 12 + 1, 1)
    return start, end


def _money(value) -> str:
    return f"{Decimal(value or 0):.2f}"


def _decimal(value, field, *, positive=False) -> Decimal:
    try:
        number = Decimal(str(value).replace(",", ".").replace(" ", ""))
    except (InvalidOperation, ValueError):
        raise serializers.ValidationError({field: "Введите число"}) from None
    if number < 0 or (positive and number == 0):
        raise serializers.ValidationError({field: "Значение должно быть больше нуля"})
    return number


def _handbook_by_code(handbook: str, code: str | None, field: str) -> HandbookValue | None:
    if not code:
        return None
    value = HandbookValue.objects.filter(handbook__code=handbook, code=code, is_active=True).first()
    if value is None:
        raise serializers.ValidationError({field: "Неизвестное значение"})
    return value


def _base_currency() -> HandbookValue:
    return HandbookValue.objects.get(
        handbook__code="currency", code=order_services.BASE_CURRENCY_CODE
    )


class InBase:
    """Перевод сумм в тенге по курсу на дату; без курса сумма не теряется, а идёт в ``missing``."""

    def __init__(self):
        self._rates: dict[tuple, Decimal | None] = {}
        self.missing: dict[str, dict[str, Decimal]] = {}

    def __call__(self, amount: Decimal, currency, on: date, side: str) -> Decimal:
        key = (currency.code, on)
        if key not in self._rates:
            try:
                self._rates[key] = rate_on(currency, on)
            except FinanceError:
                self._rates[key] = None
        rate = self._rates[key]
        if rate is None:
            row = self.missing.setdefault(currency.code, {"income": ZERO, "expenses": ZERO})
            row[side] += amount
            return ZERO
        return (amount * rate).quantize(Decimal("0.01"), ROUND_HALF_UP)

    def rows(self) -> list[dict]:
        return [
            {"currency": code, "income": _money(row["income"]), "expenses": _money(row["expenses"])}
            for code, row in sorted(self.missing.items())
        ]


def default_units(driver) -> tuple[Vehicle | None, Vehicle | None]:
    """Машина и прицеп по умолчанию: из последнего рейса водителя, иначе единственные в парке."""
    last = (
        Trip.objects.filter(driver=driver, vehicle__isnull=False)
        .select_related("vehicle", "trailer")
        .order_by("-id")
        .first()
    )
    if last is not None and last.vehicle.status != Vehicle.INACTIVE:
        trailer = last.trailer if last.trailer and last.trailer.status != Vehicle.INACTIVE else None
        return last.vehicle, trailer
    active = Vehicle.objects.exclude(status=Vehicle.INACTIVE)
    trucks = list(active.exclude(kind=Vehicle.TRAILER)[:2])
    trailers = list(active.filter(kind=Vehicle.TRAILER)[:2])
    return (trucks[0] if len(trucks) == 1 else None, trailers[0] if len(trailers) == 1 else None)


def _vehicle_card(vehicle) -> dict | None:
    if vehicle is None:
        return None
    return {"id": vehicle.pk, "plate": vehicle.plate, "kind": vehicle.kind}


def _fleet_choices(request) -> dict:
    """Списки техники для выбора в форме рейса (только при праве видеть автопарк)."""
    if "fleet.view" not in periods.request_perms(request):
        return {"vehicles": [], "trailers": []}
    active = Vehicle.objects.exclude(status=Vehicle.INACTIVE).order_by("plate")
    return {
        "vehicles": [_vehicle_card(v) for v in active.exclude(kind=Vehicle.TRAILER)[:30]],
        "trailers": [_vehicle_card(v) for v in active.filter(kind=Vehicle.TRAILER)[:30]],
    }


class MetaView(APIView):
    """Справочные данные для форм: категории, валюты, техника по умолчанию, открытые рейсы."""

    def get_permissions(self):
        return permissions("finance.view")

    def get(self, request):
        driver = mobile.current_driver(request)
        vehicle, trailer = default_units(driver)
        base = order_services.BASE_CURRENCY_CODE
        trips = mobile.my_trips(driver).exclude(status__code__in=mobile.FINISHED_CODES)
        return Response(
            {
                "categories": [
                    {"code": v.code, "name": v.name}
                    for v in HandbookValue.objects.filter(
                        handbook__code="expense_category", is_active=True
                    ).order_by("order", "id")
                ],
                "currencies": [
                    v.code
                    for v in HandbookValue.objects.filter(
                        handbook__code="currency", is_active=True
                    ).order_by("order", "id")
                ],
                "base_currency": base,
                "vehicle": _vehicle_card(vehicle),
                "trailer": _vehicle_card(trailer),
                **_fleet_choices(request),
                "trips": [{"id": t.pk, "number": t.number} for t in trips.order_by("-id")[:20]],
            }
        )


# --- быстрый рейс -----------------------------------------------------------------------------


class QuickTripSerializer(serializers.Serializer):
    from_city = serializers.CharField(max_length=120)
    to_city = serializers.CharField(max_length=120)
    starts_at = serializers.DateTimeField(required=False)
    client_name = serializers.CharField(max_length=255)
    rate = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    currency = serializers.CharField(required=False, allow_blank=True)
    vehicle = serializers.IntegerField(required=False, allow_null=True)
    trailer = serializers.IntegerField(required=False, allow_null=True)

    def validate_from_city(self, value):
        return self._clean(value)

    def validate_to_city(self, value):
        return self._clean(value)

    def validate_client_name(self, value):
        return self._clean(value)

    @staticmethod
    def _clean(value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Заполните поле")
        return value


class QuickTripView(APIView):
    """POST: рейс за 20 секунд. Служебные заказ и груз создаются сами и пользователю не видны."""

    def get_permissions(self):
        return permissions("orders.create", "trips.create", module="logistics")

    def post(self, request):
        driver = mobile.current_driver(request)
        ser = QuickTripSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        with transaction.atomic():
            client = Client.objects.filter(name__iexact=data["client_name"]).first()
            client = client or Client.objects.create(name=data["client_name"])
            currency = _handbook_by_code("currency", data.get("currency"), "currency")
            start = data.get("starts_at") or timezone.now() + timedelta(hours=1)
            order = order_services.create_order(
                {
                    "client": client,
                    "client_rate": data["rate"],
                    "currency": currency,
                    "comment": "Быстрый рейс",
                    "consignments": [
                        {
                            "name": "Рейс",
                            "weight_kg": 0,
                            "volume_m3": 0,
                            "points": [
                                {"kind": "load", "city": data["from_city"], "window_from": start},
                                {
                                    "kind": "unload",
                                    "city": data["to_city"],
                                    "window_from": start + timedelta(hours=12),
                                },
                            ],
                        }
                    ],
                },
                request.user,
            )
            consignment = order.consignments.first()
            vehicle, trailer = default_units(driver)
            if data.get("vehicle"):
                vehicle = Vehicle.objects.filter(pk=data["vehicle"]).first() or vehicle
            if "trailer" in data:
                trailer = (
                    Vehicle.objects.filter(pk=data["trailer"]).first() if data["trailer"] else None
                )
            trip = trip_services.create_trip(
                [consignment.pk], None,
                {"driver": driver, "vehicle": vehicle, "trailer": trailer}, request.user,
            )  # fmt: skip
        trip = mobile.my_trips(driver).get(pk=trip.pk)
        return Response(mobile.trip_card(trip), status=201)


class RecentTripsView(APIView):
    """«Повторить прошлый рейс»: уникальные маршруты с заказчиком и ставкой из последних рейсов."""

    def get_permissions(self):
        return permissions("orders.create", "trips.create", module="logistics")

    def get(self, request):
        driver = mobile.current_driver(request)
        seen, out = set(), []
        for trip in mobile.my_trips(driver).order_by("-id")[:40]:
            stops = mobile._stops_of(trip)
            if not stops:
                continue
            link = (
                TripConsignment.objects.filter(trip=trip)
                .select_related("consignment__order__client", "consignment__order__currency")
                .first()
            )
            if link is None:
                continue
            order = link.consignment.order
            key = (stops[0]["city"], stops[-1]["city"], order.client_id)
            if key in seen:
                continue
            seen.add(key)
            out.append(
                {
                    "from_city": stops[0]["city"],
                    "to_city": stops[-1]["city"],
                    "client_name": order.client.name,
                    "rate": _money(order.client_rate),
                    "currency": order.currency.code if order.currency_id else "",
                }
            )
            if len(out) >= 8:
                break
        return Response({"results": out})


# --- расходы ----------------------------------------------------------------------------------


def _expenses_qs(start, end):
    return Expense.objects.filter(
        kind="other", status="active", expense_date__gte=start, expense_date__lt=end
    ).select_related("category", "currency", "trip")


class ExpenseView(APIView):
    """GET - расходы месяца с итогом и долями категорий; POST - новый расход."""

    def get_permissions(self):
        return permissions("finance.create" if self.request.method == "POST" else "finance.view")

    def get(self, request):
        start, end = month_bounds(request.query_params.get("month"))
        rows = list(_expenses_qs(start, end).order_by("-expense_date", "-id"))
        base = order_services.BASE_CURRENCY_CODE
        totals: dict[str, Decimal] = defaultdict(Decimal)
        total = Decimal("0")
        in_base = InBase()
        for e in rows:
            amount = in_base(e.amount, e.currency, e.expense_date, "expenses")
            if amount:
                total += amount
                totals[e.category.name] += amount
        shares = [
            {"category": name, "amount": _money(v), "percent": int(v * 100 / total) if total else 0}
            for name, v in sorted(totals.items(), key=lambda kv: -kv[1])
        ]
        return Response(
            {
                "month": f"{start:%Y-%m}",
                "currency": base,
                "total": _money(total),
                "other": in_base.rows(),  # нет курса: отдельными суммами
                "shares": shares,
                "results": [
                    {
                        "id": e.pk,
                        "title": e.title,
                        "category": e.category.name,
                        "amount": _money(e.amount),
                        "currency": e.currency.code,
                        "expense_date": e.expense_date,
                        "trip_number": e.trip.number if e.trip_id else "",
                    }
                    for e in rows
                ],
            }
        )

    def post(self, request):
        driver = mobile.current_driver(request)
        body = request.data
        category = _handbook_by_code("expense_category", body.get("category"), "category")
        if category is None:
            raise serializers.ValidationError({"category": "Выберите категорию"})
        currency = (
            _handbook_by_code("currency", body.get("currency"), "currency") or _base_currency()
        )
        amount = _decimal(body.get("amount"), "amount", positive=True)
        try:
            when = date.fromisoformat(str(body.get("date") or timezone.localdate()))
        except ValueError:
            raise serializers.ValidationError({"date": "Формат даты: ГГГГ-ММ-ДД"}) from None
        trip = None
        if body.get("trip"):
            trip = mobile.my_trips(driver).filter(pk=body["trip"]).first()
            if trip is None:
                raise serializers.ValidationError({"trip": "Это не ваш рейс"})
        if body.get("receipt"):
            expense = self._from_receipt(request, driver, category, amount, currency, when, trip)
            return Response(expense_data(expense), status=201)
        expense = expense_service.create_expense(
            request.membership.company,
            title=str(body.get("title") or category.name)[:255],
            category=category, amount=amount, currency=currency, expense_date=when,
            user=request.user, perms=periods.request_perms(request), trip=trip,
        )  # fmt: skip
        return Response(expense_data(expense), status=201)

    @staticmethod
    @transaction.atomic
    def _from_receipt(request, driver, category, amount, currency, when, trip):
        """Расход по проверенному чеку: один чек - один расход; литры становятся заправкой."""
        body = request.data
        doc = (
            ScannedDocument.objects.select_for_update()
            .filter(pk=body["receipt"] if str(body["receipt"]).isdigit() else None,
                    uploaded_by=request.user, source=ScannedDocument.DRIVER_APP)
            .first()
        )  # fmt: skip
        if doc is None:
            raise serializers.ValidationError({"receipt": "Чек не найден"})
        done = Expense.objects.filter(
            pk=(doc.review or {}).get("expense") or 0, status="active"
        ).first()
        if done is not None:
            return done  # повтор после потерянного ответа или второе нажатие
        liters = (
            _decimal(body["liters"], "liters", positive=True)
            if body.get("liters") and category.code == "FUEL"
            else None
        )
        title = str(body.get("title") or "")[:255]
        if not title:
            title = category.name if category.code != "FUEL" else "Топливо" + (
                f", {liters:g} л" if liters else ""
            )  # fmt: skip
        trip = trip or doc.trip
        expense = expense_service.create_expense(
            request.membership.company, title=title, category=category, amount=amount,
            currency=currency, expense_date=when, user=request.user,
            perms=periods.request_perms(request), trip=trip,
        )  # fmt: skip
        vehicle = trip.vehicle if trip and trip.vehicle_id else default_units(driver)[0]
        if liters and vehicle is not None and "fleet" in mobile.effective_modules(doc.company_id):
            FuelFill.objects.create(
                vehicle=vehicle, filled_at=timezone.make_aware(datetime.combine(when, time(12))),
                liters=liters, expense=expense,
            )  # fmt: skip
        doc.review = {**(doc.review or {}), "expense": expense.pk}
        doc.save(update_fields=["review"])
        return expense


class ExpenseDetailView(APIView):
    """DELETE - убрать свой расход (аннулируется с причиной)."""

    def get_permissions(self):
        return permissions("finance.update")

    def delete(self, request, pk):
        expense = Expense.objects.filter(pk=pk, kind="other", created_by=request.user).first()
        if expense is None:
            raise NotFound()
        expense_service.void_expense(
            expense, user=request.user, reason="Удалён владельцем из мобильной версии",
            can_adjust=periods.ADJUST_PERMISSION in periods.request_perms(request),
        )  # fmt: skip
        return Response(status=204)


class ReceiptView(APIView):
    """Фото чека АЗС: распознавание. Расход создаёт человек, проверив сумму (ExpenseView, receipt)."""

    parser_classes = [MultiPartParser, FormParser]

    def get_permissions(self):
        return [*permissions("finance.create"), ModuleRequired("ocr")()]

    def get_throttles(self):
        return [UploadThrottle()]

    def post(self, request):
        driver = mobile.current_driver(request)
        upload = request.FILES.get("file")
        data, content_type = ocr_services.read_upload(upload)
        trip = (
            mobile.my_trips(driver)
            .filter(status__code__in=mobile.ACTIVE_CODES)
            .order_by("-id")
            .first()
        )
        vehicle, _trailer = default_units(driver)
        doc = ocr_services.scan(
            data, content_type, upload.name or "", "fuel_receipt", request.user,
            driver=driver, trip=trip, vehicle=trip.vehicle if trip else vehicle,
            source="driver_app", route=mobile._route_of(trip),
        )  # fmt: skip
        fields = dict(doc.fields or {})
        amount, liters = fields.get("amount"), fields.get("liters")
        currency, same = _base_currency(), False
        if amount:
            # на чеке валюта не читается: по цене литра видно рубли, юани; не видно - базовая
            fits = by_price(Decimal(amount), Decimal(liters) if liters else None)
            currency = HandbookValue.objects.filter(
                handbook__code="currency", code=fits[0] if len(fits) == 1 else "", is_active=True
            ).first() or currency
            same = Expense.objects.filter(
                status="active", kind="other", category__code="FUEL", amount=Decimal(amount),
                currency=currency, expense_date=fields.get("date") or timezone.localdate(),
            ).exists()  # fmt: skip
        return Response(
            {
                "document": doc.pk,
                "status": doc.status,
                "fields": fields,
                "error": doc.error,
                "currency": currency.code,
                "same_exists": same,
            },
            status=201,
        )


# --- машина -----------------------------------------------------------------------------------


def _days_left(day: date | None):
    return (day - timezone.localdate()).days if day else None


KM_PER_DAY = 400  # чтобы сравнить «осталось 500 км» и «осталось 10 дней»


def next_service(vehicle: Vehicle, odometer: int | None) -> dict | None:
    """Ближайшее обслуживание: из регламентов и записей берётся то, до которого осталось меньше."""
    rows = [
        (r["title"], r["due_date"], r["due_km"])
        for r in maintenance.rules_status(vehicle_id=vehicle.pk)
        if r["due_date"] or r["due_km"]
    ] + [
        (s.title, s.next_due_date, s.next_due_km)
        for s in fleet_services.manual_services([vehicle.pk])
    ]
    best = None
    for title, due_date, due_km in rows:
        km_left = due_km - odometer if due_km is not None and odometer is not None else None
        days = _days_left(due_date)
        left = [x for x in (days, None if km_left is None else km_left / KM_PER_DAY) if x is not None]
        order = min(left) if left else float("inf")
        if best is None or order < best[0]:
            best = (order, {"title": title, "due_km": due_km, "km_left": km_left,
                            "due_date": due_date, "days_left": days})  # fmt: skip
    return best[1] if best else None


def vehicle_state(vehicle: Vehicle, driver) -> dict:
    odometer = fleet_services.latest_odometer(vehicle.pk)
    docs = []
    for doc in VehicleDocument.objects.filter(vehicle=vehicle, expires_at__isnull=False):
        docs.append(
            (doc.doc_type.name if doc.doc_type_id else doc.get_kind_display(), doc.expires_at)
        )
    for ins in Insurance.objects.filter(vehicle=vehicle, expires_at__isnull=False):
        docs.append((ins.get_kind_display(), ins.expires_at))
    if driver.license_expires:
        docs.append(("Водительские права", driver.license_expires))
    docs.sort(key=lambda d: d[1])
    done = ServiceRecord.objects.filter(vehicle=vehicle, status=ServiceRecord.DONE).select_related(
        "expense"
    )
    upcoming = next_service(vehicle, odometer)
    return {
        "vehicle": {**_vehicle_card(vehicle), "make": vehicle.make, "model": vehicle.model},
        "odometer_km": odometer,
        "next_service": upcoming,
        "documents": [{"title": t, "expires_at": d, "days_left": _days_left(d)} for t, d in docs],
        "history": [
            {
                "id": s.pk,
                "title": s.title,
                "kind": s.kind,
                "done_date": s.done_date,
                "odometer_km": s.odometer_km,
                "amount": _money(s.expense.amount) if s.expense_id else None,
            }
            for s in done.order_by("-done_date", "-id")[:10]
        ],  # fmt: skip
    }


class VehicleView(APIView):
    """Машина: пробег, сроки документов и страховок, плановое ТО, последние работы."""

    def get_permissions(self):
        return permissions("fleet.view", module="fleet")

    def get(self, request):
        driver = mobile.current_driver(request)
        raw = request.query_params.get("vehicle")
        vehicle = Vehicle.objects.filter(pk=raw).first() if raw and raw.isdigit() else None
        vehicle = vehicle or default_units(driver)[0]
        if vehicle is None:
            return Response({"vehicle": None})
        return Response(vehicle_state(vehicle, driver))


class ServiceView(APIView):
    """POST - записать выполненное ТО или ремонт; стоимость сразу попадает в расходы."""

    def get_permissions(self):
        return permissions("fleet.create", module="fleet")

    def post(self, request):
        driver = mobile.current_driver(request)
        body = request.data
        vehicle = (
            Vehicle.objects.filter(pk=body.get("vehicle") or 0).first() or default_units(driver)[0]
        )
        if vehicle is None:
            raise serializers.ValidationError({"vehicle": "Выберите машину"})
        kind = body.get("kind") or ServiceRecord.MAINTENANCE
        if kind not in dict(ServiceRecord.KINDS):
            raise serializers.ValidationError({"kind": "Неизвестный вид работ"})
        title = str(body.get("title") or dict(ServiceRecord.KINDS)[kind]).strip()[:255]
        try:
            done = date.fromisoformat(str(body.get("done_date") or timezone.localdate()))
        except ValueError:
            raise serializers.ValidationError({"done_date": "Формат даты: ГГГГ-ММ-ДД"}) from None

        def _int(name):
            raw = body.get(name)
            if raw in (None, ""):
                return None
            if not str(raw).isdigit():
                raise serializers.ValidationError({name: "Введите целое число"})
            return int(raw)

        next_date = None
        if body.get("next_due_date"):
            try:
                next_date = date.fromisoformat(str(body["next_due_date"]))
            except ValueError:
                raise serializers.ValidationError(
                    {"next_due_date": "Формат даты: ГГГГ-ММ-ДД"}
                ) from None
        expense = None
        if body.get("amount") not in (None, "", "0"):
            amount = _decimal(body["amount"], "amount", positive=True)
            if "finance.create" not in periods.request_perms(request):
                raise PermissionDenied("Нет права вносить расходы")
            category = HandbookValue.objects.get(
                handbook__code="expense_category", code=SERVICE_CATEGORY[kind]
            )
            expense = expense_service.create_expense(
                request.membership.company, title=title, category=category, amount=amount,
                currency=_base_currency(), expense_date=done, user=request.user,
                perms=periods.request_perms(request),
            )  # fmt: skip
        record = ServiceRecord.objects.create(
            vehicle=vehicle, kind=kind, status=ServiceRecord.DONE, title=title, done_date=done,
            odometer_km=_int("odometer_km"), description=str(body.get("description") or "")[:2000],
            next_due_km=_int("next_due_km"), next_due_date=next_date, expense=expense,
        )  # fmt: skip
        return Response({"id": record.pk, **vehicle_state(vehicle, driver)}, status=201)


# --- итоги ------------------------------------------------------------------------------------


def trip_shares(trips) -> dict[int, list[tuple]]:
    """Доход рейсов: [(валюта, сумма)] по заказам. Заказ, который везут несколькими рейсами,
    делится между ними поровну (копейки - последнему), поэтому не считается дважды."""
    links = TripConsignment.objects.filter(trip__in=trips).select_related(
        "consignment__order__currency"
    )
    orders = {x.consignment.order_id: x.consignment.order for x in links}
    trips_of: dict[int, set[int]] = defaultdict(set)
    every = TripConsignment.objects.filter(
        consignment__order_id__in=orders, trip__deleted_at__isnull=True
    ).exclude(trip__status__code="CANCELLED")
    for order_id, trip_id in every.values_list("consignment__order_id", "trip_id"):
        trips_of[order_id].add(trip_id)
    out: dict[int, list[tuple]] = defaultdict(list)
    wanted = {t.pk for t in trips}
    for order_id, ids in trips_of.items():
        order = orders[order_id]
        if order.client_rate is None or order.currency_id is None:
            continue
        ids = sorted(ids)
        part = (order.client_rate / len(ids)).quantize(Decimal("0.01"), ROUND_DOWN)
        for trip_id in ids:
            last = trip_id == ids[-1]
            amount = order.client_rate - part * (len(ids) - 1) if last else part
            if trip_id in wanted:
                out[trip_id].append((order.currency, amount))
    return out


class SummaryView(APIView):
    """Итоги месяца: доход, расходы, прибыль, расход топлива на 100 км, стоимость километра."""

    def get_permissions(self):
        return permissions("finance.view")

    def get(self, request):
        start, end = month_bounds(request.query_params.get("month"))
        base = order_services.BASE_CURRENCY_CODE
        tz = timezone.get_current_timezone()
        lo = timezone.make_aware(datetime.combine(start, time.min), tz)
        hi = timezone.make_aware(datetime.combine(end, time.min), tz)
        trips = list(
            Trip.objects.filter(status__code="COMPLETED", completed_at__gte=lo, completed_at__lt=hi)
            .select_related("status")
            .order_by("-completed_at")
        )
        income = Decimal("0")
        rows = []
        in_base, in_trip = InBase(), InBase()
        shares = trip_shares(trips)
        costs: dict[int, Decimal] = defaultdict(Decimal)
        spent = Expense.objects.filter(trip__in=trips, status="active").select_related("currency")
        for e in spent:
            costs[e.trip_id] += in_trip(e.amount, e.currency, e.expense_date, "expenses")
        for trip in trips:
            done_on = timezone.localdate(trip.completed_at)
            trip_income = sum(
                (in_base(amount, cur, done_on, "income") for cur, amount in shares[trip.pk]), ZERO
            )
            trip_expense = costs[trip.pk]
            stops = mobile._stops_of(trip)
            income += trip_income
            rows.append(
                {
                    "id": trip.pk,
                    "number": trip.number,
                    "route": " → ".join(x for x in (stops[0]["city"], stops[-1]["city"]) if x)
                    if stops
                    else "",
                    "income": _money(trip_income),
                    "expenses": _money(trip_expense),
                    "profit": _money(trip_income - trip_expense),
                }
            )
        expenses = sum(
            (in_base(e.amount, e.currency, e.expense_date, "expenses")
             for e in _expenses_qs(start, end)), ZERO,
        )  # fmt: skip
        km = self._km(trips)
        liters = FuelFill.objects.filter(filled_at__gte=lo, filled_at__lt=hi).aggregate(
            s=Sum("liters")
        )["s"] or Decimal("0")
        return Response(
            {
                "month": f"{start:%Y-%m}",
                "currency": base,
                "trips_count": len(trips),
                "income": _money(income),
                "expenses": _money(expenses),
                "profit": _money(income - expenses),
                "other": in_base.rows(),  # нет курса: отдельными суммами, в прибыль не вошли
                "km": km,
                "liters": _money(liters),
                "fuel_per_100km": _money(liters * 100 / km) if km and liters else None,
                "cost_per_km": _money(expenses / km) if km and expenses else None,
                "trips": rows,
            }
        )

    @staticmethod
    def _km(trips) -> int:
        """Официальные километры завершённых рейсов: пробег завершения минус пробег выезда."""
        total = 0
        for trip in trips:
            by_vehicle: dict[int, dict[str, int]] = defaultdict(dict)
            for r in MileageReading.objects.filter(trip=trip).select_related("vehicle"):
                if r.vehicle.kind != Vehicle.TRAILER:
                    by_vehicle[r.vehicle_id][r.source] = r.odometer_km
            for readings in by_vehicle.values():
                if "trip_start" in readings and "trip_end" in readings:
                    total += max(readings["trip_end"] - readings["trip_start"], 0)
        return total
