"""Поиск «Найти всё» (/api/search/): группы по правам и модулям, чужие компании не видны."""

import itertools

import pytest
from rest_framework.test import APIClient

from apps.core.api.auth import issue_tokens
from apps.core.models import Membership, Role, User
from apps.core.tenancy import tenant_context
from apps.forwarding.models import Carrier
from apps.forwarding.tests.test_orders import make_client
from apps.forwarding.tests.test_trips import make_cargos

pytestmark = pytest.mark.django_db
URL = "/api/search/"
_n = itertools.count(1)


def groups(api, q):
    r = api.get(URL, {"q": q})
    assert r.status_code == 200, r.content
    return {g["key"]: g for g in r.json()["groups"]}


def api_with(company, permissions):
    user = User.objects.create_user(email=f"s{next(_n)}@search.kz", password="Str0ng-pass-91")
    with tenant_context(company.id):
        role = Role.objects.create(name=f"Поиск {next(_n)}", permissions=permissions)
    Membership.objects.create(user=user, company=company, role=role)
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user, company.id)['access']}")
    return api


def test_finds_orders_cargo_and_parties(make_company):
    company, _, api = make_company("Поиск")
    client = make_client(company, "ТОО Ромашка-Восток")
    order, _ = make_cargos(company, client=client)
    with tenant_context(company.id):
        Carrier.objects.create(name="ТОО Ромашка Транс")
    found = groups(api, "ромашк")
    assert found["orders"]["items"][0]["url"] == f"/orders/{order.pk}"
    assert "ТОО Ромашка-Восток" in found["orders"]["items"][0]["subtitle"]
    assert found["clients"]["items"][0]["title"] == "ТОО Ромашка-Восток"
    assert found["carriers"]["items"][0]["title"] == "ТОО Ромашка Транс"
    assert found["consignments"]["total"] == 1  # груз - по клиенту заказа
    # по номеру заказа и по грузу
    assert groups(api, order.number)["orders"]["total"] == 1
    assert "consignments" in groups(api, "Груз 0")
    # короткий запрос - пусто, слишком длинный - ошибка
    assert groups(api, "р") == {}
    assert api.get(URL, {"q": "x" * 101}).status_code == 400


def test_other_company_and_rights_are_respected(make_company):
    company, _, api = make_company("Своя")
    other, _, other_api = make_company("Чужая")
    make_cargos(other, client=make_client(other, "ТОО Чужой клиент"))
    assert groups(api, "Чужой") == {}
    assert "orders" in groups(other_api, "Чужой")
    # без права на заказы группа заказов не показывается, клиенты - по своему праву
    narrow = api_with(other, ["clients.view"])
    found = groups(narrow, "Чужой")
    assert set(found) == {"clients"}


def test_total_counts_beyond_shown(make_company):
    company, _, api = make_company("Много")
    with tenant_context(company.id):
        for i in range(7):
            Carrier.objects.create(name=f"Перевозчик Альфа {i}")
    found = groups(api, "Альфа")["carriers"]
    assert len(found["items"]) == 5 and found["total"] == 7


def test_finds_trip_by_plate_and_cargo(make_company):
    from apps.forwarding.tests.test_trips import svc_create

    company, _, api = make_company("Рейсы")
    order, ids = make_cargos(company)
    trip = svc_create(
        company, ids, data={"vehicle_plate": "887HHH15", "driver_name": "Иван Петров"}
    )
    found = groups(api, "887 hhh")["trips"]["items"][0]
    assert found["url"] == f"/trips/{trip.pk}" and "Иван Петров" in found["subtitle"]
    assert "trips" in groups(api, order.number)  # рейс - по номеру заказа его груза


def test_finds_knowledge_mail_contracts_and_employees(make_company):
    from datetime import date

    from apps.forwarding.models import Contract
    from apps.knowledge.models import Article
    from apps.mail.models import MailMessage

    company, _, api = make_company("Всё")
    client = make_client(company, "ТОО Орион")
    with tenant_context(company.id):
        Article.objects.create(title="Как оформить CMR", body="Регламент таможни")
        MailMessage.objects.create(subject="Счёт на оплату Орион", to=["a@b.kz"])
        Contract.objects.create(client=client, number="Д-77", date=date(2026, 1, 5))
    assert groups(api, "таможни")["knowledge"]["items"][0]["title"] == "Как оформить CMR"
    assert groups(api, "оплату")["mail"]["total"] == 1
    assert groups(api, "Д-77")["contracts"]["items"][0]["url"] == f"/clients/{client.pk}"
