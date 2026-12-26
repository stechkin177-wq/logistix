"""Редактор HTML-шаблонов: создание, правка с версиями, откат, сброс, печати, предпросмотр.

Каждое изменение содержимого (тело, колонтитулы, CSS, лист, печати) даёт новую версию-снимок
и делает её текущей; чисто метаданные (название, «по умолчанию», язык, вид) версий не создают.
Вызывается в контексте компании (RLS). Права проверяет API.
"""

from __future__ import annotations

import hashlib

from django.db import transaction
from django.db.models import Max
from django.utils import timezone

from apps.core.audit import services as audit

from . import catalog, htmlrender
from .errors import DocumentError
from .htmlrender import SealImage
from .models import (
    FORMAT_HTML,
    DocumentTemplate,
    DocumentTemplateVersion,
    IssuedDocument,
    TemplateSeal,
)
from .sanitize import check_css, sanitize_html
from .snapshots import (
    CONTENT_FIELDS,
    apply_page,
    content_of,
    make_snapshot,
    page_of,
    seal_meta,
    snapshot_sha256,
)
from .starters import starter_content, starter_name

MAX_SEAL_BYTES = 1024 * 1024
MAX_SEALS = 10
SEAL_SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
)
FIELD_LABELS = {
    "body_html": "текст документа",
    "header_html": "верхний колонтитул",
    "footer_html": "нижний колонтитул",
    "css": "стили",
    "page": "страница",
}
HTML_LABELS = {
    "body_html": "Текст документа",
    "header_html": "Верхний колонтитул",
    "footer_html": "Нижний колонтитул",
}


def _user(user):
    return user if getattr(user, "pk", None) else None


def visible_templates():
    return DocumentTemplate.objects.filter(hidden_at__isnull=True)


# --- очистка входа ----------------------------------------------------------------------------


def clean_content(data: dict) -> dict:
    """Санитизировать переданные поля содержимого (только присутствующие)."""
    out: dict = {}
    for field in ("body_html", "header_html", "footer_html"):
        if field in data:
            out[field] = sanitize_html(data[field], label=HTML_LABELS[field])
    if "css" in data:
        out["css"] = check_css(data["css"])
    if "page" in data and data["page"] is not None:
        out["page"] = data["page"]
    return out


def _merged_page(template: DocumentTemplate | None, page: dict | None) -> dict:
    base = page_of(template) if template is not None else dict(htmlrender.DEFAULT_PAGE)
    return htmlrender.normalize_page({**base, **(page or {})})


# --- версии -----------------------------------------------------------------------------------


def _active_seals(template: DocumentTemplate) -> list[TemplateSeal]:
    return list(TemplateSeal.objects.filter(template=template, deleted=False).defer("image"))


def _new_version(
    template: DocumentTemplate, user, summary: str, *, is_starter: bool = False
) -> DocumentTemplateVersion:
    """Снимок текущего содержимого шаблона -> новая текущая версия."""
    locked = DocumentTemplate.objects.select_for_update().get(pk=template.pk)
    last = locked.versions.aggregate(m=Max("number"))["m"] or 0
    snapshot = make_snapshot(content_of(template), [seal_meta(s) for s in _active_seals(template)])
    version = DocumentTemplateVersion.objects.create(
        template=locked,
        number=last + 1,
        format=FORMAT_HTML,
        snapshot=snapshot,
        sha256=snapshot_sha256(snapshot),
        is_starter=is_starter,
        summary=summary[:200],
        uploaded_by=_user(user),
    )
    template.current_version = version
    template.save(update_fields=["current_version", "updated_at"])
    audit.log(
        "update",
        template,
        user,
        {"current_version": [last or None, version.number], "summary": summary[:200]},
    )
    return version


def _resolve_active_clash(template: DocumentTemplate, user=None) -> None:
    """Сделать шаблон единственным активным для своей пары вид+язык."""
    if not template.is_active:
        return
    others = DocumentTemplate.objects.select_for_update().filter(
        kind=template.kind, language=template.language, is_active=True
    )
    for other in others.exclude(pk=template.pk):
        other.is_active = False
        other.save(update_fields=["is_active", "updated_at"])
        audit.log("update", other, user, {"is_active": [True, False]})


def _has_active(kind: str, language: str, exclude_pk=None) -> bool:
    qs = visible_templates().filter(kind=kind, language=language, is_active=True)
    if exclude_pk is not None:
        qs = qs.exclude(pk=exclude_pk)
    return qs.exists()


@transaction.atomic
def create_template(kind: str, name: str, language: str, user) -> DocumentTemplate:
    """Новый шаблон из стартового HTML вида; «по умолчанию», если для пары ещё нет активного."""
    content = starter_content(kind, language)
    template = DocumentTemplate(
        kind=kind,
        name=name or starter_name(kind, language),
        language=language,
        is_active=not _has_active(kind, language),
        **{f: content[f] for f in CONTENT_FIELDS},
    )
    apply_page(template, htmlrender.normalize_page(content["page"]))
    template.save()
    audit.log("create", template, user, {"kind": kind, "language": language, "name": template.name})
    _new_version(template, user, "Создан из стартового шаблона", is_starter=True)
    return template


@transaction.atomic
def update_template(template: DocumentTemplate, data: dict, user) -> DocumentTemplate:
    """Правка шаблона: data - проверенные поля (содержимое уже санитизировано)."""
    template = DocumentTemplate.objects.select_for_update().get(pk=template.pk)
    meta_before = {f: getattr(template, f) for f in ("name", "kind", "language", "is_active")}
    changed_content: list[str] = []
    for field in CONTENT_FIELDS:
        if field in data and (data[field] or "") != (getattr(template, field) or ""):
            setattr(template, field, data[field] or "")
            changed_content.append(field)
    if "page" in data:
        page = _merged_page(template, data["page"])
        if page != page_of(template):
            apply_page(template, page)
            changed_content.append("page")
    for field in ("name", "kind", "language"):
        if field in data:
            setattr(template, field, data[field])
    if "is_active" in data:
        template.is_active = data["is_active"]
        _resolve_active_clash(template, user)
    elif template.is_active and (
        template.kind != meta_before["kind"] or template.language != meta_before["language"]
    ):
        if _has_active(template.kind, template.language, exclude_pk=template.pk):
            template.is_active = False  # у новой пары уже есть шаблон по умолчанию
    template.save()
    meta_changes = {
        f: [old, getattr(template, f)]
        for f, old in meta_before.items()
        if getattr(template, f) != old
    }
    if meta_changes:
        audit.log("update", template, user, meta_changes)
    if changed_content:
        labels = ", ".join(FIELD_LABELS[f] for f in changed_content)
        _new_version(template, user, f"Изменено: {labels}")
    return template


def _snapshot_of(version: DocumentTemplateVersion) -> dict:
    if not version.is_html or not version.snapshot:
        raise DocumentError(
            "version_legacy",
            "Эта версия в устаревшем формате DOCX - вернуть её в редактор нельзя.",
        )
    return version.snapshot


@transaction.atomic
def restore_version(template: DocumentTemplate, number: int, user) -> DocumentTemplate:
    """Вернуть содержимое версии: новая версия-снимок с копией содержимого и печатей."""
    template = DocumentTemplate.objects.select_for_update().get(pk=template.pk)
    version = template.versions.filter(number=number).first()
    if version is None:
        raise DocumentError("version_missing", "Версия не найдена.", status_code=404)
    snapshot = _snapshot_of(version)
    for field in CONTENT_FIELDS:
        setattr(template, field, snapshot.get(field) or "")
    apply_page(template, htmlrender.normalize_page(snapshot.get("page")))
    template.save()
    wanted = {s["id"]: s for s in snapshot.get("seals") or []}
    for seal in TemplateSeal.objects.filter(template=template).defer("image"):
        meta = wanted.get(seal.pk)
        if meta is None:
            if not seal.deleted:
                seal.deleted = True
                seal.save(update_fields=["deleted"])
            continue
        seal.name = meta["name"]
        seal.x_mm, seal.y_mm, seal.width_mm = meta["x_mm"], meta["y_mm"], meta["width_mm"]
        seal.enabled_default = meta["enabled_default"]
        seal.deleted = False
        seal.save(update_fields=["name", "x_mm", "y_mm", "width_mm", "enabled_default", "deleted"])
    _new_version(template, user, f"Возврат к версии {number}")
    return template


@transaction.atomic
def reset_to_starter(template: DocumentTemplate, user) -> DocumentTemplateVersion:
    """Вернуть стартовый HTML вида как новую версию (история и печати сохраняются)."""
    template = DocumentTemplate.objects.select_for_update().get(pk=template.pk)
    content = starter_content(template.kind, template.language)
    for field in CONTENT_FIELDS:
        setattr(template, field, content[field])
    apply_page(template, htmlrender.normalize_page(content["page"]))
    template.save()
    return _new_version(template, user, "Возврат к стартовому шаблону", is_starter=True)


@transaction.atomic
def delete_template(template: DocumentTemplate, user) -> str:
    """Удалить шаблон. Возвращает "deleted" или "hidden".

    Единственный шаблон по умолчанию своей пары вид+язык не удаляется (409): документы этого
    вида нечем было бы выдавать. Если по шаблону уже выдавались документы, он не удаляется
    физически, а скрывается (is_active=False, hidden_at) - выданные документы скачиваются.
    Если удаляется шаблон по умолчанию при наличии других шаблонов пары, по умолчанию
    становится последний изменённый из них.
    """
    template = DocumentTemplate.objects.select_for_update().get(pk=template.pk)
    siblings = visible_templates().filter(kind=template.kind, language=template.language)
    siblings = siblings.exclude(pk=template.pk)
    if template.is_active and not siblings.exists():
        raise DocumentError(
            "template_last",
            "Это единственный шаблон этого вида и языка - создайте другой перед удалением.",
            status_code=409,
        )
    was_active = template.is_active
    used = IssuedDocument.all_objects.filter(template_version__template=template).exists()
    if used:
        template.is_active = False
        template.hidden_at = timezone.now()
        template.save(update_fields=["is_active", "hidden_at", "updated_at"])
        audit.log("delete", template, user, {"hidden": True, "name": template.name})
        result = "hidden"
    else:
        audit.log("delete", template, user, {"name": template.name, "kind": template.kind})
        DocumentTemplate.objects.filter(pk=template.pk).update(current_version=None)
        template.delete()
        result = "deleted"
    if was_active:
        heir = siblings.order_by("-updated_at", "-id").select_for_update().first()
        if heir is not None:
            heir.is_active = True
            heir.save(update_fields=["is_active", "updated_at"])
            audit.log("update", heir, user, {"is_active": [False, True]})
    return result


# --- печати -----------------------------------------------------------------------------------


def sniff_image(data: bytes) -> str | None:
    """Тип картинки по сигнатуре: PNG, JPEG, WebP; иначе None."""
    for magic, content_type in SEAL_SIGNATURES:
        if data.startswith(magic):
            return content_type
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _check_position(values: dict) -> dict:
    out = {}
    limits = {"x_mm": (0, 500), "y_mm": (0, 500), "width_mm": (1, 300)}
    for key, (lo, hi) in limits.items():
        if key in values and values[key] is not None:
            value = float(values[key])
            if not lo <= value <= hi:
                raise DocumentError("seal_invalid", f"Печать: {key} должно быть от {lo} до {hi}.")
            out[key] = value
    return out


@transaction.atomic
def add_seal(template: DocumentTemplate, data: bytes, fields: dict, user) -> TemplateSeal:
    template = DocumentTemplate.objects.select_for_update().get(pk=template.pk)
    if len(data) > MAX_SEAL_BYTES:
        raise DocumentError("seal_too_large", "Картинка печати больше 1 МБ.")
    content_type = sniff_image(data)
    if content_type is None:
        raise DocumentError("seal_invalid", "Печать: нужен файл PNG, JPEG или WebP.")
    if TemplateSeal.objects.filter(template=template, deleted=False).count() >= MAX_SEALS:
        raise DocumentError("seal_invalid", f"У шаблона не больше {MAX_SEALS} печатей.")
    seal = TemplateSeal.objects.create(
        template=template,
        name=fields.get("name") or "Печать",
        image=data,
        content_type=content_type,
        sha256=hashlib.sha256(data).hexdigest(),
        enabled_default=fields.get("enabled_default", True),
        **_check_position(fields),
    )
    _new_version(template, user, f"Добавлена печать «{seal.name}»")
    return seal


@transaction.atomic
def update_seal(template: DocumentTemplate, seal: TemplateSeal, fields: dict, user):
    template = DocumentTemplate.objects.select_for_update().get(pk=template.pk)
    before = seal_meta(seal)
    for key, value in _check_position(fields).items():
        setattr(seal, key, value)
    if "name" in fields:
        seal.name = fields["name"]
    if "enabled_default" in fields:
        seal.enabled_default = fields["enabled_default"]
    seal.save()
    if seal_meta(seal) != before:
        _new_version(template, user, f"Изменена печать «{seal.name}»")
    return seal


def _seal_referenced(seal: TemplateSeal) -> bool:
    return DocumentTemplateVersion.objects.filter(
        template_id=seal.template_id, snapshot__seals__contains=[{"id": seal.pk}]
    ).exists()


@transaction.atomic
def delete_seal(template: DocumentTemplate, seal: TemplateSeal, user) -> None:
    template = DocumentTemplate.objects.select_for_update().get(pk=template.pk)
    name = seal.name
    if _seal_referenced(seal):
        seal.deleted = True
        seal.save(update_fields=["deleted"])
    else:
        seal.delete()
    _new_version(template, user, f"Удалена печать «{name}»")


def seal_images(metas: list[dict], enabled_ids) -> list[SealImage]:
    """Картинки печатей по метаданным снимка (включая мягко удалённые) для включённых id."""
    enabled = [m for m in metas if m["id"] in set(enabled_ids)]
    if not enabled:
        return []
    images = {
        s.pk: s
        for s in TemplateSeal.objects.filter(pk__in=[m["id"] for m in enabled]).only(
            "id", "image", "content_type"
        )
    }
    out = []
    for meta in enabled:
        seal = images.get(meta["id"])
        if seal is None:  # картинка удалена физически - рендер не ломается
            continue
        out.append(
            SealImage(
                image=bytes(seal.image),
                content_type=seal.content_type,
                x_mm=meta["x_mm"],
                y_mm=meta["y_mm"],
                width_mm=meta["width_mm"],
            )
        )
    return out


# --- предпросмотр и PDF шаблона ---------------------------------------------------------------


def preview_content(template: DocumentTemplate | None, data: dict) -> tuple[dict, str, str]:
    """Содержимое для предпросмотра: переданное поверх сохранённого. -> (content, kind, lang)."""
    cleaned = clean_content(data)
    saved = content_of(template) if template is not None else {}
    content = {f: cleaned.get(f, saved.get(f, "")) for f in CONTENT_FIELDS}
    content["page"] = _merged_page(template, cleaned.get("page"))
    kind = data.get("kind") or (template.kind if template is not None else None)
    language = data.get("language") or (template.language if template is not None else "ru")
    return content, kind, language


def preview_seals(template: DocumentTemplate | None, seal_ids) -> list[SealImage]:
    if template is None:
        return []
    metas = [seal_meta(s) for s in _active_seals(template)]
    if seal_ids is None:
        enabled = [m["id"] for m in metas if m["enabled_default"]]
    else:
        enabled = list(seal_ids)
    return seal_images(metas, enabled)


def render_preview(template: DocumentTemplate | None, data: dict) -> tuple[str, list[str], dict]:
    """(html, missing, page) предпросмотра на тестовых данных вида."""
    content, kind, language = preview_content(template, data)
    missing: set[str] = set()
    html = htmlrender.build_page(
        content,
        catalog.sample_context(kind, language if language in ("ru", "kk") else "ru"),
        language=language,
        seals=preview_seals(template, data.get("seals")),
        missing=missing,
    )
    return html, sorted(missing), content["page"]
