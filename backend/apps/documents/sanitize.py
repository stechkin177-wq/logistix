"""Санитайзер HTML и CSS шаблонов документов (allow-list).

HTML разбирается в дерево (``htmltree``) и собирается заново: остаются только разрешённые
теги и атрибуты, всё прочее отбрасывается. Опасные элементы (script, iframe, object, формы...)
выбрасываются вместе с содержимым, неизвестные - разворачиваются (текст сохраняется).
Атрибут ``style`` фильтруется по списку свойств, ссылки - только http(s)/mailto, картинки -
только ``data:image/(png|jpeg|gif|webp)``. Обработчики ``on*`` не проходят никогда.

CSS шаблона (вкладка «Стили») не переписывается, а проверяется: при запрещённой конструкции
- понятная ошибка 400.
"""

from __future__ import annotations

import re

from .errors import DocumentError
from .htmltree import Element, parse, serialize_children

MAX_HTML_BYTES = 500 * 1024
MAX_CSS_BYTES = 100 * 1024

ALLOWED_TAGS = frozenset(
    {
        "p", "br", "b", "strong", "i", "em", "u", "s", "span", "div",
        "h1", "h2", "h3", "h4", "ul", "ol", "li",
        "table", "thead", "tbody", "tfoot", "tr", "td", "th", "colgroup", "col",
        "img", "a",
        # оформление, которое выдаёт визуальный редактор (выделение цветом, индексы, линия)
        "mark", "sub", "sup", "hr", "blockquote",
    }
)  # fmt: skip
# Выбрасываются вместе с содержимым
DROP_WITH_CONTENT = frozenset(
    {
        "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet",
        "noscript", "template", "textarea", "select", "option", "button", "form", "input",
        "title", "head", "svg", "math", "video", "audio", "canvas", "source", "track",
        "link", "meta", "base", "noembed", "noframes", "xmp", "plaintext",
    }
)  # fmt: skip

GLOBAL_ATTRS = frozenset({"style", "class", "data-repeat", "data-seal", "title"})
TAG_ATTRS: dict[str, frozenset[str]] = {
    "td": frozenset({"colspan", "rowspan", "colwidth", "width", "height", "align", "valign"}),
    "th": frozenset({"colspan", "rowspan", "colwidth", "width", "height", "align", "valign"}),
    "col": frozenset({"span", "width"}),
    "colgroup": frozenset({"span", "width"}),
    "table": frozenset({"border", "cellpadding", "cellspacing", "width", "align"}),
    "tr": frozenset({"height", "valign"}),
    "img": frozenset({"src", "alt", "width", "height"}),
    "a": frozenset({"href", "target"}),
    "ol": frozenset({"start", "type"}),
    "p": frozenset({"align"}),
    "div": frozenset({"align"}),
    "h1": frozenset({"align"}),
    "h2": frozenset({"align"}),
    "h3": frozenset({"align"}),
    "h4": frozenset({"align"}),
    "mark": frozenset({"data-color"}),
}

_INT = re.compile(r"^\d{1,4}$")
_SIZE = re.compile(r"^\d{1,4}(\.\d{1,2})?(%|px)?$")
_COLWIDTH = re.compile(r"^\d{1,4}(,\d{1,4}){0,20}$")
_CLASS = re.compile(r"^[A-Za-z0-9_\- ]{0,200}$")
_PATH = re.compile(r"^@?[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){0,10}$")
_TOKEN = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
_COLOR = re.compile(r"^(#[0-9A-Fa-f]{3,8}|[a-zA-Z]{1,30}|rgba?\([\d\s.,%]{1,40}\))$")
_DATA_IMAGE = re.compile(r"^data:image/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=\s]+$", re.I)
_ATTR_RULES = {
    "colspan": _INT,
    "rowspan": _INT,
    "span": _INT,
    "start": _INT,
    "border": _INT,
    "cellpadding": _INT,
    "cellspacing": _INT,
    "width": _SIZE,
    "height": _SIZE,
    "colwidth": _COLWIDTH,
    "class": _CLASS,
    "data-repeat": _PATH,
    "data-seal": _TOKEN,
    "data-color": _COLOR,
}
_ENUMS = {
    "align": {"left", "center", "right", "justify"},
    "valign": {"top", "middle", "bottom", "baseline"},
    "target": {"_blank"},
    "type": {"1", "a", "A", "i", "I"},
}

# --- CSS-свойства в style ---------------------------------------------------------------------

_STYLE_EXACT = frozenset(
    {
        "color", "background-color", "width", "height", "vertical-align", "line-height",
        "white-space", "letter-spacing", "word-spacing", "list-style-type", "word-break",
        "overflow-wrap",
    }
)  # fmt: skip
_STYLE_PREFIXES = (
    "font-",
    "text-",
    "border",
    "min-",
    "max-",
    "margin",
    "padding",
    "page-break-",
    "break-",
)
_STYLE_PROP = re.compile(r"^-?[a-z][a-z\-]{0,40}$")
_STYLE_BAD = re.compile(
    r"url\s*\(|expression|javascript|vbscript|behavior|-moz-binding|@|\\|<|>|/\*|\*/|&#|[{}]",
    re.I,
)


def _style_prop_allowed(prop: str) -> bool:
    if prop == "font":  # сокращённая запись тоже допустима
        return True
    return prop in _STYLE_EXACT or prop.startswith(_STYLE_PREFIXES)


def clean_style(style: str) -> str:
    """Отфильтровать объявления style по списку свойств; вернуть нормализованную строку."""
    out = []
    for decl in style.split(";"):
        if ":" not in decl:
            continue
        prop, value = decl.split(":", 1)
        prop = prop.strip().lower()
        value = " ".join(value.split())
        if not prop or not value or len(value) > 300:
            continue
        if not _STYLE_PROP.match(prop) or not _style_prop_allowed(prop):
            continue
        if _STYLE_BAD.search(value):
            continue
        out.append(f"{prop}: {value}")
    return "; ".join(out)


def _clean_href(value: str) -> str | None:
    v = value.strip()
    compact = re.sub(r"[\s\x00-\x1f]+", "", v).lower()
    if compact.startswith(("http://", "https://", "mailto:")):
        return v
    return None


def _clean_attrs(tag: str, attrs: list[tuple[str, str]]) -> list[tuple[str, str]]:
    allowed = GLOBAL_ATTRS | TAG_ATTRS.get(tag, frozenset())
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for name, value in attrs:
        if name in seen or name not in allowed or name.startswith("on"):
            continue
        value = value or ""
        if name == "style":
            value = clean_style(value)
            if not value:
                continue
        elif name == "href":
            value = _clean_href(value)
            if value is None:
                continue
        elif name == "src":
            value = value.strip()
            if not _DATA_IMAGE.match(value):
                continue
        elif name in _ENUMS:
            if value not in _ENUMS[name]:
                continue
        elif name in _ATTR_RULES:
            value = value.strip()
            if not _ATTR_RULES[name].match(value):
                continue
        elif name in ("alt", "title"):
            value = value[:300]
        seen.add(name)
        out.append((name, value))
    if tag == "a" and "href" in seen:
        out.append(("rel", "noopener noreferrer"))
    return out


def _clean_node(node: Element) -> list:
    """Очищенные дети узла (список Element и строк)."""
    result: list = []
    for child in node.children:
        if isinstance(child, str):
            result.append(child)
            continue
        tag = child.tag.lower()
        if tag in DROP_WITH_CONTENT:
            continue
        cleaned = _clean_node(child)
        if tag not in ALLOWED_TAGS:
            result.extend(cleaned)  # неизвестный тег разворачивается
            continue
        if tag == "img" and child.get("src") is None:
            continue
        el = Element(tag, _clean_attrs(tag, child.attrs), cleaned)
        if tag == "img" and el.get("src") is None:
            continue  # картинка без допустимого адреса не нужна
        result.append(el)
    return result


def _check_size(value: str, limit: int, label: str) -> None:
    if len(value.encode("utf-8")) > limit:
        raise DocumentError(
            "template_too_large", f"{label} больше {limit // 1024} КБ — сократите содержимое."
        )


def sanitize_html(html: str | None, *, label: str = "Текст шаблона") -> str:
    """Очистить HTML шаблона по allow-list. Пустое/None -> ''."""
    if not html:
        return ""
    if not isinstance(html, str):
        raise DocumentError("template_invalid", f"{label}: ожидается строка HTML.")
    _check_size(html, MAX_HTML_BYTES, label)
    root = parse(html)
    return serialize_children(Element("#root", [], _clean_node(root)))


# --- CSS вкладки «Стили» ----------------------------------------------------------------------

_CSS_ESCAPE = re.compile(r"\\([0-9a-fA-F]{1,6})\s?|\\(.)", re.S)
# строка в кавычках сохраняется, комментарий за её пределами убирается
_CSS_TOKEN = re.compile(r"\"(?:[^\"\\\n]|\\.)*\"|'(?:[^'\\\n]|\\.)*'|/\*.*?\*/", re.S)
_CSS_URL_START = re.compile(r"url\s*\(", re.I)
_CSS_FORBIDDEN = (
    ("@import", "@import"),
    ("expression(", "expression()"),
    ("behavior", "behavior"),
    ("-moz-binding", "-moz-binding"),
    ("javascript:", "javascript:"),
    ("vbscript:", "vbscript:"),
    ("image-set(", "image-set()"),
    ("image(", "image()"),
    ("src(", "src()"),
    ("<", "<"),
)


def _decode_css_escapes(css: str) -> str:
    def repl(m):
        if m.group(1):
            try:
                return chr(int(m.group(1), 16))
            except (ValueError, OverflowError):
                return ""
        return m.group(2)

    return _CSS_ESCAPE.sub(repl, css)


def check_css(css: str | None) -> str:
    """Проверить CSS шаблона; вернуть его как есть или поднять DocumentError (400)."""
    if not css:
        return ""
    if not isinstance(css, str):
        raise DocumentError("css_invalid", "Стили: ожидается строка CSS.")
    _check_size(css, MAX_CSS_BYTES, "Стили")
    css = _CSS_TOKEN.sub(lambda m: "" if m[0].startswith("/*") else m[0], css)
    decoded = _decode_css_escapes(css)
    lowered = re.sub(r"\s+", "", decoded.lower())
    for needle, label in _CSS_FORBIDDEN:
        if needle in lowered:
            raise DocumentError("css_invalid", f"Стили: конструкция «{label}» запрещена.")
    for m in _CSS_URL_START.finditer(decoded):
        end = decoded.find(")", m.end())
        if end < 0:  # первая же незакрытая скобка - отказ, дальше не ищем
            raise DocumentError("css_invalid", "Стили: некорректная конструкция url(...).")
        head = re.sub(r"[\s'\"]+", "", decoded[m.end() : min(end, m.end() + 200)]).lower()
        if not re.match(r"data:image/(png|jpeg|jpg|gif|webp)[;,]", head):
            raise DocumentError(
                "css_invalid",
                "Стили: url(...) допускается только с картинкой data:image/…",
            )
    return css
