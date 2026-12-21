"""Поиск «Найти всё»: одна строка ищет сразу по заказам, грузам, рейсам, клиентам, перевозчикам,
технике, водителям и счетам. Каждая группа видна только при включённом модуле и праве на её список
(как и сам раздел меню), заказы и грузы - с учётом «видеть по своим отделам». Слова ищутся так же,
как в поиске самих списков (apps.core.search)."""

from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import company_enabled_modules
from apps.core.search import search
from apps.core.visibility import restrict_orders
from apps.finance.periods import request_perms

PER_GROUP = 5
MIN_LENGTH = 2
MAX_LENGTH = 100


def _orders(request, q):
    from apps.forwarding.orders.filters import _order_extra
    from apps.forwarding.orders.models import Order

    qs = restrict_orders(Order.objects.select_related("client", "status"), request.membership)
    qs = search(qs, q, fields=("number", "client__name"), extra=_order_extra).order_by(
        "-created_at", "-id"
    )
    return qs, lambda o: {
        "id": o.pk,
        "title": o.number,
        "subtitle": " · ".join(
            x for x in (o.client.name if o.client else "", o.status.name if o.status else "") if x
        ),
        "url": f"/orders/{o.pk}",
    }


def _consignments(request, q):
    from django.db.models import Exists, OuterRef

    from apps.forwarding.consignments.models import Consignment, ConsignmentPoint

    qs = restrict_orders(Consignment.objects.select_related("order"), request.membership, "order__")
    qs = search(
        qs, q,
        fields=("name", "waybill", "order__number", "order__client__name"),
        extra=lambda term: Exists(
            ConsignmentPoint.objects.filter(consignment=OuterRef("pk"), city__icontains=term)
        ),
    ).order_by("-id")  # fmt: skip
    return qs, lambda c: {
        "id": c.pk,
        "title": c.name,
        "subtitle": " · ".join(x for x in (c.order.number if c.order else "", c.waybill) if x),
        "url": f"/consignments/{c.pk}",
    }


def _trips(request, q):
    from django.db.models import Exists, OuterRef, Q

    from apps.forwarding.consignments.models import Consignment
    from apps.forwarding.trips.models import Trip

    def extra(term):
        return Exists(
            Consignment.objects.filter(trips=OuterRef("pk")).filter(
                Q(name__icontains=term) | Q(order__number__icontains=term)
            )
        )

    qs = search(
        Trip.objects.select_related("carrier", "vehicle", "driver"), q,
        fields=("number", "carrier__name", "driver_name", "driver__full_name"),
        plates=("vehicle_plate", "vehicle__plate", "trailer__plate"),
        extra=extra,
    ).order_by("-created_at", "-id")  # fmt: skip

    def row(t):
        plate = t.vehicle.plate if t.vehicle else t.vehicle_plate
        driver = t.driver.full_name if t.driver else t.driver_name
        who = t.carrier.name if t.carrier else ""
        return {
            "id": t.pk,
            "title": t.number,
            "subtitle": " · ".join(x for x in (who, plate, driver) if x),
            "url": f"/trips/{t.pk}",
        }

    return qs, row


def _parties(kind):
    def build(request, q):
        from apps.forwarding.models import Carrier, Client

        model = Client if kind == "clients" else Carrier
        qs = search(model.objects.all(), q, fields=("name", "bin_iin")).order_by("name", "id")
        return qs, lambda p: {
            "id": p.pk,
            "title": p.name,
            "subtitle": p.bin_iin or "",
            "url": f"/{kind}/{p.pk}",
        }

    return build


def _vehicles(request, q):
    from urllib.parse import quote

    from apps.fleet.models import Vehicle

    qs = search(
        Vehicle.objects.all(), q, fields=("make", "model", "vin"), plates=("plate",)
    ).order_by("plate", "id")
    return qs, lambda v: {
        "id": v.pk,
        "title": v.plate,
        "subtitle": " ".join(x for x in (v.make, v.model) if x),
        "url": f"/vehicles?q={quote(v.plate)}",  # карточка техники открывается из списка
    }


def _drivers(request, q):
    from urllib.parse import quote

    from apps.drivers.models import Driver

    qs = search(Driver.objects.all(), q, fields=("full_name", "phone", "iin")).order_by(
        "full_name", "id"
    )
    return qs, lambda d: {
        "id": d.pk,
        "title": d.full_name,
        "subtitle": d.phone or "",
        "url": f"/drivers?q={quote(d.full_name)}",  # карточка водителя открывается из списка
    }


def _invoices(request, q):
    from apps.finance.models import Invoice

    qs = search(
        Invoice.objects.select_related("client", "carrier"), q,
        fields=("number", "external_number", "client__name", "carrier__name", "order__number"),
    ).order_by("-issue_date", "-id")  # fmt: skip
    return qs, lambda i: {
        "id": i.pk,
        "title": str(i),
        "subtitle": (i.client or i.carrier).name if (i.client or i.carrier) else "",
        "url": f"/finance/invoices/{i.pk}",
    }


# (группа, модуль, право, построитель) - в порядке показа
GROUPS = [
    ("orders", "logistics", "orders.view", _orders),
    ("consignments", "logistics", "consignments.view", _consignments),
    ("trips", "logistics", "trips.view", _trips),
    ("clients", "logistics", "clients.view", _parties("clients")),
    ("carriers", "forwarding", "carriers.view", _parties("carriers")),
    ("vehicles", "fleet", "fleet.view", _vehicles),
    ("drivers", "drivers", "drivers.view", _drivers),
    ("invoices", "finance", "finance.view", _invoices),
]


class GlobalSearchView(APIView):
    """GET ?q=текст - до 5 совпадений в каждой доступной группе и их общее число."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        if len(q) > MAX_LENGTH:
            raise ValidationError({"q": f"Не больше {MAX_LENGTH} символов"})
        if len(q) < MIN_LENGTH:
            return Response({"q": q, "groups": []})
        if getattr(request, "membership", None) is None:
            return Response({"q": q, "groups": []})
        modules = company_enabled_modules(request)
        perms = request_perms(request)
        groups = []
        for key, module, perm, build in GROUPS:
            if module not in modules or perm not in perms:
                continue
            qs, row = build(request, q)
            items = list(qs[:PER_GROUP])
            if not items:
                continue
            total = len(items) if len(items) < PER_GROUP else qs.count()
            groups.append({"key": key, "total": total, "items": [row(x) for x in items]})
        return Response({"q": q, "groups": groups})
