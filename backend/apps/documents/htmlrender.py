"""Движок HTML-шаблонов документов: подстановка значений, повторы и сборка страницы.

* ``{{ путь.через.точки }}`` - значение из контекста (экранируется; переносы строк -> <br>).
  Нет ключа или None -> пустая строка, ключ попадает в ``missing``. ``{{@index}}`` и ``{{@n}}``
  - номер элемента внутри повтора (с 0 и с 1). Никаких выражений, фильтров и вызовов: только пути.
* ``data-repeat="путь.к.списку"`` на любом элементе: элемент повторяется по каждому элементу
  списка; внутри значение ищется сначала в текущем элементе, затем во внешних повторах, затем
  в корне контекста. Вложенные повторы поддерживаются, пустой список - элемент не выводится.
* Лимиты: не больше ``MAX_REPEATS`` повторов на документ и ``MAX_OUTPUT_BYTES`` на выходе.

HTML на входе прогоняется через санитайзер, поэтому в документ не попадает ничего, кроме
разрешённой разметки, даже если снимок в БД кто-то изменил в обход API.
"""

from __future__ import annotations

import base64
import re
from dataclasses import dataclass, field
from decimal import Decimal

from .errors import DocumentError
from .htmltree import VOID_TAGS, Element, attr_escape, parse, text_escape
from .sanitize import check_css, sanitize_html

MAX_REPEATS = 2000
MAX_OUTPUT_BYTES = 5 * 1024 * 1024

PAGE_SIZES_MM = {"A4": (210.0, 297.0), "A5": (148.0, 210.0), "Letter": (215.9, 279.4)}
DEFAULT_PAGE = {
    "size": "A4",
    "landscape": False,
    "margin_top_mm": 20,
    "margin_right_mm": 15,
    "margin_bottom_mm": 20,
    "margin_left_mm": 20,
}

_PLACEHOLDER = re.compile(r"\{\{\s*(@?[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*\}\}")
_MISSING = object()


class RenderLimit(DocumentError):
    pass


def _limit(detail: str) -> RenderLimit:
    return RenderLimit("render_too_large", detail)


@dataclass
class _State:
    root: dict
    missing: set[str] = field(default_factory=set)
    repeats: int = 0
    size: int = 0


@dataclass
class _Scope:
    item: object
    index: int
    path: str  # полный путь списка (для отчёта о недостающих ключах)


def _walk(value, segments: list[str]):
    for seg in segments:
        if isinstance(value, dict) and seg in value:
            value = value[seg]
        else:
            return _MISSING
    return value


def _lookup(path: str, scopes: list[_Scope], root: dict):
    segments = path.split(".")
    for scope in reversed(scopes):
        if isinstance(scope.item, dict) and segments[0] in scope.item:
            return _walk(scope.item, segments), f"{scope.path}[].{path}"
    return _walk(root, segments), path


def _scalar(value) -> str | None:
    if value is None or value is _MISSING:
        return None
    if isinstance(value, bool):
        return "Да" if value else "Нет"
    if isinstance(value, (str, int, float, Decimal)):
        return str(value)
    return None  # словарь или список в тексте не выводится


_IMAGE_VALUE = re.compile(r"^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$")


def _image_tag(value: str) -> str:
    """Метка «..._image» (печать, подпись, логотип юрлица) выводится картинкой; нет файла - пусто.

    Принимается только data-URI изображения: любой другой текст выводится как обычный."""
    if not value:
        return ""
    if _IMAGE_VALUE.match(value):
        return f'<img class="doc-image" alt="" src="{attr_escape(value)}">'
    return text_escape(value)


def _substitute(text: str, scopes: list[_Scope], state: _State) -> str:
    """Текстовый узел -> HTML (значения экранированы)."""
    out: list[str] = []
    pos = 0
    for m in _PLACEHOLDER.finditer(text):
        out.append(text_escape(text[pos : m.start()]))
        pos = m.end()
        path = m.group(1)
        if path in ("@index", "@n"):
            if scopes:
                out.append(str(scopes[-1].index + (1 if path == "@n" else 0)))
            else:
                state.missing.add(path)
            continue
        if path.startswith("@"):
            state.missing.add(path)
            continue
        value, full = _lookup(path, scopes, state.root)
        text_value = _scalar(value)
        if text_value is None:
            state.missing.add(full)
            continue
        if path.rsplit(".", 1)[-1].endswith("_image"):
            out.append(_image_tag(text_value))
            continue
        out.append(text_escape(text_value).replace("\r\n", "\n").replace("\n", "<br>"))
    out.append(text_escape(text[pos:]))
    return "".join(out)


def _emit(out: list[str], chunk: str, state: _State) -> None:
    state.size += len(chunk)
    if state.size > MAX_OUTPUT_BYTES:
        raise _limit("Документ получается слишком большим (больше 5 МБ).")
    out.append(chunk)


def _render_children(node: Element, scopes: list[_Scope], state: _State, out: list[str]) -> None:
    for child in node.children:
        if isinstance(child, str):
            _emit(out, _substitute(child, scopes, state), state)
        else:
            _render_element(child, scopes, state, out)


def _open_tag(el: Element, attrs: list[tuple[str, str]]) -> str:
    return f"<{el.tag}" + "".join(f' {k}="{attr_escape(v)}"' for k, v in attrs) + ">"


def _render_single(el: Element, attrs, scopes, state, out) -> None:
    _emit(out, _open_tag(el, attrs), state)
    if el.tag in VOID_TAGS:
        return
    _render_children(el, scopes, state, out)
    _emit(out, f"</{el.tag}>", state)


def _render_element(el: Element, scopes: list[_Scope], state: _State, out: list[str]) -> None:
    repeat = el.get("data-repeat")
    if repeat is None:
        _render_single(el, el.attrs, scopes, state, out)
        return
    attrs = el.without("data-repeat")
    items, full = _lookup(repeat, scopes, state.root)
    if not isinstance(items, list):
        if items is _MISSING or items is None:
            state.missing.add(full)
        return
    for index, item in enumerate(items):
        state.repeats += 1
        if state.repeats > MAX_REPEATS:
            raise _limit(f"Слишком много строк в повторах (больше {MAX_REPEATS}).")
        _render_single(el, attrs, [*scopes, _Scope(item, index, full)], state, out)


def render_fragment(html: str, context: dict, missing: set[str] | None = None) -> str:
    """Очистить фрагмент HTML и подставить значения контекста."""
    state = _State(root=context or {})
    out: list[str] = []
    _render_children(parse(sanitize_html(html)), [], state, out)
    if missing is not None:
        missing |= state.missing
    return "".join(out)


def used_keys(html: str) -> set[str]:
    """Ключи, которые упоминает фрагмент: пути из {{...}} и списки data-repeat.

    Внутри повтора по ``a.list`` ключ ``{{x}}`` даёт и ``x``, и ``a.list[].x``.
    """
    keys: set[str] = set()

    def visit(node: Element, prefixes: list[str]) -> None:
        for child in node.children:
            if isinstance(child, str):
                for m in _PLACEHOLDER.finditer(child):
                    path = m.group(1)
                    keys.add(path)
                    keys.update(f"{p}[].{path}" for p in prefixes)
                continue
            inner = prefixes
            repeat = child.get("data-repeat")
            if repeat:
                full = [repeat, *(f"{p}[].{repeat}" for p in prefixes)]
                keys.update(full)
                inner = [*prefixes, *full]
            visit(child, inner)

    visit(parse(html or ""), [])
    return keys


# --- сборка страницы --------------------------------------------------------------------------


def normalize_page(page: dict | None) -> dict:
    out = dict(DEFAULT_PAGE)
    for key, value in (page or {}).items():
        if key in out and value is not None:
            out[key] = value
    if out["size"] not in PAGE_SIZES_MM:
        out["size"] = "A4"
    out["landscape"] = bool(out["landscape"])
    for key in ("margin_top_mm", "margin_right_mm", "margin_bottom_mm", "margin_left_mm"):
        try:
            out[key] = max(0.0, min(float(out[key]), 100.0))
        except (TypeError, ValueError):
            out[key] = float(DEFAULT_PAGE[key])
    return out


def page_dimensions_mm(page: dict) -> tuple[float, float]:
    width, height = PAGE_SIZES_MM[page["size"]]
    return (height, width) if page["landscape"] else (width, height)


def _mm(value: float) -> str:
    text = f"{float(value):.2f}".rstrip("0").rstrip(".")
    return f"{text}mm"


@dataclass
class SealImage:
    image: bytes
    content_type: str
    x_mm: float
    y_mm: float
    width_mm: float


_BASE_CSS = """
  @page {{ size: {size}; margin: 0 }}
  html, body {{ margin: 0; padding: 0 }}
  body {{
    position: relative;
    font-family: Arial, "Liberation Sans", "DejaVu Sans", sans-serif;
    font-size: 11pt;
    line-height: 1.25;
    color: #111;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  /* Рамка листа: поля сверху и снизу повторяются на каждой странице (thead/tfoot),
     слева и справа - отступы ячейки. На экране выглядит как обычный лист с полями */
  table.sheet-frame {{ width: 100%; border-collapse: collapse; border: 0; table-layout: auto }}
  table.sheet-frame > thead > tr > td, table.sheet-frame > tfoot > tr > td,
  table.sheet-frame > tbody > tr > td {{ border: 0; padding: 0 }}
  table.sheet-frame > tbody > tr > td.sheet {{ padding: 0 {right} 0 {left} }}
  .sheet-top {{ height: {top} }}
  .sheet-bottom {{ height: {bottom} }}
  .sheet p {{ margin: 0 0 6pt }}
  .sheet table {{ border-collapse: collapse; width: 100% }}
  .sheet table:has(colgroup) {{ table-layout: fixed }}
  .sheet th, .sheet td {{ padding: 4pt 6pt; text-align: left; vertical-align: top }}
  .sheet table:not([border="0"]) th, .sheet table:not([border="0"]) td {{
    border: 1px solid #999
  }}
  .doc-header table:not([border="0"]) td, .doc-footer table:not([border="0"]) td {{
    border: 1px solid #999
  }}
  .sheet tr {{ break-inside: avoid; page-break-inside: avoid }}
  .sheet thead {{ display: table-header-group }}
  h1 {{ font-size: 16pt; margin: 0 0 8pt }}
  h2 {{ font-size: 13pt; margin: 10pt 0 6pt }}
  h3 {{ font-size: 12pt; margin: 8pt 0 4pt }}
  h4 {{ font-size: 11pt; margin: 6pt 0 4pt }}
  .page-break {{ break-after: page; page-break-after: always }}
  /* Колонтитулы: внутри верхнего и нижнего полей, повторяются на каждой странице */
  .doc-header, .doc-footer {{
    position: fixed; left: 0; right: 0; box-sizing: border-box;
    padding: 0 {right} 0 {left}; overflow: hidden; z-index: 5;
    display: flex; flex-direction: column;
  }}
  .doc-header {{ top: 0; height: {top}; justify-content: flex-end; padding-bottom: 3mm }}
  .doc-footer {{ bottom: 0; height: {bottom}; justify-content: flex-start; padding-top: 3mm }}
  .doc-header p, .doc-footer p {{ margin: 0 }}
  /* Печати: слой поверх текста, координаты от левого верхнего угла листа */
  .stamp {{ position: absolute; z-index: 10 }}
  /* Картинки юрлица из меток (печать, подпись, логотип): не шире и не выше разумного */
  img.doc-image {{ max-width: 60mm; max-height: 40mm; vertical-align: middle }}
  img:not([src]), img[src=""] {{ display: none }}
  @media screen {{
    html {{ background: #f3f4f6 }}
    body {{
      width: {width}; min-height: {height}; margin: 12px auto; background: #fff;
      box-shadow: 0 1px 4px rgba(0, 0, 0, .15);
    }}
    .doc-header, .doc-footer {{ position: absolute }}
  }}
"""


def _seal_tag(seal: SealImage) -> str:
    data = base64.b64encode(seal.image).decode("ascii")
    style = f"left: {_mm(seal.x_mm)}; top: {_mm(seal.y_mm)}; width: {_mm(seal.width_mm)}"
    return (
        f'<img class="stamp" alt="" src="data:{attr_escape(seal.content_type)};base64,{data}"'
        f' style="{style}">'
    )


def build_page(
    content: dict,
    context: dict,
    *,
    language: str = "ru",
    seals: list[SealImage] | None = None,
    missing: set[str] | None = None,
) -> str:
    """Готовая HTML-страница документа (для iframe srcdoc, печати браузера и Gotenberg).

    content: body_html, header_html, footer_html, css, page{...}.
    """
    page = normalize_page(content.get("page"))
    width, height = page_dimensions_mm(page)
    size = page["size"] + (" landscape" if page["landscape"] else "")
    found: set[str] = set()
    body = render_fragment(content.get("body_html") or "", context, found)
    header = render_fragment(content.get("header_html") or "", context, found)
    footer = render_fragment(content.get("footer_html") or "", context, found)
    if missing is not None:
        missing |= found
    base_css = _BASE_CSS.format(
        size=size,
        top=_mm(page["margin_top_mm"]),
        right=_mm(page["margin_right_mm"]),
        bottom=_mm(page["margin_bottom_mm"]),
        left=_mm(page["margin_left_mm"]),
        width=_mm(width),
        height=_mm(height),
    )
    try:  # снимок мог быть изменён в обход API: непроверенный CSS не выводится
        user_css = check_css(content.get("css") or "")
    except DocumentError:
        user_css = ""
    lang = "kk" if language == "kk" else "ru"
    parts = [
        "<!DOCTYPE html>\n",
        f'<html lang="{lang}"><head><meta charset="utf-8">\n',
        '<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">\n',
        f"<style>{base_css}</style>\n",
    ]
    if user_css:
        parts.append(f"<style>\n{user_css}\n</style>\n")
    parts.append("</head>\n<body>\n")
    if header:
        parts.append(f'<div class="doc-header">{header}</div>\n')
    if footer:
        parts.append(f'<div class="doc-footer">{footer}</div>\n')
    parts.append(
        '<table class="sheet-frame" border="0" role="presentation">'
        '<thead><tr><td><div class="sheet-top"></div></td></tr></thead>'
        '<tfoot><tr><td><div class="sheet-bottom"></div></td></tr></tfoot>'
        f'<tbody><tr><td class="sheet">{body}</td></tr></tbody></table>\n'
    )
    for seal in seals or []:
        parts.append(_seal_tag(seal) + "\n")
    parts.append("</body></html>")
    html = "".join(parts)
    if len(html.encode("utf-8")) > MAX_OUTPUT_BYTES + 2 * 1024 * 1024:
        raise _limit("Документ получается слишком большим (больше 5 МБ).")
    return html
