import pytest

from apps.documents.errors import DocumentError
from apps.documents.sanitize import check_css
from apps.ocr.expenses_transfer import plain_number


@pytest.mark.parametrize(
    "css",
    [
        'a{content:"/*"}</style><b>',
        'a{background:image-set("http://x.kz/a.png" 1x)}',
        "a{background:url(http://x.kz/a.png)}",
        "url(" * 5000,
    ],
)
def test_bad_css_is_refused(css):
    with pytest.raises(DocumentError):
        check_css(css)


def test_normal_css_is_kept():
    css = 'td{color:#111} a:after{content:"/* не комментарий */"} b{background:url("data:image/png;base64,AAA=")}'
    assert check_css(css) == css
    assert check_css("a{color:red}/* заметка */") == "a{color:red}"


@pytest.mark.parametrize(
    ("text", "value"),
    [
        ("70 000 тг", 70000), ("1.500,50", "1500.50"), ("1,500.50", "1500.50"), ("5000р", 5000),
        ("50$", 50), ("1500=", 1500), ("100.000", 100000), ("2000+200", 2200), ("-", 0),
    ],
)  # fmt: skip
def test_sheet_amounts_are_read(text, value):
    from decimal import Decimal

    assert plain_number(text) == Decimal(str(value))


def test_unreadable_amount_is_not_a_number():
    assert plain_number("много") is None and plain_number("тг") is None
