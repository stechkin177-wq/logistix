"""Валюта строк листа: чтение, вопрос человеку, исправление принятых отчётов."""

import pytest

from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import tenant_context
from apps.finance.models import Expense
from apps.ocr.currency import detect
from apps.reports.models import ReportCashEntry, ReportLine, TripReport
from apps.reports.sheet import attach_sheet, detach_doc
from apps.reports.tests.test_reports import rc, url  # noqa: F401
from apps.reports.tests.test_sheet_report import ctx, make_sheet  # noqa: F401

pytestmark = pytest.mark.django_db
URL = "/api/trip-reports/currency/"


@pytest.mark.parametrize(
    ("kw", "want"),
    [
        ({"cell": "руб."}, ("RUB", "written")),
        ({"cell": "р"}, ("RUB", "written")),
        ({"cell": "бел.руб"}, ("BYN", "written")),
        ({"cell": "тг"}, ("KZT", "written")),
        ({"cell": "Евро"}, ("EUR", "written")),
        ({"texts": ["Лукойл 5000 руб"]}, ("RUB", "written")),
        ({"texts": ["замена трубки"]}, ("KZT", "unknown")),
        ({"texts": ["ДТ евро 5"]}, ("KZT", "unknown")),
        ({"country": "RU"}, ("RUB", "country")),
        ({"country": "BY"}, ("BYN", "country")),
        ({"texts": ["АЗС Китай"]}, ("CNY", "country")),
        ({"amount": 9000, "liters": 120}, ("RUB", "price")),
        ({"amount": 37355, "liters": 120}, ("KZT", "price")),
        ({"price": 7}, ("CNY", "price")),
        ({"amount": 180, "liters": 120}, ("KZT", "unknown")),  # 1,5 - евро, доллар
        ({"amount": 9000}, ("KZT", "unknown")),
        # написанное важнее цены: расхождение увидит сверка
        ({"cell": "KZT", "amount": 9000, "liters": 120}, ("KZT", "written")),
    ],
)
def test_detect(kw, want):
    assert detect(**kw) == want


def raw(**sections):
    return {"raw": sections}


def fuel(**kw):
    return {"date": "18.11", "liters": 120, "amount": 9000, "currency": None, **kw}


def codes(report):
    return [x.currency.code for x in report.lines.order_by("position")]


def flags(report):
    return ["валюта не указана" in x.flags for x in report.lines.order_by("position")]


def test_fuel_currency_from_price_and_word(ctx):  # noqa: F811
    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"], raw(fuel_tractor=[
        fuel(), fuel(amount=37000), fuel(currency="руб."), fuel(liters=None),
    ])))  # fmt: skip
    assert codes(report) == ["RUB", "KZT", "RUB", "KZT"]
    assert flags(report) == [False, False, False, True]


def test_other_lines_asked_only_on_foreign_trip(ctx):  # noqa: F811
    company, report, trip = ctx
    attach_sheet(
        report,
        make_sheet(company, trip["id"], raw(car_costs=[{"description": "Мойка", "amount": 500}])),
    )
    assert flags(report) == [False]
    # вторая страница с рублями: теперь мойка под вопросом, без неё - снова нет
    page = make_sheet(
        company, trip["id"], raw(expenses={"RUB": [{"amount": 90, "description": "Душ"}]})
    )
    attach_sheet(report, page)
    assert flags(report) == [True, False]
    detach_doc(report, page)
    assert flags(report) == [False]


def test_currency_missing_in_handbook_is_not_lost(ctx):  # noqa: F811
    company, report, trip = ctx
    HandbookValue.objects.filter(handbook__code="currency", code="BYN").delete()
    attach_sheet(
        report, make_sheet(company, trip["id"], raw(fuel_tractor=[fuel(currency="бел.руб")]))
    )
    assert codes(report) == ["KZT"] and flags(report) == [True]


def submitted(report, header=None):
    report.status, report.sheet_header = "submitted", header or {}
    report.save()


def check_of(report):
    from apps.reports.services import checks_for_office

    return [c for c in checks_for_office(report) if c["code"] == "currency"]


def test_office_is_asked_and_answers(ctx, rc):  # noqa: F811
    company, report, trip = ctx
    api = rc[1]
    attach_sheet(report, make_sheet(company, trip["id"], raw(fuel_tractor=[fuel(liters=None)])))
    submitted(report)
    [c] = check_of(report)
    assert c["title"] == "В какой валюте?" and len(c["options"]) >= 4
    rub = next(o for o in c["options"] if o["label"].endswith("RUB"))
    r = api.post(
        f"/api/trip-reports/{report.pk}/fix/",
        {"set": rub["set"], "resolve": c["key"]},
        format="json",
    )
    assert r.status_code == 200, r.content
    assert codes(report) == ["RUB"] and check_of(report) == []


def test_driver_answer_closes_question(ctx):  # noqa: F811
    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"], raw(fuel_tractor=[fuel(liters=None)])))
    report.lines.update(driver_confirmed=True)
    submitted(report)
    assert check_of(report) == []


def test_written_currency_against_price(ctx):  # noqa: F811
    """Ручная или прочитанная заправка по 75 «тенге» за литр - почти наверняка рубли."""
    company, report, trip = ctx
    attach_sheet(report, make_sheet(company, trip["id"], raw(fuel_tractor=[fuel(currency="KZT")])))
    submitted(report)
    [c] = check_of(report)
    assert c["title"] == "Проверьте валюту" and "75 за литр похоже на RUB" in c["message"]
    assert [o["set"]["value"] for o in c["options"]] == ["RUB", "KZT"]


# --- принятые отчёты ---


@pytest.fixture
def old(ctx, rc):  # noqa: F811
    """Отчёт принят до исправления: рубли и заправка записаны тенге и уже в учёте."""
    from apps.finance.models import ExchangeRate
    from apps.reports.tests.test_payroll import _hb

    company, report, trip = ctx
    ExchangeRate.objects.create(currency=_hb("currency", "RUB"), rate="5.6", date="2026-01-01")
    attach_sheet(report, make_sheet(company, trip["id"], raw(
        fuel_tractor=[fuel(), fuel(amount=37000)],
        main_expenses=[{"category": "Платные дороги", "country": "RU", "amount": 1500}],
    )))  # fmt: skip
    for line in report.lines.all():
        line.currency = _hb("currency", "KZT")
        line.read_value = {**line.read_value, "currency": "KZT"}
        line.read_value.pop("currency_by")
        line.save()
    report.status = "accepted"
    report.save()
    moved = rc[1].post(f"/api/trip-reports/{report.pk}/to-expenses/")
    assert len(moved.json()["created"]) == 3
    return company, report, rc[1]


def active(report):
    rows = Expense.objects.filter(trip=report.trip, status="active").order_by("-amount")
    return [(int(e.amount), e.currency.code) for e in rows]


def test_accepted_report_fixed_after_decision(old):
    company, report, api = old
    rows = api.get(URL).json()["results"]
    assert [(r["title"], r["currency"], r["options"]) for r in rows] == [
        ("Заправка тягача, 120 л", "KZT", ["RUB"]), ("Платные дороги", "KZT", ["RUB"]),
    ]  # fmt: skip
    assert active(report) == [(37000, "KZT"), (9000, "KZT"), (1500, "KZT")]  # просмотр не меняет
    first, second = rows
    done = api.post(URL, {"items": [{"line": first["line"], "currency": "RUB"}]}, format="json")
    assert done.json() == {"fixed": 1, "returned": [], "errors": []}, done.content
    assert active(report) == [(37000, "KZT"), (9000, "RUB"), (1500, "KZT")]
    fixed = Expense.objects.get(trip=report.trip, status="active", currency__code="RUB")
    assert fixed.base_amount == 50400 and fixed.category.code == "FUEL"
    assert ReportLine.objects.get(pk=first["line"]).expense_id == fixed.pk
    # повтор ничего не удваивает; «оставить как есть» убирает строку из списка
    again = api.post(URL, {"items": [{"line": first["line"], "currency": "RUB"}]}, format="json")
    assert again.json()["fixed"] == 0 and len(active(report)) == 3
    keep = api.post(URL, {"items": [{"line": second["line"], "currency": "KZT"}]}, format="json")
    assert keep.json()["fixed"] == 0 and api.get(URL).json()["results"] == []
    assert (1500, "KZT") in active(report)


def test_manual_cash_decision_sends_back_to_review(old):
    from apps.reports.tests.test_payroll import _hb

    company, report, api = old
    # недостача посчитана, пока 9000 рублей числились тенге
    report.sheet_header = {"cash_received": {"KZT": 50000}, "cash_remaining": {"KZT": 0}}
    report.save()
    ReportCashEntry.objects.create(
        report=report, kind="shortage", amount=2500, currency=_hb("currency", "KZT")
    )
    line = api.get(URL).json()["results"][0]["line"]
    r = api.post(URL, {"items": [{"line": line, "currency": "RUB"}]}, format="json").json()
    assert r["fixed"] == 1 and r["returned"] == [report.trip.number]
    report.refresh_from_db()
    assert report.status == "submitted" and report.cash_entries.count() == 1
    # расходы уже в учёте: водителю не вернуть, повторно не создать
    review = f"/api/trip-reports/{report.pk}/review/"
    bad = api.post(review, {"decision": "reject", "note": "х"}, format="json")
    assert bad.status_code == 400
    # разницу в новых валютах решает офис
    for body in (
        {"cash": {"kind": "shortage", "currency": "KZT", "amount": "9000"}},
        {"resolve": "cash_in:RUB"},
    ):
        fixed = api.post(f"/api/trip-reports/{report.pk}/fix/", body, format="json")
        assert fixed.status_code == 200, fixed.content
    ok = api.post(review, {"decision": "accept", "transfer": True}, format="json")
    assert ok.json()["created"] == [] and len(active(report)) == 3


def test_closed_period_is_reported(old):
    company, report, api = old
    line = api.get(URL).json()["results"][0]
    from unittest.mock import patch

    from apps.finance.errors import FinanceError

    with patch(
        "apps.finance.expenses.create_expense", side_effect=FinanceError("x", "Период закрыт")
    ):
        r = api.post(URL, {"items": [{"line": line["line"], "currency": "RUB"}]}, format="json")
    assert r.json()["fixed"] == 0 and r.json()["errors"][0]["detail"] == "Период закрыт"
    assert len(active(report)) == 3  # прежний расход на месте


def test_other_company_and_bad_input(old, make_company):
    from apps.reports.tests.test_reports import app_company

    company, report, api = old
    _, _, other = app_company(make_company, "Other")
    line = api.get(URL).json()["results"][0]["line"]
    assert other.get(URL).json()["results"] == []
    assert other.post(
        URL, {"items": [{"line": line, "currency": "RUB"}]}, format="json"
    ).json()["fixed"] == 0  # fmt: skip
    for bad in ({}, {"items": [{"line": "x"}]}, {"items": [{"line": line, "currency": "ZZZ"}]}):
        assert api.post(URL, bad, format="json").status_code == 400
    with tenant_context(company.pk):
        assert TripReport.objects.get(pk=report.pk).status == "accepted"
