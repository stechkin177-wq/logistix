"""Деньги рейса с телефона: переводы, обмен, остаток прошлого рейса, долг водителю, суточные."""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.core.handbooks.models import HandbookValue
from apps.core.tenancy import tenant_context
from apps.drivers.tests.test_mobile import trip_for
from apps.forwarding.models import Trip
from apps.reports import cash, chat, payroll, services, trip_data
from apps.reports.models import (
    ReportCashEntry,
    ReportingSettings,
    ReportLine,
    ReportMove,
    TripReport,
)
from apps.reports.sheet import attach_sheet
from apps.reports.tests.test_reports import rc, url  # noqa: F401
from apps.reports.tests.test_sheet_report import make_sheet

pytestmark = pytest.mark.django_db
DAY = "2026-11-20"


def spend(amount, currency, note="Стоянка", **extra):
    return {"kind": "expense", "amount": amount, "currency": currency, "note": note,
            "spent_on": DAY, **extra}  # fmt: skip


def move(kind, amount, currency, **extra):
    return {"kind": kind, "amount": amount, "currency": currency, "on": DAY, **extra}


def send(drv, trip, submit=True, **body):
    body = {"values": {"cargo_intact": True}, **body}
    call = drv.post if submit else drv.put
    r = call(url(trip, "submit/" if submit else ""), body, format="json")
    assert r.status_code == 200, r.content
    return r.json()


def finish(company, trip, code="COMPLETED", when=None):
    with tenant_context(company.pk):
        status = HandbookValue.objects.get(handbook__code="trip_status", code=code)
        done = (when or timezone.now()) if code == "COMPLETED" else None
        Trip.objects.filter(pk=trip["id"]).update(status=status, completed_at=done)


def office(api, report, **review):
    detail = api.get(f"/api/trip-reports/{report['id']}/")
    assert detail.status_code == 200, detail.content
    if not review:
        return detail.json()
    r = api.post(f"/api/trip-reports/{report['id']}/review/", review, format="json")
    assert r.status_code == 200, r.content
    return r.json()


def rows(body):
    return {r["currency"]: r for r in body["money"]}


def test_real_sheet_numbers_three_currencies(rc):  # noqa: F811
    """Настоящий лист: рубли сходятся до округления, в тенге и юанях водитель тратил свои."""
    _, api, _, drv, trip = rc
    report = send(
        drv, trip,
        moves=[
            move("cash", "200000", "RUB"), move("transfer", "35000", "RUB"),
            move("transfer", "10000", "RUB"), move("cash", "100000", "KZT"),
            move("transfer", "122000", "KZT"), move("cash", "1000", "CNY"),
        ],
        lines=[spend("237201.61", "RUB"), spend("235006", "KZT"), spend("2286", "CNY")],
        trip_data={"remaining": {"RUB": "7800", "KZT": "0", "CNY": "0"}},
    )  # fmt: skip
    assert report["money"] == [] and report["checks"] == []  # водителю расчёт не показываем
    money = rows(office(api, report))
    assert money["RUB"]["state"] == "ok" and money["RUB"]["expected"] == "7798.39"
    assert (money["KZT"]["state"], money["KZT"]["diff"]) == ("debt", "-13006.00")
    assert (money["CNY"]["state"], money["CNY"]["diff"]) == ("debt", "-1286.00")


def test_debt_goes_to_salary_and_remaining_to_next_trip(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    rate = {"driver": driver.pk, "currency": "KZT", "per_trip": "250000"}
    assert api.put("/api/driver-rates/", rate, format="json").status_code == 200
    finish(company, trip, when=timezone.now() - timedelta(days=1))
    report = send(
        drv, trip,
        moves=[move("cash", "222000", "KZT"), move("transfer", "60000", "RUB")],
        lines=[spend("235000", "KZT"), spend("32350", "RUB")],
        trip_data={"remaining": {"KZT": "0", "RUB": "27650"}},
    )  # fmt: skip
    assert office(api, report)["salary"] == {
        "amount": 250000.0, "currency": "KZT", "debts": [{"amount": 13000.0, "currency": "KZT"}],
        "shortages": [], "advances": [], "to_pay": 263000.0, "km": 0, "days": 1, "issues": [],
    }  # fmt: skip
    # следующий рейс уже идёт, когда офис принимает отчёт
    after = trip_for(api, company, driver)
    finish(company, after, "IN_PROGRESS")
    bad = api.post(
        f"/api/trip-reports/{report['id']}/review/",
        {"decision": "accept", "leave": {"RUB": {"carry": "20000", "desk": "1"}}}, format="json",
    )
    assert bad.status_code == 400
    done = office(api, report, decision="accept", leave={"RUB": {"carry": "20000"}})
    assert rows(done)["RUB"]["next_trip"] == "20000.00" and rows(done)["RUB"]["desk"] == "7650.00"
    body = drv.get(url(after)).json()["report"]
    assert [(m["kind"], m["amount"], m["currency"]) for m in body["moves"]] == [
        ("carry", "20000.00", "RUB")
    ]
    with tenant_context(company.pk):
        row = payroll.payroll(date.today(), driver.pk)[0]
        assert row["own"] == {"KZT": 13000.0} and row["to_pay"] == 263000.0
    # черновик телефона не стирает и не задваивает остаток прошлого рейса
    again = send(drv, after, submit=False, moves=[*body["moves"], move("cash", "5", "RUB")])
    assert sorted(m["kind"] for m in again["moves"]) == ["carry", "cash"]
    assert len(drv.get(url(after)).json()["report"]["moves"]) == 2


def test_salary_days_come_from_report_dates(rc):  # noqa: F811
    """Кнопку «Выехал» не нажали, завершили через два дня: дни зарплаты - по датам отчёта."""
    company, api, driver, drv, trip = rc
    rate = {"driver": driver.pk, "currency": "KZT", "per_day": "5000"}
    assert api.put("/api/driver-rates/", rate, format="json").status_code == 200
    today = timezone.localdate()
    finish(company, trip)
    dates = {"departed_on": str(today - timedelta(days=11)),
             "arrived_on": str(today - timedelta(days=2))}  # fmt: skip
    report = send(drv, trip, trip_data=dates)
    pay = office(api, report)["salary"]
    assert (pay["days"], pay["amount"], pay["issues"]) == (10, 50000.0, [])


def test_carry_waits_for_departure(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    finish(company, trip)
    report = send(drv, trip, moves=[move("cash", "900", "CNY")], lines=[],
                  trip_data={"remaining": {"CNY": "900"}})  # fmt: skip
    after = trip_for(api, company, driver)
    office(api, report, decision="accept")  # без выбора весь остаток идёт в следующий рейс
    assert drv.get(url(after)).json()["report"]["moves"] == []
    r = drv.post(f"/api/driver/trips/{after['id']}/action/", {"action": "start"}, format="json")
    assert r.status_code == 200, r.content
    assert [m["amount"] for m in drv.get(url(after)).json()["report"]["moves"]] == ["900.00"]


def test_exchange_and_currencies_do_not_offset(rc):  # noqa: F811
    _, api, _, drv, trip = rc
    report = send(
        drv, trip,
        moves=[move("cash", "100000", "KZT"),
               move("exchange", "50000", "KZT", to_amount="700", to_currency="CNY")],
        lines=[spend("60000", "KZT"), spend("500", "CNY")],
        trip_data={"remaining": {"KZT": "0", "CNY": "200"}},
    )  # fmt: skip
    money = rows(office(api, report))
    assert (money["KZT"]["state"], money["KZT"]["diff"]) == ("debt", "-10000.00")
    assert money["CNY"]["state"] == "ok"  # долг в тенге и остаток в юанях не зачитываются
    bad = move("exchange", "1", "KZT", to_amount="1", to_currency="KZT")
    r = drv.put(url(trip), {"moves": [bad]}, format="json")
    assert r.status_code == 400


def test_missing_and_extra_money_ask_office(rc):  # noqa: F811
    _, api, _, drv, trip = rc
    report = send(
        drv, trip, moves=[move("cash", "50000", "RUB"), move("cash", "100", "USD")],
        lines=[spend("10000", "RUB")], trip_data={"remaining": {"RUB": "30000", "USD": "150"}},
    )  # fmt: skip
    body = office(api, report)
    assert rows(body)["RUB"]["state"] == "lack" and rows(body)["USD"]["state"] == "excess"
    fix = f"/api/trip-reports/{report['id']}/fix/"
    forgot = {"cash": {"kind": "transfer", "currency": "USD", "amount": "50"}}
    assert rows(api.post(fix, forgot, format="json").json())["USD"]["state"] == "ok"
    lost = {"cash": {"kind": "shortage", "currency": "RUB", "amount": "10000"}}
    body = api.post(fix, lost, format="json").json()
    assert rows(body)["RUB"]["state"] == "ok"
    assert body["salary"]["shortages"] == [{"amount": 10000.0, "currency": "RUB"}]


def test_fuel_card_has_no_money_and_no_expense(rc):  # noqa: F811
    company, api, _, drv, trip = rc
    fuel = {"kind": "fuel", "liters": "733.46", "fuel_card": True, "reefer": True, "spent_on": DAY,
            "country": "KZ", "city": "Павлодар"}  # fmt: skip
    report = send(drv, trip, lines=[fuel, spend("45000", "KZT", country="CN")],
                  moves=[move("transfer", "45000", "KZT")], trip_data={"remaining": {}})  # fmt: skip
    line = report["lines"][0]
    assert line["fuel_card"] and line["reefer"] and line["amount"] == "0.00"
    assert report["lines"][1]["country"] == "CN" and report["lines"][1]["category"] == "ROAD"
    body = office(api, report, decision="accept", transfer=True)
    assert len(body["created"]) == 1
    assert rows(body)["KZT"]["spent"] == "45000.00"


def test_per_diem_by_norm_hidden_from_driver(rc):  # noqa: F811
    company, api, _, drv, trip = rc
    rules = "/api/driver-rating/settings/"
    norm = [{"code": "KZ", "name": "Казахстан", "amount": "7000", "currency": "KZT"},
            {"code": "RU", "name": "Россия", "amount": "2 000", "currency": "RUB"}]  # fmt: skip
    assert api.put(rules, {"countries": norm}, format="json").status_code == 200
    assert api.put(rules, {"countries": [norm[0]] * 2}, format="json").status_code == 400
    data = {
        "departed_on": "2026-11-01", "arrived_on": "2026-11-10", "remaining": {"KZT": "0", "RUB": "0"},
        "route": [{"country": "KZ", "on": "2026-11-01"}, {"country": "RU", "on": "2026-11-04"},
                  {"country": "KZ", "on": "2026-11-09"}],
    }  # fmt: skip
    report = send(drv, trip, moves=[move("cash", "35000", "KZT"), move("cash", "10000", "RUB")],
                  lines=[], trip_data=data)  # fmt: skip
    assert report["days"] == {"KZ": 5, "RU": 5}
    assert report["lines"] == [] and report["totals"]["by_currency"] == {}
    body = office(api, report)
    assert [x["amount"] for x in body["lines"]] == ["35000.00", "10000.00"]
    assert {r["state"] for r in body["money"]} == {"ok"}
    fixed = api.post(
        f"/api/trip-reports/{report['id']}/fix/",
        {"set": {"target": "days", "key": "KZ", "value": "4"}}, format="json",
    ).json()  # fmt: skip
    assert rows(fixed)["KZT"]["spent"] == "28000.00"
    back = office(api, report, decision="reject", note="исправьте")
    assert back["lines"] == []


def test_sheet_moves_cards_dates_and_numbers(rc):  # noqa: F811
    company, api, _, drv, trip = rc
    finish(company, trip, when=timezone.now() - timedelta(days=9))
    drv.get(url(trip))
    raw = {
        "cash_received": {"RUB": "200.000", "KZT": "100 000"},
        "cash_remaining": {"RUB": "7 800", "KZT": "-"},
        "transfers": [{"date": "07.11", "amount": "35.000", "currency": "руб", "description": ""},
                      {"date": "09.11", "amount": 10000, "currency": "руб"},
                      {"date": "09.11", "amount": 122000, "currency": "тен", "description": "Kaspi"},
                      {"amount": 500, "description": "?"}],
        "fuel_tractor": [{"liters": 733.46, "note": "Павлодар"}, {"liters": 10, "price": 330}],
        "expenses": {"RUB": [{"amount": "237201,61", "description": "Платные дороги"}]},
    }  # fmt: skip
    with tenant_context(company.pk):
        report = TripReport.objects.get(trip_id=trip["id"])
        attach_sheet(report, make_sheet(company, trip["id"], {"raw": raw}))
        report.refresh_from_db()
        card, priced, road = report.lines.order_by("position")
        assert card.fuel_card and card.amount == 0 and card.liters == Decimal("733.46")
        assert priced.amount == 3300 and priced.flags
        assert road.spent_on == timezone.localdate() - timedelta(days=9)
        money = cash.balances(report)
        assert (money["RUB"].received, money["RUB"].state) == (245000, "ok")
        assert money["KZT"].received == 222500 and money["KZT"].remaining == 0
        report.values = {"cargo_intact": True}
        report.save()
        services.submit(report)
        ask = next(c for c in report.checks if c["code"] == "move_currency")
        services.apply_fix(report, {"set": ask["options"][1]["set"], "resolve": ask["key"]})
        assert not report.moves.filter(unsure=True).exists()


def test_same_sum_other_name_is_not_duplicate(rc):  # noqa: F811
    company, _, _, drv, trip = rc
    drv.get(url(trip))
    raw = {"expenses": {"RUB": [{"amount": 500, "description": "Стоянка"}]}}
    with tenant_context(company.pk):
        report = TripReport.objects.get(trip_id=trip["id"])
        attach_sheet(report, make_sheet(company, trip["id"], {"raw": raw}))
    doc_line = drv.get(url(trip)).json()["report"]["lines"]
    report = send(drv, trip, lines=[*doc_line, spend("500", "RUB", "Душ"),
                                    spend("500", "RUB", "стоянка Омск")])  # fmt: skip
    found = [c for c in TripReport.all_objects.get(pk=report["id"]).checks if c["code"] == "duplicate"]
    assert len(found) == 1 and "Омск" in found[0]["message"]


def test_form_has_chips_countries_and_byn(rc):  # noqa: F811
    _, _, _, drv, trip = rc
    send(drv, trip, submit=False, lines=[spend("1", "BYN", "Платон"), spend("2", "BYN", "Платон")])
    body = drv.get(url(trip)).json()
    assert body["form"]["chips"][0] == "Платон" and "Стоянка" in body["form"]["chips"]
    assert body["form"]["last_currency"] == "BYN" and body["form"]["reefer"] is False
    assert {"KZT", "RUB", "CNY", "USD", "EUR", "BYN"} <= {c["code"] for c in body["currencies"]}


def test_route_days_and_bad_data():
    route = [{"country": "KZ", "on": "2026-11-03"}, {"country": "CN", "on": "2026-11-05"}]
    got = trip_data.route_days(route, date(2026, 11, 1), date(2026, 11, 6))
    assert got == {"KZ": 4, "CN": 2}
    with pytest.raises(Exception, match="раньше"):
        trip_data.clean({"departed_on": "2026-11-05", "arrived_on": "2026-11-01"})


def test_chat_checks_model_answer(rc, monkeypatch):  # noqa: F811
    company, _, _, drv, trip = rc
    today = timezone.localdate().isoformat()
    reply = {
        "heard": "x", "question": "", "options": [],
        "entries": [
            {"type": "expense", "note": "Стоянка", "amount": 300, "currency": "CNY", "country": "CN"},
            {"type": "expense", "note": "Душ", "amount": -5, "currency": "CNY"},
            {"type": "fuel", "liters": 200, "fuel_card": True, "reefer": True},
            {"type": "exchange", "amount": 50000, "currency": "KZT", "to_amount": 700,
             "to_currency": "CNY", "date": "2199-01-01"},
            {"type": "salary", "amount": 1},
        ],
    }  # fmt: skip
    sent = {}
    monkeypatch.setattr(chat, "_generate", lambda parts: sent.update(parts=parts) or reply)
    r = drv.post(url(trip, "chat/"), {"text": "стоянка 300", "country": "CN", "currency": "CNY"}, format="json")
    assert r.status_code == 200, r.content
    body = r.json()
    assert [(e["type"], e["kind"]) for e in body["entries"]] == [
        ("line", "expense"), ("line", "fuel"), ("move", "exchange"),
    ]  # fmt: skip
    assert body["entries"][1]["reefer"] is False  # рефрижератора в рейсе нет
    assert body["entries"][2]["on"] == today and body["question"]
    assert "стоянка 300" in sent["parts"][1]["text"]
    with tenant_context(company.pk):
        assert not ReportLine.objects.exists() and not ReportMove.objects.exists()
    # записи чата сохраняются обычным черновиком
    lines = [e for e in body["entries"] if e["type"] == "line"]
    moves = [e for e in body["entries"] if e["type"] == "move"]
    assert len(send(drv, trip, submit=False, lines=lines, moves=moves)["moves"]) == 1
    assert drv.post(url(trip, "chat/"), {}, format="json").status_code == 400


def test_chat_without_key_is_unavailable(rc, settings):  # noqa: F811
    settings.OCR_GEMINI_KEY = ""
    _, _, _, drv, trip = rc
    assert drv.post(url(trip, "chat/"), {"text": "душ 200"}, format="json").status_code == 503


def test_reaccept_does_not_double_carry(rc):  # noqa: F811
    company, api, driver, drv, trip = rc
    finish(company, trip)
    report = send(drv, trip, moves=[move("cash", "900", "CNY")], lines=[],
                  trip_data={"remaining": {"CNY": "900"}})  # fmt: skip
    office(api, report, decision="accept")
    with tenant_context(company.pk):
        obj = TripReport.objects.get(pk=report["id"])
        cash.settle(obj, {"CNY": {"carry": "500"}})
        kinds = dict(obj.cash_entries.values_list("kind", "amount"))
        assert kinds == {ReportCashEntry.CARRY: 500, ReportCashEntry.DESK: 400}
        assert ReportingSettings.objects.count() == 1
