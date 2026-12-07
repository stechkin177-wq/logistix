"""HTML письма из редактора: очистка по короткому allow-list и текстовая версия."""

from __future__ import annotations

import re

from apps.documents.htmltree import Element, parse, serialize_children, text_escape

ALLOWED_TAGS = frozenset(
    {"p", "br", "b", "strong", "i", "em", "u", "s", "ul", "ol", "li", "a", "blockquote", "div",
     "span"}
)  # fmt: skip
DROP_WITH_CONTENT = frozenset(
    {"script", "style", "iframe", "object", "embed", "form", "svg", "math", "template", "head",
     "title", "textarea", "select", "button", "noscript", "link", "meta", "video", "audio"}
)  # fmt: skip
MAX_HTML = 200_000
BLOCKS = frozenset({"p", "div", "li", "blockquote", "ul", "ol"})


def _safe_href(value: str) -> str | None:
    compact = re.sub(r"[\s\x00-\x1f]+", "", value or "").lower()
    return value.strip() if compact.startswith(("http://", "https://", "mailto:")) else None


def _clean(node: Element) -> list:
    out: list = []
    for child in node.children:
        if isinstance(child, str):
            out.append(child)
            continue
        tag = child.tag.lower()
        if tag in DROP_WITH_CONTENT:
            continue
        inner = _clean(child)
        if tag not in ALLOWED_TAGS:
            out.extend(inner)
            continue
        attrs: list[tuple[str, str]] = []
        if tag == "a":
            href = _safe_href(child.get("href") or "")
            if href:
                attrs = [("href", href), ("rel", "noopener noreferrer")]
        out.append(Element(tag, attrs, inner))
    return out


def sanitize_mail_html(html: str) -> str:
    """Оставляет только простое оформление (абзацы, жирный, курсив, подчёркивание, списки,
    ссылки http/https/mailto); стили, скрипты, картинки и прочее отбрасываются."""
    if not html:
        return ""
    return serialize_children(Element("#root", [], _clean(parse(html))))


def _text(node: Element, out: list[str]) -> None:
    for child in node.children:
        if isinstance(child, str):
            out.append(child)
            continue
        tag = child.tag.lower()
        if tag == "br":
            out.append("\n")
        elif tag == "li":
            out.append("- ")
            _text(child, out)
            out.append("\n")
        else:
            _text(child, out)
            if tag in BLOCKS and tag not in ("ul", "ol"):
                out.append("\n")


def html_to_text(html: str) -> str:
    """Текстовая версия письма из очищенного HTML (абзацы - строки, пункты списка - «- »)."""
    out: list[str] = []
    _text(parse(html or ""), out)
    return re.sub(r"\n{3,}", "\n\n", "".join(out)).strip()


def text_to_html(text: str) -> str:
    """Обычный текст -> HTML: строки через <br>, пустые строки разделяют абзацы."""
    paragraphs = [p for p in re.split(r"\n{2,}", (text or "").replace("\r\n", "\n")) if p.strip()]
    return "".join(f"<p>{text_escape(p).replace(chr(10), '<br>')}</p>" for p in paragraphs)
