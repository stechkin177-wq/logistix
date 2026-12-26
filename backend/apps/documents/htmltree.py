"""Минимальное дерево HTML для шаблонов документов: разбор и сериализация.

Разбор - стандартный ``html.parser`` (без внешних зависимостей), результат - дерево из
``Element`` и строк (текстовые узлы, уже раскодированные). Сериализация экранирует текст
и значения атрибутов, поэтому на выходе только то, что явно лежит в дереве. Используется
санитайзером (``sanitize``) и движком подстановки (``htmlrender``).
"""

from __future__ import annotations

from html import escape
from html.parser import HTMLParser

from .errors import DocumentError

VOID_TAGS = frozenset({"br", "img", "col", "hr", "wbr", "input", "meta", "link", "area", "base"})
# Содержимое этих элементов разбирается как сырой текст (html.parser) - отдельный учёт
MAX_DEPTH = 200  # глубже настоящих документов не бывает; разбор и сборка рекурсивны
RAW_TEXT_TAGS = frozenset({"script", "style"})


class Element:
    __slots__ = ("tag", "attrs", "children")

    def __init__(self, tag: str, attrs: list[tuple[str, str]] | None = None, children=None):
        self.tag = tag
        self.attrs = attrs if attrs is not None else []
        self.children: list[Element | str] = children if children is not None else []

    def get(self, name: str, default: str | None = None) -> str | None:
        for key, value in self.attrs:
            if key == name:
                return value
        return default

    def without(self, name: str) -> list[tuple[str, str]]:
        return [(k, v) for k, v in self.attrs if k != name]


class _Builder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Element("#root")
        self.stack: list[Element] = [self.root]

    def handle_starttag(self, tag, attrs):
        el = Element(tag, [(k.lower(), v if v is not None else "") for k, v in attrs])
        self.stack[-1].children.append(el)
        if tag not in VOID_TAGS:
            if len(self.stack) > MAX_DEPTH:
                raise DocumentError("template_invalid", "Слишком много вложенных элементов в тексте.")
            self.stack.append(el)

    def handle_startendtag(self, tag, attrs):
        el = Element(tag, [(k.lower(), v if v is not None else "") for k, v in attrs])
        self.stack[-1].children.append(el)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return
        # лишний закрывающий тег игнорируется

    def handle_data(self, data):
        if data:
            self.stack[-1].children.append(data)

    # комментарии, doctype, processing instructions - отбрасываются
    def handle_comment(self, data):
        pass

    def handle_decl(self, decl):
        pass

    def handle_pi(self, data):
        pass

    def unknown_decl(self, data):
        pass


def parse(html: str) -> Element:
    """Фрагмент HTML -> корневой элемент ``#root``."""
    builder = _Builder()
    builder.feed(html or "")
    builder.close()
    return builder.root


def text_escape(text: str) -> str:
    return escape(text, quote=False)


def attr_escape(value: str) -> str:
    return escape(value, quote=True)


def serialize_children(node: Element) -> str:
    out: list[str] = []
    _write_children(node, out)
    return "".join(out)


def _write_children(node: Element, out: list[str]) -> None:
    for child in node.children:
        if isinstance(child, str):
            out.append(text_escape(child))
        else:
            _write(child, out)


def _write(el: Element, out: list[str]) -> None:
    attrs = "".join(f' {k}="{attr_escape(v)}"' for k, v in el.attrs)
    out.append(f"<{el.tag}{attrs}>")
    if el.tag in VOID_TAGS:
        return
    _write_children(el, out)
    out.append(f"</{el.tag}>")
