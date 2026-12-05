"""Санитайзер HTML/CSS шаблонов: allow-list и XSS-векторы."""

import pytest

from apps.documents.errors import DocumentError
from apps.documents.sanitize import (
    MAX_CSS_BYTES,
    MAX_HTML_BYTES,
    check_css,
    clean_style,
    sanitize_html,
)

PNG = "data:image/png;base64,iVBORw0KGgo="


def code(exc):
    return exc.value.detail.code


@pytest.mark.parametrize(
    "dirty",
    [
        "<script>alert(1)</script>",
        "<SCRIPT SRC=//evil.example/x.js></SCRIPT>",
        "<img src=x onerror=alert(1)>",
        '<img src="javascript:alert(1)">',
        '<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">',
        "<svg onload=alert(1)><circle/></svg>",
        '<iframe src="https://evil.example"></iframe>',
        '<object data="x.swf"></object><embed src="x">',
        '<form action="https://evil.example"><input name="a"><button>go</button></form>',
        '<a href="javascript:alert(1)">x</a>',
        '<a href=" jav&#x09;ascript:alert(1)">x</a>',
        '<a href="data:text/html,<script>alert(1)</script>">x</a>',
        '<p onclick="alert(1)" onmouseover="x()">x</p>',
        '<div style="background-image: url(javascript:alert(1))">x</div>',
        '<div style="width: expression(alert(1))">x</div>',
        "<style>body{background:url(javascript:alert(1))}</style>",
        '<meta http-equiv="refresh" content="0;url=https://evil.example">',
        '<base href="https://evil.example/">',
        "<math><mtext><img src=x onerror=alert(1)></mtext></math>",
        "<template><script>alert(1)</script></template>",
        '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
        '<p style="color: red" style="x">a</p><!-- <script>alert(1)</script> -->',
    ],
)
def test_xss_vectors_are_neutralized(dirty):
    clean = sanitize_html(dirty).lower()
    for bad in ("<script", "onerror", "onload", "onclick", "javascript:", "<iframe", "<svg",
                "<object", "<embed", "<form", "<input", "<meta", "<base", "expression(",
                "url(", "<style", "data:text", "data:image/svg"):  # fmt: skip
        assert bad not in clean, (dirty, clean)


def test_allowed_markup_survives():
    html = (
        '<table border="0" class="requisites"><colgroup><col style="width: 30%"><col></colgroup>'
        '<tbody><tr data-repeat="trip.stops"><td colspan="2" rowspan="1" '
        'style="text-align: center; border: 1px solid #000">{{city}}</td></tr></tbody></table>'
        '<p style="font-size: 12pt; line-height: 1.5; page-break-after: always">'
        "<b>Ж</b><i>К</i><u>П</u><s>З</s><strong>a</strong><em>b</em>"
        '<span style="color: #ff0000; background-color: yellow">c</span></p>'
        '<ul><li>1</li></ul><ol start="2"><li>2</li></ol><h1>H</h1><h4>h</h4><br>'
        f'<img src="{PNG}" alt="logo" width="100">'
        '<a href="https://example.kz" target="_blank">s</a>'
        '<div data-seal="main">d</div>'
    )
    clean = sanitize_html(html)
    assert 'data-repeat="trip.stops"' in clean
    assert 'colspan="2"' in clean and 'rowspan="1"' in clean and "<colgroup>" in clean
    assert "text-align: center; border: 1px solid #000" in clean
    assert "page-break-after: always" in clean and "background-color: yellow" in clean
    assert f'src="{PNG}"' in clean and 'href="https://example.kz"' in clean
    assert 'rel="noopener noreferrer"' in clean and 'data-seal="main"' in clean
    assert "{{city}}" in clean
    assert sanitize_html(clean) == clean  # идемпотентно


def test_unknown_tags_are_unwrapped_and_dangerous_dropped_with_content():
    assert sanitize_html("<article><section>текст</section></article>") == "текст"
    assert sanitize_html("до<script>alert(1)</script>после") == "допосле"
    assert sanitize_html("<textarea>скрыто</textarea>видно") == "видно"


def test_text_and_attributes_are_escaped():
    assert sanitize_html("<p>a &lt;b&gt; &amp; c</p>") == "<p>a &lt;b&gt; &amp; c</p>"
    out = sanitize_html('<p title="x&quot;&gt;&lt;script&gt;">t</p>')
    assert '"><script>' not in out and "&quot;&gt;&lt;script&gt;" in out


def test_bad_attribute_values_dropped():
    out = sanitize_html(
        '<td colspan="abc" rowspan="2">x</td><tr data-repeat="a b; c">y</tr>'
        '<p class="ok-class" align="center" data-x="1">z</p>'
        '<a href="mailto:a@b.kz" target="_top">m</a>'
    )
    assert "colspan" not in out and 'rowspan="2"' in out
    assert "data-repeat" not in out and 'class="ok-class"' in out and "data-x" not in out
    assert 'href="mailto:a@b.kz"' in out and "target" not in out


def test_clean_style_filters_properties():
    assert clean_style("color: red; position: fixed; top: 0") == "color: red"
    assert clean_style("font-family: 'Times New Roman'; display:none") == (
        "font-family: 'Times New Roman'"
    )
    assert clean_style("margin-left: 10mm; padding: 2pt; min-width: 5mm") == (
        "margin-left: 10mm; padding: 2pt; min-width: 5mm"
    )
    assert clean_style("color: red\\9; width: 1px") == "width: 1px"
    assert clean_style("behavior: url(x.htc)") == ""
    assert clean_style("color: </style><script>") == ""


def test_html_size_limit():
    with pytest.raises(DocumentError) as exc:
        sanitize_html("a" * (MAX_HTML_BYTES + 1))
    assert code(exc) == "template_too_large" and exc.value.status_code == 400
    assert "КБ" in str(exc.value.detail)
    assert sanitize_html("") == "" and sanitize_html(None) == ""


@pytest.mark.parametrize(
    "css",
    [
        "@import url('https://evil.example/a.css');",
        "body { background: url(https://evil.example/x.png) }",
        "p { width: expression(alert(1)) }",
        "p { behavior: url(x.htc) }",
        "a { background: url(javascript:alert(1)) }",
        "p { color: red } </style><script>alert(1)</script>",
        "p { background: u\\72 l(https://evil.example) }",
        "@\\69mport 'x.css';",
        "p { -moz-binding: url(x.xml#xss) }",
        "p { background: url(data:image/svg+xml;base64,PHN2Zz4=) }",
    ],
)
def test_css_forbidden_constructs(css):
    with pytest.raises(DocumentError) as exc:
        check_css(css)
    assert code(exc) == "css_invalid" and exc.value.status_code == 400


def test_css_allowed():
    css = (
        ".x { color: red; } td > p { margin: 0 } "
        ".logo { background: url(data:image/png;base64,AA==) }"
    )
    assert check_css(css) == css
    assert check_css("") == ""
    with pytest.raises(DocumentError) as exc:
        check_css("a" * (MAX_CSS_BYTES + 1))
    assert code(exc) == "template_too_large"
