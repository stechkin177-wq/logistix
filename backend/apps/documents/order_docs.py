"""Документы заказа: выдача по любому шаблону компании (вкладка «Документы» заказа).

Шаблон определяет вид документа, а исходные записи (клиент, рейс, счёт) берутся из заказа:
договор - клиент заказа, заявка - сам заказ, поручение перевозчику и CMR - выбранный (или единственный)
рейс заказа, акт и печатная форма счёта - последний выставленный счёт заказа, письмо - пустое письмо
по заказу (текст пишется в редакторе документа). Журнал, номер, снимок и аудит - те же, что у прежних
видов (``services.issue_document``); ссылка на заказ записывается в любом случае, чтобы документ
был виден во вкладке заказа.

Вызывается в контексте компании (RLS). Права проверяет API.
"""

from __future__ import annotations

from django.db import transaction

from apps.finance.models import Invoice
from apps.forwarding.models import Order

from . import services
from .errors import DocumentError
from .models import IssuedDocument
from .services import SOURCES

# виды, которые можно выдать по заказу из окна «Добавить» (акт сверки строится по клиенту и периоду)
ORDER_KINDS = tuple(SOURCES)


def _order_trips(order: Order) -> list:
    from apps.forwarding.models import Trip

    return list(Trip.objects.filter(consignments__order=order).distinct().order_by("id"))


def _pick_trip(order: Order, trip_id: int | None, *, required: bool):
    trips = _order_trips(order)
    if trip_id is not None:
        trip = next((t for t in trips if t.pk == trip_id), None)
        if trip is None:
            raise DocumentError("source_not_ready", "Рейс не относится к этому заказу.")
        return trip
    if not required:
        return trips[0] if len(trips) == 1 else None
    if len(trips) == 1:
        return trips[0]
    if not trips:
        raise DocumentError("source_not_ready", "У заказа нет рейсов: документ строится по рейсу.")
    raise DocumentError("source_not_ready", "Выберите рейс: у заказа их несколько.")


def _pick_invoice(order: Order) -> Invoice:
    invoice = (
        Invoice.objects.filter(order=order, direction="out", status="issued")
        .order_by("-id")
        .first()
    )
    if invoice is None:
        raise DocumentError("source_not_ready", "У заказа нет выставленного счёта клиенту.")
    return invoice


def _issue(kind: str, order: Order, trip, user, template_id: int, currency: str = ""):
    """Выдать документ нужного вида по исходным записям заказа; (документ, рейс документа)."""
    if kind not in ORDER_KINDS:
        raise DocumentError("kind_invalid", "Из этого шаблона документ по заказу не создаётся.")
    if kind == "contract":
        return services.issue_document(
            kind, user=user, client=order.client, template_id=template_id, currency=currency
        )
    if kind == "order_request":
        return services.issue_document(
            kind, user=user, order=order, template_id=template_id, currency=currency
        )
    if kind in ("carrier_order", "cmr"):
        return services.issue_document(
            kind,
            user=user,
            trip=_pick_trip(order, trip, required=True),
            template_id=template_id,
            currency=currency,
        )
    if kind in ("act", "invoice_print"):
        return services.issue_document(
            kind,
            user=user,
            invoice=_pick_invoice(order),
            template_id=template_id,
            currency=currency,
        )
    # письмо: адресат - клиент заказа, тему и текст пишут в редакторе документа
    letter = {"recipient": order.client.name, "subject": order.number, "body": "—"}
    return services.issue_document(
        kind, user=user, order=order, letter=letter, template_id=template_id, currency=currency
    )


@transaction.atomic
def issue_for_order(
    order: Order, template, user, *, trip_id: int | None = None, currency: str = ""
) -> IssuedDocument:
    """Выдать документ заказа по шаблону; в журнале привязан к заказу и клиенту заказа."""
    access_kind = template.kind
    doc = _issue(access_kind, order, trip_id, user, template.pk, currency)
    changed = []
    if doc.order_id != order.pk:
        doc.order = order
        changed.append("order")
    if doc.client_id is None:
        doc.client = order.client
        changed.append("client")
    if changed:
        doc.save(update_fields=changed)
    return doc


@transaction.atomic
def regenerate_for_order(
    doc: IssuedDocument, user, *, trip_id: int | None = None, currency: str | None = None
) -> IssuedDocument:
    """Пересоздать документ заказа по шаблону с текущими данными: свежий снимок, правки убираются.

    Номер и дата документа остаются прежними; прежний текст сохраняется ревизией в истории.
    """
    from . import invoice_doc
    from .context import build_context

    if doc.order_id is None:
        raise DocumentError("not_editable", "Этот документ нельзя пересоздать.")
    if currency is None:  # валюта документа - из строки документа заказа
        from apps.forwarding.models import Contract

        currency = (
            Contract.all_objects.filter(document=doc).values_list("currency", flat=True).first()
            or ""
        )
    order = Order.objects.select_related("client").get(pk=doc.order_id)
    trip = None
    if doc.kind in ("carrier_order", "cmr"):
        trip = _pick_trip(order, trip_id if trip_id is not None else doc.trip_id, required=True)
    invoice = None
    if doc.kind in ("act", "invoice_print"):
        invoice = doc.invoice if doc.invoice_id else _pick_invoice(order)
    client = order.client if doc.kind == "contract" else (doc.client or order.client)
    letter = (doc.snapshot or {}).get("letter") if doc.kind == "letter" else None
    snapshot = build_context(
        doc.kind,
        client=client,
        order=order,
        trip=trip,
        invoice=invoice,
        letter=letter,
        number=doc.number,
        issue_date=doc.issue_date,
        language=doc.language,
        currency=currency,
    )
    if invoice is not None and getattr(invoice, "no_stamps", False) and "company" in snapshot:
        for key in ("stamp_image", "signature_image"):  # счёт «без печатей и подписей»
            snapshot["company"][key] = ""
    doc.snapshot = snapshot
    doc.trip = trip
    doc.save(update_fields=["snapshot", "trip"])
    if doc.template_version.is_html:
        invoice_doc.rematerialize(doc, user, "Пересоздан по шаблону")
    return doc


def adopt(doc: IssuedDocument, user=None):
    """Строка документа заказа для выданного документа с заказом (идемпотентно).

    Вкладка «Документы» заказа показывает документы контрагента, привязанные к заказу; документ,
    выданный любым путём (печатная форма счёта, прежняя кнопка), получает такую строку сам.
    """
    from apps.core.handbooks.models import HandbookValue
    from apps.forwarding.models import Contract

    if doc.order_id is None:
        return None
    existing = Contract.all_objects.filter(document=doc).first()
    if existing is not None:
        return existing
    order = doc.order
    client_id = doc.client_id or order.client_id
    taken = Contract.objects.filter(client_id=client_id, number=doc.number).exists()
    draft = HandbookValue.objects.filter(
        handbook__code="document_status", code="draft", is_active=True
    ).first()
    return Contract.objects.create(
        client_id=client_id,
        order=order,
        kind="other",
        number="" if taken else doc.number,
        date=doc.issue_date,
        title=doc.title,
        template=doc.template_version.template,
        document=doc,
        status=draft,
        created_by=doc.created_by,
    )
