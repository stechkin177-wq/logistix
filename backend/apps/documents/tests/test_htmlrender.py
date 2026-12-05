"""Движок HTML-шаблонов: подстановка, экранирование, повторы, вложенность, лимиты, страница."""

import pytest

from apps.documents import catalog, htmlrender
from apps.documents.errors import DocumentError
from apps.documents.htmlrender import SealImage, build_page, render_fragment, used_keys

CTX = {
    "doc": {"number": "Д-1", "date": "01.01.2026"},
    "client": {"name": 'ТОО "Ромашка" <b>', "address": "Алматы\nул. Абая, 1", "empty": None},
    "trip": {
        "number": "Р-7",
        "stops": [{"city": "Астана"}, {"city": "Алматы"}],
        "consignments": [
            {"name": "Мука", "stops": [{"city": "А1"}, {"city": "А2"}]},
            {"name": "Соль", "stops": []},
        ],
    },
    "flag": True,
    "count": 3,
}


def render(html, ctx=CTX):
    missing = set()
    return render_fragment(html, ctx, missing), missing


def test_substitution_and_escaping():
    out, missing = render("<p>{{ doc.number }} / {{client.name}} / {{client.address}}</p>")
    assert out == '<p>Д-1 / ТОО "Ромашка" &lt;b&gt; / Алматы<br>ул. Абая, 1</p>'
    assert missing == set()


def test_missing_and_none_give_empty_and_are_reported():
    out, missing = render("<p>[{{client.empty}}][{{client.nope}}][{{trip}}][{{@n}}]</p>")
    assert out == "<p>[][][][]</p>"
    assert missing == {"client.empty", "client.nope", "trip", "@n"}


def test_no_expressions_only_paths():
    out, missing = render("<p>{{ client.name|upper }} {{ x() }} {{ 1+1 }} {{__class__}}</p>")
    assert "{{ client.name|upper }}" in out and "{{ x() }}" in out and "{{ 1+1 }}" in out
    assert missing == {"__class__"}  # путь допустим, но в контексте его нет


def test_scalars_numbers_and_bool():
    out, _ = render("<p>{{count}} {{flag}}</p>")
    assert out == "<p>3 Да</p>"


def test_repeat_rows_with_index_and_root_fallback():
    html = (
        '<table><tr data-repeat="trip.stops"><td>{{@n}}.</td><td>{{@index}}</td>'
        "<td>{{city}}</td><td>{{trip.number}}</td></tr></table>"
    )
    out, missing = render(html)
    assert out == (
        "<table><tr><td>1.</td><td>0</td><td>Астана</td><td>Р-7</td></tr>"
        "<tr><td>2.</td><td>1</td><td>Алматы</td><td>Р-7</td></tr></table>"
    )
    assert missing == set()


def test_nested_repeat_and_empty_list():
    html = (
        '<div data-repeat="trip.consignments"><p>{{@n}} {{name}}</p>'
        '<ul><li data-repeat="stops">{{@n}}-{{city}} ({{name}})</li></ul></div>'
    )
    out, _ = render(html)
    assert out == (
        "<div><p>1 Мука</p><ul><li>1-А1 (Мука)</li><li>2-А2 (Мука)</li></ul></div>"
        "<div><p>2 Соль</p><ul></ul></div>"
    )
    out, missing = render('<p data-repeat="trip.none">x</p><span data-repeat="client">y</span>')
    assert out == "" and "trip.none" in missing


def test_missing_inside_repeat_reports_full_path():
    _, missing = render('<p data-repeat="trip.stops">{{zip}}</p>')
    assert missing == {"zip"}
    _, missing = render('<p data-repeat="trip.stops">{{city}}{{trip.zzz}}</p>')
    assert missing == {"trip.zzz"}


def test_repeat_limit():
    ctx = {"rows": [{"n": i} for i in range(htmlrender.MAX_REPEATS + 1)]}
    with pytest.raises(DocumentError) as exc:
        render_fragment('<p data-repeat="rows">{{n}}</p>', ctx)
    assert exc.value.detail.code == "render_too_large"
    nested = {"a": [{"b": [{}] * 50}] * 50}  # 50 + 2500 повторов суммарно
    with pytest.raises(DocumentError):
        render_fragment('<div data-repeat="a"><p data-repeat="b">x</p></div>', nested)


def test_output_size_limit(monkeypatch):
    monkeypatch.setattr(htmlrender, "MAX_OUTPUT_BYTES", 1000)
    ctx = {"rows": [{"t": "я" * 100} for _ in range(50)]}
    with pytest.raises(DocumentError) as exc:
        render_fragment('<p data-repeat="rows">{{t}}</p>', ctx)
    assert exc.value.detail.code == "render_too_large"


def test_render_sanitizes_input():
    out, _ = render('<p onclick="x()">{{doc.number}}</p><script>alert(1)</script>')
    assert out == "<p>Д-1</p>"


def test_values_cannot_inject_markup():
    ctx = {"v": "<script>alert(1)</script>{{doc.number}}", "doc": {"number": "N"}}
    out, _ = render("<p>{{v}}</p>", ctx)
    assert out == "<p>&lt;script&gt;alert(1)&lt;/script&gt;{{doc.number}}</p>"


def test_used_keys():
    keys = used_keys(
        '<p>{{client.name}}</p><table><tr data-repeat="trip.consignments"><td>{{name}}'
        '<span data-repeat="stops">{{city}}</span></td></tr></table>'
    )
    assert {"client.name", "trip.consignments", "trip.consignments[].name"} <= keys
    assert "trip.consignments[].stops" in keys
    assert "trip.consignments[].stops[].city" in keys


def test_build_page_structure_and_seals():
    seal = SealImage(b"\x89PNG\r\n\x1a\nxx", "image/png", 120, 230.5, 40)
    missing = set()
    page = build_page(
        {
            "body_html": "<p>{{doc.number}}</p>",
            "header_html": "<p>шапка {{client.nope}}</p>",
            "footer_html": "<p>подвал</p>",
            "css": ".x { color: red }",
            "page": {
                "size": "A5",
                "landscape": True,
                "margin_top_mm": 10,
                "margin_right_mm": 11,
                "margin_bottom_mm": 12,
                "margin_left_mm": 13,
            },
        },
        CTX,
        language="kk",
        seals=[seal],
        missing=missing,
    )
    assert page.startswith("<!DOCTYPE html>") and '<html lang="kk">' in page
    assert "@page { size: A5 landscape; margin: 0 }" in page
    assert ".sheet-top { height: 10mm }" in page and ".sheet-bottom { height: 12mm }" in page
    assert "padding: 0 11mm 0 13mm" in page
    assert page.index(".x { color: red }") > page.index("@page")  # пользовательский CSS после
    assert '<div class="doc-header"><p>шапка </p></div>' in page
    assert '<div class="doc-footer"><p>подвал</p></div>' in page
    assert '<td class="sheet"><p>Д-1</p></td>' in page
    assert 'class="stamp"' in page and "left: 120mm; top: 230.5mm; width: 40mm" in page
    assert "data:image/png;base64," in page
    assert missing == {"client.nope"}
    assert "width: 210mm; min-height: 148mm" in page  # альбомный A5 на экране


def test_build_page_drops_unchecked_css():
    page = build_page({"body_html": "<p>x</p>", "css": "</style><script>alert(1)</script>"}, {})
    assert "<script>" not in page


@pytest.mark.parametrize("kind", sorted(catalog.KINDS))
def test_page_defaults(kind):
    page = build_page({"body_html": "<p>{{doc.number}}</p>"}, catalog.sample_context(kind))
    assert "@page { size: A4; margin: 0 }" in page and ".sheet-top { height: 20mm }" in page
    assert "padding: 0 15mm 0 20mm" in page
