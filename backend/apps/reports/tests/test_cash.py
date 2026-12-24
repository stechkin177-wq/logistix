"""Остаток наличных: поиск причины разницы, решения офиса, удержание в зарплате."""

import json
from datetime import date

import pytest

from apps.core.tenancy import tenant_context
from apps.finance.models import ExchangeRate
from apps.reports import cash, payroll, services
from apps.reports.models import ReportCashEntry, ReportLine, TripReport
from apps.reports.tests.test_reports import _complete, rc, url  # noqa: F401
from apps.reports.tests.test_sheet_report import _hb

pytestmark = pytest.mark.django_db


@pytest.fixture
def ctx(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    drv.get(url(trip))
    with tenant_context(company.pk):
        report = TripReport.objects.get(trip_id=trip["id"])
        report.values = {"cargo_intact": True}
        report.save()
        ExchangeRate.objects.create(currency=_hb("currency", "RUB"), rate="5.6", date="2026-01-01")
        yield company, api, trip, report


def sheet(report, received, remaining, *lines):
    report.sheet_header = {"cash_received": received, "cash_remaining": remaining}
    report.save()
    for amount, cur in lines:
        ReportLine.objects.create(
            report=report, category=_hb("expense_category", "ROAD"), amount=amount,
            currency=_hb("currency", cur), spent_on=date(2026, 11, 20), note="Платон",
        )  # fmt: skip
    services.submit(report)


def remark(report, cur="RUB"):
    found = [c for c in services.checks_for_office(report) if c.get("key") == f"cash:{cur}"]
    # неразрывные пробелы сумм в проверках текста не важны
    return json.loads(json.dumps(found[0]).replace("\\u00a0", " ")) if found else None


def fix(api, report, body):
    return api.post(f"/api/trip-reports/{report.pk}/fix/", body, format="json")


def decide(api, report, kind, amount="32000", cur="RUB", **extra):
    return fix(api, report, {"cash": {"kind": kind, "currency": cur, "amount": amount, **extra}})


@pytest.mark.parametrize("kind", ["expense", "handover", "shortage"])
def test_reason_closes_gap_and_can_be_undone(ctx, kind):
    _, api, _, report = ctx
    sheet(report, {"RUB": 60000}, {"RUB": 28000})
    item = remark(report)
    assert item["title"] == "Куда ушли 32 000 RUB?" and item["resolved"] is False
    assert "Получено 60 000 − расходы 0 = 60 000, на листе остаток 28 000 RUB" in item["message"]
    assert decide(api, report, kind).status_code == 200
    report.refresh_from_db()
    done = remark(report)
    assert done["resolved"] is True and done["cash"]["entries"][0]["amount"] == "32000.00"
    assert report.lines.count() == (1 if kind == "expense" else 0)
    # вторая запись по той же разнице невозможна
    assert decide(api, report, kind).status_code == 400
    undo = fix(api, report, {"undo_cash": done["cash"]["entries"][0]["id"]})
    assert undo.status_code == 200 and undo.json()["cash_entries"] == [] == undo.json()["lines"]
    assert remark(report)["resolved"] is False


def test_gap_can_be_split_and_not_exceeded(ctx):
    _, api, _, report = ctx
    sheet(report, {"RUB": 60000}, {"RUB": 28000})
    assert decide(api, report, "shortage", "32001").status_code == 400
    assert decide(api, report, "shortage", "0").status_code == 400
    assert decide(api, report, "own").status_code == 400  # денег не хватает, а не лишние
    decide(api, report, "expense", "12 000")
    assert remark(report)["title"] == "Куда ушли 20 000 RUB?"
    decide(api, report, "shortage", "20000")
    assert remark(report)["resolved"] is True


def test_as_is_does_not_close_cash_gap(ctx):
    _, api, _, report = ctx
    sheet(report, {"RUB": 60000}, {"RUB": 28000})
    assert fix(api, report, {"resolve": "cash:RUB"}).status_code == 200
    report.refresh_from_db()
    assert remark(report)["resolved"] is False


def test_misread_remaining_is_corrected(ctx):
    _, api, _, report = ctx
    sheet(report, {"RUB": 60000}, {"RUB": 28000}, (32500, "RUB"))
    assert remark(report)["title"] == "Откуда лишние 500 RUB?"
    body = {"target": "cash", "key": "cash_remaining", "currency": "RUB", "value": "27 500"}
    assert fix(api, report, {"set": body}).status_code == 200
    report.refresh_from_db()
    assert remark(report) is None
    assert fix(api, report, {"set": {**body, "value": "NaN"}}).status_code == 400


def test_exchange_matched_by_rate_is_recorded_on_submit(ctx):
    _, api, _, report = ctx
    # не хватает 32 000 RUB, лишние 178 000 KZT: курс 5,5625 при официальном 5,6
    sheet(report, {"RUB": 60000, "KZT": 100000}, {"RUB": 28000, "KZT": 78000}, (200000, "KZT"))
    entry = report.cash_entries.get()
    assert entry.auto and entry.kind == "exchange" and entry.to_amount == 178000
    assert remark(report)["resolved"] and remark(report, "KZT")["resolved"]
    assert sum(1 for c in report.checks if c["level"] == "warning" and not c["resolved"]) == 0
    fix(api, report, {"undo_cash": entry.pk})  # офис не согласен: остаётся только подсказка
    hint = remark(report)["cash"]["hints"][0]
    assert hint["label"] == "Да, обмен 32 000 RUB → 178 000 KZT"
    back = remark(report, "KZT")["cash"]["hints"][0]
    assert back["label"] == hint["label"]
    assert fix(api, report, back["body"]).status_code == 200
    assert remark(report)["resolved"] and remark(report, "KZT")["resolved"]


def test_far_rate_is_only_suggested_or_silent(ctx):
    _, _, _, report = ctx
    sheet(report, {"RUB": 10000, "KZT": 0}, {"RUB": 0, "KZT": 0}, (50000, "KZT"))
    assert report.cash_entries.count() == 0  # 10,7 % от курса - сами не закрываем
    assert len(remark(report)["cash"]["hints"]) == 1
    report.lines.update(amount=30000)
    assert remark(report)["cash"]["hints"] == []


def test_other_currency_expenses_without_cash_are_suggested(ctx):
    _, api, _, report = ctx
    sheet(report, {"RUB": 60000}, {"RUB": 28000}, (2490000, "KZT"))
    assert report.cash_entries.count() == 0
    hint = remark(report)["cash"]["hints"][0]
    assert "32 000 RUB ≈ 179 200 KZT" in hint["text"]
    assert fix(api, report, hint["body"]).status_code == 200
    assert remark(report)["resolved"] is True and remark(report, "KZT") is None


def test_line_with_wrong_currency_is_found_by_exact_sum(ctx):
    _, api, _, report = ctx
    sheet(report, {"RUB": 60000}, {"RUB": 28000}, (32000, "KZT"))
    hint = remark(report)["cash"]["hints"][0]
    assert hint["label"] == "Да, это 32 000 RUB"
    fix(api, report, hint["body"])
    assert report.lines.get().currency.code == "RUB" and remark(report) is None


def test_no_rate_no_guess(ctx):
    _, _, _, report = ctx
    ExchangeRate.objects.all().delete()
    sheet(report, {"RUB": 60000}, {"RUB": 28000}, (2490000, "KZT"))
    assert remark(report)["cash"]["hints"] == []


def test_reject_drops_decisions(ctx):
    company, api, _, report = ctx
    sheet(report, {"RUB": 60000}, {"RUB": 28000})
    decide(api, report, "expense", "2000")
    decide(api, report, "shortage", "30000")
    report.refresh_from_db()
    services.review(report, accept=False, user=None, note="где чек")
    assert report.cash_entries.count() == 0 and report.lines.count() == 0


def test_driver_sees_no_money_decisions(rc):  # noqa: F811
    """Долг компании, недостачи и замечания сверки - только для офиса."""
    company, api, _, drv, trip = rc
    drv.get(url(trip))
    with tenant_context(company.pk):
        report = TripReport.objects.get(trip_id=trip["id"])
        report.values = {"cargo_intact": True}
        sheet(report, {"KZT": 10000}, {"KZT": 0}, (10400, "KZT"))
        assert decide(api, report, "own", "400", "KZT").status_code == 200
    seen = drv.get(url(trip)).json()["report"]
    assert seen["checks"] == [] == seen["cash_entries"] == seen["advances"]
    assert seen["warnings"] == 0 == seen["notes"]
    office = api.get(f"/api/trip-reports/{report.pk}/").json()
    assert office["cash_entries"][0]["kind"] == "own" and office["checks"]


def test_shortage_and_own_money_change_salary_after_accept(ctx):
    company, api, trip, report = ctx
    sheet(report, {"RUB": 60000, "KZT": 10000}, {"RUB": 28000, "KZT": 0}, (10400, "KZT"))
    decide(api, report, "shortage")
    assert decide(api, report, "own", "400", "KZT").status_code == 200
    _complete(company, trip)
    day = TripReport.objects.get().trip.completed_at.date()
    assert payroll.payroll(day)[0]["shortages"] == {}  # отчёт ещё не принят
    api.put("/api/driver-rates/", {"driver": report.driver_id, "currency": "KZT",
                                   "per_trip": "1000"}, format="json")  # fmt: skip
    report.refresh_from_db()
    services.review(report, accept=True, user=None)
    row = payroll.payroll(day)[0]
    assert row["shortages"] == {"RUB": 32000.0} and row["own"] == {"KZT": 400.0}
    assert row["shortages_total"] == 179200.0  # 32 000 RUB по курсу 5,6
    assert row["to_pay"] == 1000 - 179200 + 400
    assert all(c["resolved"] for c in report.checks if c["level"] == "warning")
    assert decide(api, report, "shortage").status_code == 400  # принятый отчёт закрыт


def test_money_format():
    from decimal import Decimal

    assert cash.money(Decimal("12500.50")) == "12\u00a0500,5" and cash.money(Decimal(0)) == "0"
    assert ReportCashEntry.KINDS[3][1] == "Недостача водителя"


def test_empty_remaining_is_asked(ctx):
    _, api, _, report = ctx
    sheet(report, {"RUB": 60000}, {}, (32000, "RUB"))
    item = remark(report)
    assert item["title"] == "Какой остаток RUB?" and item["cash"]["remaining"] is None
    assert "Получено 60 000 − расходы 32 000 = 28 000 RUB" in item["message"]
    fix(api, report, {"resolve": "cash:RUB"})
    report.refresh_from_db()
    assert remark(report)["resolved"] is False  # «как есть» не принимается
    body = {"target": "cash", "key": "cash_remaining", "currency": "RUB"}
    assert fix(api, report, {"set": {**body, "value": "0"}}).status_code == 200
    report.refresh_from_db()
    assert remark(report)["title"] == "Куда ушли 28 000 RUB?"
    fix(api, report, {"set": {**body, "value": "28000"}})
    report.refresh_from_db()
    assert remark(report) is None


def test_empty_remaining_is_silent_when_all_spent(ctx):
    _, _, _, report = ctx
    sheet(report, {"RUB": 60000}, {}, (60000, "RUB"))
    assert remark(report) is None


def test_zero_remaining_is_kept_from_sheet():
    from apps.reports.sheet import _header_of

    raw = {"cash_received": {"KZT": 0, "RUB": 60000}, "cash_remaining": {"RUB": 0, "KZT": None}}
    assert _header_of(raw) == {"cash_received": {"RUB": 60000}, "cash_remaining": {"RUB": 0}}


# --- остаток есть, «получено» пусто ---


def asked(report, cur="RUB"):
    found = [c for c in services.checks_for_office(report) if c.get("key") == f"cash_in:{cur}"]
    return json.loads(json.dumps(found[0]).replace("\\u00a0", " ")) if found else None


def set_cash(api, report, key, value, cur="RUB"):
    body = {"target": "cash", "key": key, "currency": cur, "value": value}
    out = fix(api, report, {"set": body})
    report.refresh_from_db()
    return out


def test_empty_received_is_asked(ctx):
    _, api, _, report = ctx
    sheet(report, {}, {"RUB": 28000}, (32000, "RUB"))
    item = asked(report)
    assert item["title"] == "Сколько RUB получил водитель?" and item["cash"]["received"] is None
    assert "Расходы 32 000 + остаток 28 000 = 60 000 RUB" in item["message"]
    assert not item["resolved"] and remark(report) is None
    # остаток не ноль: «наличных не было» не принимается
    assert fix(api, report, {"resolve": "cash_in:RUB"}).status_code == 400
    # получил больше расчётного - появляется недостача, которой раньше не было видно
    assert set_cash(api, report, "cash_received", "65000").status_code == 200
    assert asked(report) is None and remark(report)["title"] == "Куда ушли 5 000 RUB?"
    set_cash(api, report, "cash_received", "60000")
    assert remark(report) is None


def test_received_nothing_leads_to_exchange(ctx):
    _, api, _, report = ctx
    sheet(report, {"KZT": 178000}, {"KZT": 0, "RUB": 2000}, (30000, "RUB"))
    assert asked(report)
    set_cash(api, report, "cash_received", "0")
    hint = remark(report)["cash"]["hints"][0]
    assert hint["label"] == "Да, обмен 178 000 KZT → 32 000 RUB"
    assert fix(api, report, hint["body"]).status_code == 200
    assert remark(report)["resolved"] and remark(report, "KZT")["resolved"]


def test_zero_remaining_paid_by_card(ctx):
    _, api, _, report = ctx
    sheet(report, {}, {"RUB": 0, "KZT": 0}, (5000, "RUB"))
    assert asked(report, "KZT") is None  # ни расходов, ни остатка - спрашивать не о чем
    assert not asked(report)["resolved"]
    assert fix(api, report, {"resolve": "cash_in:RUB"}).status_code == 200
    report.refresh_from_db()
    assert asked(report)["resolved"] and report.cash_entries.count() == 0


def test_transfers_from_sheet_are_offered(ctx):
    from apps.reports.tests.test_sheet_report import make_sheet

    company, _, trip, report = ctx
    raw = {"transfers": [
        {"amount": 20000, "currency": "руб."}, {"amount": "45 000", "currency": "RUB"},
        {"amount": 9, "currency": None}, "мусор",
    ]}  # fmt: skip
    doc = make_sheet(company, trip["id"], {"raw": raw})
    doc.trip_report = report
    doc.save()
    sheet(report, {}, {"RUB": 28000}, (32000, "RUB"))
    item = asked(report)
    assert item["cash"]["transfer"] == "65000" and "Есть переводы: 65 000 RUB" in item["message"]
