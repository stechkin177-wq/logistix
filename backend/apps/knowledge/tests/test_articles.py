"""База знаний: CRUD по праву, поиск, категории, изоляция компаний."""

import pytest

from apps.core.audit.models import AuditLog
from apps.core.models import Role
from apps.core.tenancy import tenant_context
from apps.forwarding.tests.test_parties import client_with_role

pytestmark = pytest.mark.django_db

URL = "/api/knowledge/articles/"


def make(api, title="Как оформить заказ", category="Заказы", body="Шаг 1. Выберите клиента."):
    r = api.post(URL, {"title": title, "category": category, "body": body}, format="json")
    assert r.status_code == 201, r.content
    return r.json()


def test_crud(admin_client, company):
    created = make(admin_client)
    assert created["title"] == "Как оформить заказ" and created["author_name"]
    got = admin_client.get(f"{URL}{created['id']}/").json()
    assert got["body"] == "Шаг 1. Выберите клиента."
    r = admin_client.patch(f"{URL}{created['id']}/", {"title": "  Новый заголовок "}, format="json")
    assert r.status_code == 200 and r.json()["title"] == "Новый заголовок"
    assert r.json()["updated_by_name"]
    assert admin_client.delete(f"{URL}{created['id']}/").status_code == 204
    assert admin_client.get(f"{URL}{created['id']}/").status_code == 404
    with tenant_context(company.id):
        actions = list(AuditLog.objects.order_by("id").values_list("action", flat=True))
    assert actions[-3:] == ["create", "update", "delete"]


def test_list_has_excerpt_without_body(admin_client):
    make(admin_client, body="слово " * 100)
    row = admin_client.get(URL).json()["results"][0]
    assert "body" not in row and row["excerpt"].endswith("…") and len(row["excerpt"]) <= 241


def test_validation(admin_client):
    assert admin_client.post(URL, {"title": "  ", "body": "x"}, format="json").status_code == 400
    assert admin_client.post(URL, {"body": "x"}, format="json").status_code == 400
    big = {"title": "T", "body": "я" * 50001}
    assert admin_client.post(URL, big, format="json").status_code == 400
    assert admin_client.post(URL, {"title": "Без текста"}, format="json").status_code == 201


def test_search_and_category_filter(admin_client):
    make(admin_client, "Как оформить заказ", "Заказы", "Выберите клиента и маршрут")
    make(admin_client, "Выставление счёта", "Финансы", "Счёт выставляется по заказу")
    make(admin_client, "Общее", "", "Правила работы")

    def titles(**params):
        return [r["title"] for r in admin_client.get(URL, params).json()["results"]]

    assert titles(q="заказ") == ["Как оформить заказ", "Выставление счёта"]
    assert titles(q="счёт заказу") == ["Выставление счёта"]  # все слова
    assert titles(q="маршрут") == ["Как оформить заказ"]
    assert titles(q="финансы") == ["Выставление счёта"]  # поиск и по категории
    assert titles(category="Заказы") == ["Как оформить заказ"]
    assert titles(uncategorized="1") == ["Общее"]
    assert titles(q="нет такого") == []
    cats = admin_client.get(f"{URL}categories/").json()
    assert cats == [
        {"name": "", "count": 1},
        {"name": "Заказы", "count": 1},
        {"name": "Финансы", "count": 1},
    ]


def test_permissions_by_role(admin_client, company):
    article = make(admin_client)
    _, manager = client_with_role(company, "Менеджер")  # knowledge.view
    assert manager.get(URL).status_code == 200
    assert manager.get(f"{URL}{article['id']}/").status_code == 200
    assert manager.get(f"{URL}categories/").status_code == 200
    assert manager.post(URL, {"title": "x"}, format="json").status_code == 403
    assert manager.patch(f"{URL}{article['id']}/", {"title": "x"}, format="json").status_code == 403
    assert manager.delete(f"{URL}{article['id']}/").status_code == 403
    _, observer = client_with_role(company, "Наблюдатель")
    assert observer.get(URL).status_code == 200
    assert observer.post(URL, {"title": "x"}, format="json").status_code == 403
    _, driver = client_with_role(company, "Водитель")
    assert driver.get(URL).status_code == 403
    assert driver.get(f"{URL}categories/").status_code == 403


def test_custom_role_can_edit(admin_client, company):
    with tenant_context(company.id):
        Role.objects.create(
            name="Редактор", permissions=["knowledge.view", "knowledge.create", "knowledge.update"]
        )
    _, editor = client_with_role(company, "Редактор")
    article = make(editor)
    assert (
        editor.patch(f"{URL}{article['id']}/", {"category": "Новая"}, format="json").status_code
        == 200
    )
    assert editor.delete(f"{URL}{article['id']}/").status_code == 403


def test_other_company_isolated(admin_client, make_company):
    article = make(admin_client)
    _, _, other = make_company("Other Co")
    assert other.get(URL).json()["count"] == 0
    assert other.get(f"{URL}{article['id']}/").status_code == 404
    assert other.delete(f"{URL}{article['id']}/").status_code == 404
