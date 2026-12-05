"""Клиент Gotenberg: поля формы, multipart, ошибки -> pdf_unavailable (сеть замокана)."""

import io
import urllib.error

import pytest

from apps.documents import gotenberg
from apps.documents.errors import DocumentError


class FakeResponse(io.BytesIO):
    def __init__(self, data, status=200):
        super().__init__(data)
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def configured(settings):
    settings.GOTENBERG_URL = "http://gotenberg:3000/"
    settings.GOTENBERG_USERNAME = ""
    return settings


def test_available_follows_setting(settings):
    settings.GOTENBERG_URL = ""
    assert gotenberg.available() is False
    settings.GOTENBERG_URL = "  http://g:3000 "
    assert gotenberg.available() is True and gotenberg.base_url() == "http://g:3000"


def test_form_fields_in_inches():
    fields = gotenberg.form_fields({"size": "A4", "landscape": False})
    assert fields["paperWidth"] == "8.2677" and fields["paperHeight"] == "11.6929"
    assert fields["printBackground"] == "true" and fields["preferCssPageSize"] == "true"
    assert {fields[k] for k in ("marginTop", "marginRight", "marginBottom", "marginLeft")} == {"0"}
    landscape = gotenberg.form_fields({"size": "A5", "landscape": True})
    assert landscape["paperWidth"] == "8.2677" and landscape["paperHeight"] == "5.8268"
    letter = gotenberg.form_fields({"size": "Letter"})
    assert letter["paperWidth"] == "8.5000" and letter["paperHeight"] == "11.0000"


def test_html_to_pdf_posts_multipart(configured, monkeypatch):
    seen = {}

    def fake_urlopen(request, timeout):
        seen["url"] = request.full_url
        seen["timeout"] = timeout
        seen["body"] = request.data
        seen["type"] = request.get_header("Content-type")
        seen["auth"] = request.get_header("Authorization")
        return FakeResponse(b"%PDF-1.7 fake")

    monkeypatch.setattr(gotenberg.urllib.request, "urlopen", fake_urlopen)
    out = gotenberg.html_to_pdf("<!DOCTYPE html><p>Привет</p>", {"size": "A4"})
    assert out == b"%PDF-1.7 fake"
    assert seen["url"] == "http://gotenberg:3000/forms/chromium/convert/html"
    assert seen["timeout"] == 60 and seen["type"].startswith("multipart/form-data; boundary=")
    assert b'name="files"; filename="index.html"' in seen["body"]
    assert "<p>Привет</p>".encode() in seen["body"]
    assert b'name="preferCssPageSize"\r\n\r\ntrue' in seen["body"]
    assert seen["auth"] is None


def test_basic_auth(configured, monkeypatch):
    configured.GOTENBERG_USERNAME = "u"
    configured.GOTENBERG_PASSWORD = "p"
    seen = {}

    def fake_urlopen(request, timeout):
        seen["auth"] = request.get_header("Authorization")
        return FakeResponse(b"%PDF-")

    monkeypatch.setattr(gotenberg.urllib.request, "urlopen", fake_urlopen)
    gotenberg.html_to_pdf("<p>x</p>")
    assert seen["auth"] == "Basic dTpw"


@pytest.mark.parametrize(
    "behaviour",
    [
        urllib.error.URLError("refused"),
        TimeoutError("timeout"),
        urllib.error.HTTPError("http://g", 500, "boom", {}, None),
        FakeResponse(b"<html>not pdf</html>"),
        FakeResponse(b"%PDF-", status=204),
    ],
)
def test_failures_map_to_503(configured, monkeypatch, behaviour):
    def fake_urlopen(request, timeout):
        if isinstance(behaviour, Exception):
            raise behaviour
        return behaviour

    monkeypatch.setattr(gotenberg.urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(DocumentError) as exc:
        gotenberg.html_to_pdf("<p>x</p>")
    assert exc.value.status_code == 503 and exc.value.detail.code == "pdf_unavailable"


def test_not_configured_is_503(settings):
    settings.GOTENBERG_URL = ""
    with pytest.raises(DocumentError) as exc:
        gotenberg.html_to_pdf("<p>x</p>")
    assert exc.value.status_code == 503
