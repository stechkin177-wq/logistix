"""Сквозной сценарий документов под ролью приложения (RLS): заказ и счёт -> выдача ->
скачивание HTML -> правка HTML-шаблона -> неизменность выданного -> устаревший docx."""

import io
import zipfile

import pytest

from apps.core.tenancy import tenant_context
from apps.core.tests.test_rls import app_role
from apps.documents import services
from apps.documents.models import DocumentTemplate
from apps.documents.tests.test_services import cargo, docx_with_text, make_order
from apps.finance.tests.helpers import first_user, issue_invoice, make_client

pytestmark = pytest.mark.django_db

T = "/api/documents/templates/"
I = "/api/documents/issued/"  # noqa: E741


def _tid(company, kind):
    with tenant_context(company.id):
        return DocumentTemplate.objects.get(kind=kind, language="ru", is_active=True).pk


def _issue(api, body):
    r = api.post(I, body, format="json")
    assert r.status_code == 201, r.content
    return r.data["id"]


def _html(api, pk):
    r = api.get(f"{I}{pk}/download/?format=html")
    assert r.status_code == 200, r.content
    assert r["Content-Type"].startswith("text/html")
    return r.content.decode()


def test_full_flow(admin_client, company):
    client = make_client(company, "ТОО Сквозной")
    order = make_order(
        company, client, client_rate="1500.00", consignments=[cargo(), cargo("Соль")]
    )
    invoice = issue_invoice(company, order=order)

    with app_role():
        r = admin_client.patch(
            f"{T}{_tid(company, 'order_request')}/",
            {"body_html": "<p>Заявка {{doc.number}} {{client.name}}</p>"
                          '<table><tr data-repeat="order.consignments"><td>{{name}}</td></tr>'
                          "</table>"},
            format="json",
        )  # fmt: skip
        assert r.status_code == 200, r.content
        request_id = _issue(admin_client, {"kind": "order_request", "order": order.pk})
        old_act = _issue(admin_client, {"kind": "act", "invoice": invoice.pk})
        print_id = _issue(admin_client, {"kind": "invoice_print", "invoice": invoice.pk})

        request_before = _html(admin_client, request_id)
        old_act_before = _html(admin_client, old_act)
        assert f"Заявка {order.number} ТОО Сквозной" in request_before
        assert "<td>Мука</td>" in request_before and "<td>Соль</td>" in request_before
        assert _html(admin_client, print_id).startswith("<!DOCTYPE html>")

        # своя версия акта: новый акт - по ней, выданный раньше - по старой
        r = admin_client.patch(
            f"{T}{_tid(company, 'act')}/",
            {"body_html": "<p>НОВЫЙ АКТ {{doc.number}}</p>"},
            format="json",
        )
        assert r.status_code == 200
        new_act = _issue(admin_client, {"kind": "act", "invoice": invoice.pk})
        assert "НОВЫЙ АКТ АКТ-" in _html(admin_client, new_act)
        assert _html(admin_client, old_act) == old_act_before
        assert "НОВЫЙ АКТ" not in old_act_before

        # правка ставки и клиента не меняет выданный документ
        with tenant_context(company.id):
            type(order).objects.filter(pk=order.pk).update(client_rate="1.00")
            client.name = "Другое имя"
            client.save()
        assert _html(admin_client, request_id) == request_before
        assert admin_client.get(I).data["count"] == 4

        # без Gotenberg серверного PDF нет - фронтенд печатает HTML браузером
        r = admin_client.get(f"{I}{request_id}/download/?format=pdf")
        assert r.status_code == 503 and r.data["code"] == "pdf_unavailable"


def test_legacy_docx_version_still_downloads(admin_client, company):
    """Документ, выданный по устаревшей docx-версии, скачивается docx и после перехода на HTML."""
    client = make_client(company, "ТОО Легаси")
    t_pk = _tid(company, "contract")
    with tenant_context(company.id):
        template = DocumentTemplate.objects.get(pk=t_pk)
        services.upload_version(
            template, docx_with_text("Старый договор {{ client.name }}"), first_user(company)
        )
    with app_role():
        legacy = _issue(admin_client, {"kind": "contract", "client": client.pk})
        got = admin_client.get(f"{I}{legacy}/")
        assert got.data["format"] == "docx"
        # шаблон снова правится в HTML - новая версия HTML, старый документ остаётся docx
        r = admin_client.patch(f"{T}{t_pk}/", {"body_html": "<p>Новый</p>"}, format="json")
        assert r.status_code == 200
        fresh = _issue(admin_client, {"kind": "contract", "client": client.pk})
        assert admin_client.get(f"{I}{fresh}/").data["format"] == "html"
        d = admin_client.get(f"{I}{legacy}/download/")
        assert d.status_code == 200 and "wordprocessingml" in d["Content-Type"]
        with zipfile.ZipFile(io.BytesIO(d.content)) as z:
            assert "Старый договор ТОО Легаси" in z.read("word/document.xml").decode()
        assert admin_client.get(f"{I}{legacy}/download/?format=html").status_code == 400
        assert admin_client.get(f"{I}{fresh}/download/?format=docx").status_code == 400
