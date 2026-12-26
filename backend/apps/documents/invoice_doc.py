"""Печатная форма счёта как редактируемый документ (страница «Документ»).

Один документ на счёт: «Печать» открывает его, а не выдаёт новый при каждом нажатии. Текст
собирается из шаблона и цифр счёта один раз и дальше хранится в самом документе
(``custom_content``);
правки пишутся ревизиями. Чтобы текст не разошёлся со счётом незаметно:

* документ помнит отпечаток цифр счёта на момент сборки (``source_fingerprint``); при расхождении
  страница показывает предупреждение, а нетронутый руками документ пересобирается сам;
* документ, который правили руками (``manual_edited``), сам не пересобирается: пересборка только по
  явному действию («Из счёта»), прежний текст остаётся в истории ревизий;
* любая правка, пересборка и возврат версии - новая ревизия (полный снимок), ничего не теряется.

Вызывается в контексте компании (RLS). Права проверяет API.
"""

from __future__ import annotations

import hashlib
import json

from django.db import IntegrityError, transaction
from django.db.models import Max
from django.utils import timezone

from apps.core.audit import services as audit
from apps.finance.models import Invoice

from . import access, editing, htmlrender
from .context import build_context
from .errors import DocumentError
from .htmlrender import render_fragment
from .models import IssuedDocument, IssuedDocumentRevision
from .sanitize import MAX_HTML_BYTES, check_css, sanitize_html
from .services import (
    FALLBACK_LANGUAGE,
    _company,
    _pick_template,
    _today,
    issue_document,
)

KIND = "invoice_print"
MAX_TITLE = 255
MAX_NUMBER = 64
MAX_REVISIONS = 40
SECTIONS = ("body_html", "header_html", "footer_html")


# --- отпечаток счёта ------------------------------------------------------------------------


def fingerprint(invoice: Invoice) -> str:
    """Контрольная сумма того, что попадает в печатную форму счёта (цифры, позиции, стороны)."""
    items = [
        [
            i.title,
            str(i.quantity),
            i.unit,
            str(i.unit_price),
            str(i.amount_net),
            i.vat_rate_id,
        ]
        for i in invoice.items.all().order_by("id")
    ]
    payload = {
        "number": invoice.number,
        "issue_date": str(invoice.issue_date),
        "due_date": str(invoice.due_date),
        "currency": invoice.currency_id,
        "vat_rate": invoice.vat_rate_id,
        "totals": [str(invoice.total_net), str(invoice.total_vat), str(invoice.total_gross)],
        "client": invoice.client_id,
        "legal_entity": invoice.legal_entity_id,
        "contract": invoice.contract_id,
        "comment": invoice.comment,
        "price_mode": invoice.price_mode,
        "no_stamps": invoice.no_stamps,
        "language": invoice.language,
        "items": items,
    }
    data = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode("utf-8")).hexdigest()


def _print_context(doc: IssuedDocument, invoice: Invoice) -> dict:
    return build_context(
        KIND,
        client=invoice.client,
        order=invoice.order,
        invoice=invoice,
        number=invoice.number,
        issue_date=doc.issue_date,
        language=doc.language,
    )


def parties_changed(doc: IssuedDocument, invoice: Invoice) -> bool:
    """Реквизиты сторон в документе уже не те, что в карточках (название, БИН, адрес, счёт).
    Сравниваются поля снимка: новые поля шаблонов прежний документ устаревшим не делают."""
    now = _print_context(doc, invoice)
    for side in ("company", "client"):
        was, fresh = (doc.snapshot or {}).get(side) or {}, now.get(side) or {}
        skip = {"stamp_image", "signature_image"} if invoice.no_stamps else set()
        if any(k in fresh and fresh[k] != v for k, v in was.items() if k not in skip):
            return True
    return False


def is_outdated(doc: IssuedDocument, invoice: Invoice) -> bool:
    return doc.source_fingerprint != fingerprint(invoice) or parties_changed(doc, invoice)


# --- сборка текста --------------------------------------------------------------------------


def _template_snapshot(doc: IssuedDocument) -> dict:
    return doc.template_version.snapshot or {}


def generated_content(doc: IssuedDocument) -> dict:
    """Текст документа из шаблона и снимка данных: тело и колонтитулы с подстановкой."""
    snapshot = _template_snapshot(doc)
    return {field: render_fragment(snapshot.get(field) or "", doc.snapshot) for field in SECTIONS}


def effective_content(doc: IssuedDocument) -> dict:
    """Текущий текст документа: свой (если он есть) или собранный из шаблона."""
    if doc.custom_content is not None:
        return {f: (doc.custom_content.get(f) or "") for f in SECTIONS}
    return generated_content(doc)


def effective_css(doc: IssuedDocument) -> str:
    """Стили шаблона версии плюс собственные стили документа («Стили»)."""
    base = (_template_snapshot(doc).get("css") or "").strip()
    extra = (doc.custom_css or "").strip()
    return "\n".join(x for x in (base, extra) if x)


def page_html(
    doc: IssuedDocument, seals, content: dict | None = None, extra_css: str | None = None
):
    """Готовая HTML-страница документа с собственным текстом (для печати, PDF и предпросмотра)."""
    snapshot = _template_snapshot(doc)
    own = content if content is not None else effective_content(doc)
    css_extra = doc.custom_css if extra_css is None else extra_css
    base = (snapshot.get("css") or "").strip()
    merged_css = "\n".join(x for x in (base, (css_extra or "").strip()) if x)
    page = {**snapshot, **{f: own.get(f) or "" for f in SECTIONS}, "css": merged_css}
    html = htmlrender.build_page(page, doc.snapshot, language=doc.language, seals=seals)
    return html, htmlrender.normalize_page(snapshot.get("page"))


# --- ревизии --------------------------------------------------------------------------------


def _revision(doc: IssuedDocument, kind: str, summary: str, user) -> IssuedDocumentRevision:
    last = doc.revisions.aggregate(m=Max("number"))["m"] or 0
    content = effective_content(doc)
    return IssuedDocumentRevision.objects.create(
        document=doc,
        number=last + 1,
        kind=kind,
        title=doc.title,
        doc_number=doc.number,
        body_html=content["body_html"],
        header_html=content["header_html"],
        footer_html=content["footer_html"],
        css=doc.custom_css,
        summary=summary[:200],
        created_by=user if getattr(user, "pk", None) else None,
    )


def _title_for(invoice_number: str, number: str) -> str:
    return f"Счёт № {number or invoice_number}".strip()


# --- создание и пересборка ------------------------------------------------------------------


def _invoice_for_update(invoice: Invoice) -> Invoice:
    return (
        Invoice.objects.select_for_update(of=("self",))
        .select_related("client", "order")
        .get(pk=invoice.pk)
    )


def _find(invoice: Invoice) -> IssuedDocument | None:
    return (
        IssuedDocument.objects.filter(kind=KIND, invoice=invoice)
        .select_related("template_version", "template_version__template", "invoice")
        .order_by("-id")
        .first()
    )


def _materialize(doc: IssuedDocument, invoice: Invoice, user, summary: str, kind: str) -> None:
    """Записать собранный текст в документ и отпечаток счёта; новая ревизия."""
    doc.custom_content = generated_content(doc)
    doc.custom_css = ""
    doc.manual_edited = False
    doc.source_fingerprint = fingerprint(invoice)
    doc.title = _title_for(invoice.number, doc.number)
    doc.save(
        update_fields=[
            "custom_content",
            "custom_css",
            "manual_edited",
            "source_fingerprint",
            "title",
        ]
    )
    _revision(doc, kind, summary, user)
    sync_order_document(doc)


@transaction.atomic
def ensure_for_invoice(invoice: Invoice, user, *, language: str | None = None):
    """Документ счёта: найти существующий или создать; (документ, создан_ли).

    Нетронутый руками документ при изменении счёта пересобирается сам (как раньше выдавался новый);
    правленый руками остаётся как есть - расхождение показывает страница документа.
    """
    access.require_module("finance")
    invoice = _invoice_for_update(invoice)
    doc = _find(invoice)
    if doc is None:
        template_id = invoice.print_template_id
        try:
            fresh = issue_document(
                KIND,
                user=user,
                invoice=invoice,
                language=language or invoice.language or None,
                template_id=template_id,
            )
        except DocumentError as error:
            if template_id is None or error.detail.code != "template_invalid":
                raise
            fresh = issue_document(KIND, user=user, invoice=invoice)
        doc = IssuedDocument.objects.select_related(
            "template_version", "template_version__template", "invoice"
        ).get(pk=fresh.pk)
        _materialize(doc, invoice, user, "Создан по счёту", "created")
        return doc, True
    if doc.custom_content is None:
        # документ выдан до появления редактора: текст ещё «из шаблона»; фиксируем как есть
        doc.custom_content = generated_content(doc)
        doc.title = doc.title or _title_for(invoice.number, doc.number)
        doc.save(update_fields=["custom_content", "title"])
        if not doc.revisions.exists():
            _revision(doc, "created", "Создан по счёту", user)
    if not doc.manual_edited and is_outdated(doc, invoice):
        regenerate(doc, user, invoice=invoice, summary="Обновлён по счёту")
    return doc, False


@transaction.atomic
def regenerate(
    doc: IssuedDocument,
    user,
    *,
    invoice: Invoice | None = None,
    summary: str = "Пересобран из счёта",
) -> IssuedDocument:
    """Пересобрать документ из счёта и шаблона: данные, номер, шаблон по настройкам счёта.

    Правки руками заменяются; прежний текст остаётся ревизией в истории (его можно вернуть).
    """
    if doc.kind != KIND or doc.invoice_id is None:
        raise DocumentError("not_editable", "Этот документ нельзя пересобрать из счёта.")
    invoice = invoice or _invoice_for_update(doc.invoice)
    company = _company()
    try:
        template = _pick_template(
            KIND,
            invoice.language or company.language or FALLBACK_LANGUAGE,
            invoice.print_template_id,
        )
    except DocumentError:
        template = _pick_template(KIND, invoice.language or company.language or FALLBACK_LANGUAGE)
    seal_ids = [] if invoice.no_stamps else doc.seal_ids
    issue_date = doc.issue_date or _today(company)
    snapshot = build_context(
        KIND,
        client=invoice.client,
        order=invoice.order,
        invoice=invoice,
        number=invoice.number,
        issue_date=issue_date,
        language=template.language,
    )
    if invoice.no_stamps and "company" in snapshot:
        for key in ("stamp_image", "signature_image"):
            snapshot["company"][key] = ""
    doc.template_version = template.current_version
    doc.language = template.language
    doc.number = invoice.number
    doc.snapshot = snapshot
    doc.seal_ids = seal_ids
    doc.save(update_fields=["template_version", "language", "number", "snapshot", "seal_ids"])
    _materialize(doc, invoice, user, summary, "regenerated")
    audit.log("update", doc, user, {"regenerated": True})
    return doc


# --- правка ---------------------------------------------------------------------------------


def _clean_title(value) -> str:
    value = (value or "").strip() if isinstance(value, str) else ""
    if not value:
        raise DocumentError("title_required", "Укажите название документа.")
    if len(value) > MAX_TITLE:
        raise DocumentError("title_invalid", f"Название длиннее {MAX_TITLE} символов.")
    return value


def _clean_number(value) -> str:
    value = value.strip() if isinstance(value, str) else ""
    if len(value) > MAX_NUMBER:
        raise DocumentError("number_invalid", f"Номер длиннее {MAX_NUMBER} символов.")
    return value


def _require_editable(doc: IssuedDocument) -> None:
    """Правится любой документ из HTML-шаблона (печатная форма счёта и документы заказа)."""
    if doc.template_version is None or not doc.template_version.is_html:
        raise DocumentError("not_editable", "Этот документ нельзя править.")


def sync_order_document(doc: IssuedDocument) -> None:
    """Название и номер в строке документа заказа следуют за правкой документа."""
    from apps.forwarding.models import Contract

    fields = {k: v for k, v in (("title", doc.title), ("number", doc.number)) if v}
    if fields:
        Contract.objects.filter(document=doc).update(**fields)


@transaction.atomic
def rematerialize(doc: IssuedDocument, user, summary: str) -> IssuedDocument:
    """Пересобрать текст документа из шаблона и его снимка (правки руками заменяются ревизией)."""
    _require_editable(doc)
    doc.custom_content = generated_content(doc)
    doc.custom_css = ""
    doc.manual_edited = False
    doc.save(update_fields=["custom_content", "custom_css", "manual_edited"])
    _revision(doc, "regenerated", summary, user)
    audit.log("update", doc, user, {"regenerated": True})
    return doc


@transaction.atomic
def save(doc: IssuedDocument, user, data: dict) -> IssuedDocument:
    """Сохранить правку: название, номер, текст, колонтитулы, стили; новая ревизия."""
    _require_editable(doc)
    doc = (
        IssuedDocument.objects.select_for_update(of=("self",))
        .select_related("template_version", "template_version__template", "invoice")
        .get(pk=doc.pk)
    )
    before = effective_content(doc)
    touched = doc.manual_edited
    changed: list[str] = []
    if "title" in data:
        title = _clean_title(data["title"])
        if title != doc.title:
            doc.title = title
            changed.append("название")
    if "number" in data:
        number = _clean_number(data["number"])
        if number != doc.number:
            doc.number = number
            changed.append("номер")
    content = dict(before)
    for field in SECTIONS:
        if field in data and data[field] is not None:
            value = sanitize_html(data[field], label=editing.HTML_LABELS[field])
            if value != content[field]:
                content[field] = value
                changed.append(editing.FIELD_LABELS[field])
    if "css" in data and data["css"] is not None:
        css = check_css(data["css"])
        if css != doc.custom_css:
            doc.custom_css = css
            changed.append("стили")
    if not changed:
        return doc
    if sum(len(content[f].encode("utf-8")) for f in SECTIONS) > MAX_HTML_BYTES:
        raise DocumentError("html_too_large", "Документ получается слишком большим.")
    doc.custom_content = content
    doc.manual_edited = True
    doc.edited_at = timezone.now()
    doc.edited_by = user if getattr(user, "pk", None) else None
    fields = ["title", "number", "custom_content", "custom_css", "manual_edited", "edited_at"]
    fields.append("edited_by")
    if "номер" in changed:  # номер в снимке - тот же: при пересборке он попадёт и в текст
        block = {**(doc.snapshot or {}).get("doc", {}), "number": doc.number}
        doc.snapshot = {**(doc.snapshot or {}), "doc": block}
        fields.append("snapshot")
        if not touched and content == before:  # текст не правили: в нём сразу новый номер
            doc.custom_content = generated_content(doc)
            doc.manual_edited = False
    try:
        with transaction.atomic():
            doc.save(update_fields=fields)
    except IntegrityError:
        raise DocumentError(
            "number_invalid", "Документ такого вида с этим номером уже есть."
        ) from None
    _revision(doc, "edited", "Изменено: " + ", ".join(changed), user)
    audit.log("update", doc, user, {"edited": changed})
    sync_order_document(doc)
    return doc


@transaction.atomic
def restore_revision(doc: IssuedDocument, user, number: int) -> IssuedDocument:
    """Вернуть текст одной из прежних ревизий (становится новой ревизией)."""
    _require_editable(doc)
    rev = doc.revisions.filter(number=number).first()
    if rev is None:
        raise DocumentError("revision_missing", "Такой версии документа нет.", status_code=404)
    doc.title = rev.title or doc.title
    doc.number = rev.doc_number or doc.number
    doc.custom_content = {
        "body_html": rev.body_html,
        "header_html": rev.header_html,
        "footer_html": rev.footer_html,
    }
    doc.custom_css = rev.css
    doc.manual_edited = True
    doc.edited_at = timezone.now()
    doc.edited_by = user if getattr(user, "pk", None) else None
    doc.save(
        update_fields=[
            "title",
            "number",
            "custom_content",
            "custom_css",
            "manual_edited",
            "edited_at",
            "edited_by",
        ]
    )
    _revision(doc, "restored", f"Возврат версии {rev.number}", user)
    audit.log("update", doc, user, {"restored": rev.number})
    return doc


@transaction.atomic
@transaction.atomic
def delete(doc: IssuedDocument, user) -> None:
    """Убрать документ в корзину (счёт остаётся; следующая «Печать» соберёт новый)."""
    from apps.forwarding.models import Contract

    doc.delete()
    for row in Contract.objects.filter(document=doc, order__isnull=False):
        row.delete()  # строка документа заказа уходит в корзину вместе с документом
    audit.log("delete", doc, user)


# --- описание для API -----------------------------------------------------------------------


def status_of(doc: IssuedDocument) -> dict:
    """Признаки для страницы: правили ли руками и разошёлся ли текст с цифрами счёта."""
    invoice = doc.invoice
    current = fingerprint(invoice) if invoice is not None else ""
    if doc.source_fingerprint:
        stale = bool(current) and is_outdated(doc, invoice)
    else:  # документ выдан до отпечатков: сверяемся по времени последней правки счёта
        stale = bool(
            invoice is not None and invoice.updated_at and doc.created_at < invoice.updated_at
        )
    return {"manual_edited": doc.manual_edited, "stale": stale}


def revisions(doc: IssuedDocument) -> list[IssuedDocumentRevision]:
    return list(doc.revisions.select_related("created_by").order_by("-number")[:MAX_REVISIONS])
