"""Серверный PDF из HTML через внешний Gotenberg (Chromium).

Включается переменной окружения ``GOTENBERG_URL`` (например ``http://gotenberg:3000``);
без неё ``available()`` = False и фронтенд печатает PDF средствами браузера. Запрос -
``POST {GOTENBERG_URL}/forms/chromium/convert/html`` (multipart, файл ``index.html``),
таймаут 60 с. Любой сбой - ``pdf_unavailable`` (503). Без внешних зависимостей (urllib).

Поля листа уже заложены в вёрстку (``htmlrender.build_page``: ``@page { margin: 0 }`` и
отступы рамки листа), поэтому Gotenberg получает размер бумаги из шаблона и нулевые поля -
иначе поля удвоились бы.
"""

from __future__ import annotations

import base64
import urllib.error
import urllib.request
import uuid

from django.conf import settings

from .errors import DocumentError
from .htmlrender import normalize_page, page_dimensions_mm

TIMEOUT_SECONDS = 60
MAX_PDF_BYTES = 50 * 1024 * 1024
_MM_PER_INCH = 25.4


def _unavailable(detail: str = "Формирование PDF сейчас недоступно.") -> DocumentError:
    return DocumentError("pdf_unavailable", detail, status_code=503)


def base_url() -> str:
    return (getattr(settings, "GOTENBERG_URL", "") or "").strip().rstrip("/")


def available() -> bool:
    return bool(base_url())


def _inches(mm: float) -> str:
    return f"{mm / _MM_PER_INCH:.4f}"


def form_fields(page: dict | None) -> dict[str, str]:
    """Поля формы Gotenberg по параметрам листа шаблона (размеры в дюймах)."""
    width, height = page_dimensions_mm(normalize_page(page))
    return {
        "paperWidth": _inches(width),
        "paperHeight": _inches(height),
        "marginTop": "0",
        "marginRight": "0",
        "marginBottom": "0",
        "marginLeft": "0",
        "printBackground": "true",
        "preferCssPageSize": "true",
    }


def _multipart(fields: dict[str, str], html: str) -> tuple[bytes, str]:
    boundary = f"----logistix{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    for name, value in fields.items():
        chunks.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{value}\r\n".encode()
        )
    chunks.append(
        (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="files"; filename="index.html"\r\n'
            "Content-Type: text/html; charset=utf-8\r\n\r\n"
        ).encode()
        + html.encode("utf-8")
        + b"\r\n"
    )
    chunks.append(f"--{boundary}--\r\n".encode())
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def html_to_pdf(html: str, page: dict | None = None) -> bytes:
    """HTML-страница -> PDF (байты). Без GOTENBERG_URL или при сбое - 503 pdf_unavailable."""
    url = base_url()
    if not url:
        raise _unavailable()
    body, content_type = _multipart(form_fields(page), html)
    request = urllib.request.Request(  # noqa: S310 - адрес задаёт администратор (env)
        f"{url}/forms/chromium/convert/html",
        data=body,
        method="POST",
        headers={"Content-Type": content_type},
    )
    user = getattr(settings, "GOTENBERG_USERNAME", "") or ""
    if user:
        token = f"{user}:{getattr(settings, 'GOTENBERG_PASSWORD', '') or ''}".encode()
        request.add_header("Authorization", "Basic " + base64.b64encode(token).decode("ascii"))
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:  # noqa: S310
            if response.status != 200:
                raise _unavailable()
            data = response.read(MAX_PDF_BYTES + 1)
    except DocumentError:
        raise
    except (urllib.error.URLError, OSError, ValueError):
        raise _unavailable() from None
    if len(data) > MAX_PDF_BYTES or not data.startswith(b"%PDF"):
        raise _unavailable()
    return data
