"""Снимки содержимого HTML-шаблонов (версии): сборка и контрольная сумма.

Чистые функции без обращения к БД - их использует и миграция данных.
"""

from __future__ import annotations

import hashlib
import json

CONTENT_FIELDS = ("body_html", "header_html", "footer_html", "css")
PAGE_KEYS = ("size", "landscape", "margin_top_mm", "margin_right_mm", "margin_bottom_mm",
             "margin_left_mm")  # fmt: skip
SEAL_KEYS = ("id", "name", "x_mm", "y_mm", "width_mm", "enabled_default", "sha256")


def page_of(template) -> dict:
    """Параметры листа шаблона (модели или исторической модели миграции)."""
    return {
        "size": template.page_size,
        "landscape": bool(template.landscape),
        "margin_top_mm": float(template.margin_top_mm),
        "margin_right_mm": float(template.margin_right_mm),
        "margin_bottom_mm": float(template.margin_bottom_mm),
        "margin_left_mm": float(template.margin_left_mm),
    }


def apply_page(template, page: dict) -> None:
    template.page_size = page["size"]
    template.landscape = bool(page["landscape"])
    for key in PAGE_KEYS[2:]:
        setattr(template, key, float(page[key]))


def content_of(template) -> dict:
    return {**{f: getattr(template, f) or "" for f in CONTENT_FIELDS}, "page": page_of(template)}


def seal_meta(seal) -> dict:
    return {
        "id": seal.pk,
        "name": seal.name,
        "x_mm": float(seal.x_mm),
        "y_mm": float(seal.y_mm),
        "width_mm": float(seal.width_mm),
        "enabled_default": bool(seal.enabled_default),
        "sha256": seal.sha256,
    }


def make_snapshot(content: dict, seals: list[dict]) -> dict:
    return {
        **{f: content.get(f) or "" for f in CONTENT_FIELDS},
        "page": {k: content["page"][k] for k in PAGE_KEYS},
        "seals": [{k: s[k] for k in SEAL_KEYS} for s in seals],
    }


def snapshot_sha256(snapshot: dict) -> str:
    data = json.dumps(snapshot, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode("utf-8")).hexdigest()
