"""Поиск «Найти всё»: одна строка ищет сразу по заказам, грузам, рейсам, клиентам, перевозчикам,
технике, водителям, счетам, платежам, расходам, договорам, отчётам водителей, документам, письмам,
статьям базы знаний и сотрудникам. Каждая группа видна только при включённом модуле и праве на её список
(как и сам раздел меню), заказы и грузы - с учётом «видеть по своим отделам». Слова ищутся так же,
как в поиске самих списков (apps.core.search)."""

from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import SubscriptionGate, effective_modules
from apps.core.search import search
from apps.core.visibility import restrict, restrict_orders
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
        restrict(Trip.objects.select_related("carrier", "vehicle", "driver"), request.membership), q,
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
        restrict(Invoice.objects.select_related("client", "carrier"), request.membership), q,
        fields=("number", "external_number", "client__name", "carrier__name", "order__number"),
    ).order_by("-issue_date", "-id")  # fmt: skip
    return qs, lambda i: {
        "id": i.pk,
        "title": str(i),
        "subtitle": (i.client or i.carrier).name if (i.client or i.carrier) else "",
        "url": f"/finance/invoices/{i.pk}",
    }


def _payments(request, q):
    from apps.finance.models import Payment

    qs = search(
        restrict(Payment.objects.select_related("invoice"), request.membership), q,
        fields=("payment_ref", "invoice__number", "invoice__external_number"),
    ).order_by("-date", "-id")  # fmt: skip
    return qs, lambda p: {
        "id": p.pk,
        "title": f"{p.date:%d.%m.%Y} · {p.amount}",
        "subtitle": " · ".join(x for x in (str(p.invoice), p.payment_ref) if x),
        "url": f"/finance/invoices/{p.invoice_id}",
    }


def _expenses(request, q):
    from apps.finance.models import Expense

    qs = search(
        restrict(Expense.objects.select_related("carrier", "trip"), request.membership), q,
        fields=("title", "carrier__name", "trip__number"),
    ).order_by("-expense_date", "-id")  # fmt: skip
    return qs, lambda e: {
        "id": e.pk,
        "title": e.title,
        "subtitle": " · ".join(
            x for x in (f"{e.expense_date:%d.%m.%Y}", str(e.amount), e.carrier.name if e.carrier else "") if x
        ),
        "url": "/finance?tab=expenses",
    }


def _contracts(request, q):
    from apps.forwarding.models import Contract

    qs = search(
        Contract.objects.select_related("client", "carrier"), q,
        fields=("number", "title", "comment", "client__name", "carrier__name"),
    ).order_by("-date", "-id")  # fmt: skip

    def row(c):
        party = c.client or c.carrier
        base = "clients" if c.client_id else "carriers"
        return {
            "id": c.pk,
            "title": f"№ {c.number} · {c.date:%d.%m.%Y}",
            "subtitle": party.name if party else "",
            "url": f"/{base}/{party.pk}" if party else f"/{base}",
        }

    return qs, row


def _reports(request, q):
    from apps.reports.models import TripReport

    qs = search(
        restrict(TripReport.objects.select_related("trip", "driver"), request.membership), q,
        fields=("trip__number", "driver__full_name", "review_note"),
    ).order_by("-updated_at", "-id")  # fmt: skip
    return qs, lambda r: {
        "id": r.pk,
        "title": r.trip.number,
        "subtitle": " · ".join(
            x for x in (r.driver.full_name if r.driver else "", r.get_status_display()) if x
        ),
        "url": f"/reports?open={r.pk}",
    }


def _documents(request, q):
    from urllib.parse import quote

    from apps.documents.access import readable
    from apps.documents.models import IssuedDocument

    qs = search(
        readable(
            restrict(IssuedDocument.objects.select_related("client", "order", "trip"), request.membership),
            request_perms(request),
        ), q,
        fields=("number", "client__name", "order__number", "trip__number"),
    ).order_by("-issue_date", "-id")  # fmt: skip
    return qs, lambda d: {
        "id": d.pk,
        "title": d.number or f"{d.get_kind_display()} {d.issue_date:%d.%m.%Y}",
        "subtitle": " · ".join(
            x for x in (d.get_kind_display(), d.client.name if d.client else "") if x
        ),
        "url": f"/documents?search={quote(d.number)}" if d.number else "/documents",
    }


def _mail(request, q):
    from apps.mail.api import _visible_messages

    qs = search(_visible_messages(request), q, fields=("subject", "body", "error")).order_by(
        "-created_at", "-id"
    )
    return qs, lambda m: {
        "id": m.pk,
        "title": m.subject,
        "subtitle": ", ".join(m.to or []),
        "url": "/mail",
    }


def _knowledge(request, q):
    from urllib.parse import quote

    from apps.knowledge.models import Article

    qs = search(Article.objects.all(), q, fields=("title", "category", "body")).order_by("title", "id")
    return qs, lambda a: {
        "id": a.pk,
        "title": a.title,
        "subtitle": a.category,
        "url": f"/knowledge?q={quote(a.title)}",
    }


def _users(request, q):
    from apps.core.models import Membership

    qs = search(
        Membership.objects.filter(company_id=request.membership.company_id, is_active=True).select_related("user"), q,
        fields=("user__full_name", "user__email", "user__phone"),
    ).order_by("user__full_name", "id")  # fmt: skip
    return qs, lambda m: {
        "id": m.pk,
        "title": m.user.full_name or m.user.email or m.user.phone or "",
        "subtitle": m.user.email or m.user.phone or "",
        "url": "/settings/users",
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
    ("payments", "finance", "finance.view", _payments),
    ("expenses", "finance", "finance.view", _expenses),
    ("contracts", "logistics", "clients.view", _contracts),
    ("reports", "drivers", "ocr.view", _reports),
    ("documents", "documents", "documents.view", _documents),
    ("mail", None, "mail.view", _mail),
    ("knowledge", None, "knowledge.view", _knowledge),
    ("users", None, "users.view", _users),
]


class GlobalSearchView(APIView):
    """GET ?q=текст - до 5 совпадений в каждой доступной группе и их общее число."""

    permission_classes = [IsAuthenticated, SubscriptionGate]

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        if len(q) > MAX_LENGTH:
            raise ValidationError({"q": f"Не больше {MAX_LENGTH} символов"})
        if len(q) < MIN_LENGTH:
            return Response({"q": q, "groups": []})
        if getattr(request, "membership", None) is None:
            return Response({"q": q, "groups": []})
        modules = effective_modules(request)
        perms = request_perms(request)
        groups = []
        for key, module, perm, build in GROUPS:
            if (module and module not in modules) or perm not in perms:
                continue
            qs, row = build(request, q)
            items = list(qs[:PER_GROUP])
            if not items:
                continue
            total = len(items) if len(items) < PER_GROUP else qs.count()
            groups.append({"key": key, "total": total, "items": [row(x) for x in items]})
        return Response({"q": q, "groups": groups})
