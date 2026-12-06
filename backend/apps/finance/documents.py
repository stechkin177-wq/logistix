"""Поставщик документов модуля finance: акт сверки взаиморасчётов (вид reconcile_act).

Субъект - контрагент: ``forwarding.client`` (расчёты с покупателем) или ``forwarding.carrier``
(расчёты с поставщиком-перевозчиком). Период и валюта передаются параметрами выдачи
(date_from, date_to, currency). Данные - из ``counterparty_ledger`` (выставленные счета и оплаты).
Выдача требует модуль finance и право finance.view; журнал, номер, снимок и скачивание - общие.
"""

from datetime import date
from decimal import Decimal

from apps.documents.context import _company as company_block
from apps.documents.context import _date, _money, _party, _words
from apps.documents.errors import DocumentError
from apps.documents.providers import DocumentProvider
from apps.forwarding.models import Carrier, Client

from .counterparty_ledger import ROLE_CARRIER, build_ledger

ROLE_NAMES = {
    "client": {"ru": "Клиент", "kk": "Клиент"},
    "carrier": {"ru": "Перевозчик", "kk": "Тасымалдаушы"},
}


def _parse_day(value, field: str) -> date:
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        raise DocumentError(
            "params_invalid", f"Укажите дату в формате ГГГГ-ММ-ДД: {field}."
        ) from None


def _note(role: str, balance: Decimal, company: str, language: str) -> str:
    """Чья задолженность: знак сальдо в сторону «естественной» задолженности контрагента."""
    kk = language == "kk"
    if balance == 0:
        return "Өзара берешек жоқ" if kk else "Взаиморасчёты завершены, задолженности нет"
    owes_us = (balance > 0) == (role != ROLE_CARRIER)  # клиент должен нам / перевозчик нам должен
    if kk:
        return (
            f"Контрагенттің {company} алдындағы берешегі"
            if owes_us
            else f"{company} берешегі контрагент алдында"
        )
    return (
        f"Задолженность контрагента в пользу {company}"
        if owes_us
        else f"Задолженность {company} в пользу контрагента"
    )


class FinanceReconcileProvider(DocumentProvider):
    module_code = "finance"
    subject_types = ("forwarding.client", "forwarding.carrier")
    kinds = ("reconcile_act",)
    uses_params = True

    def required_permission(self, kind):
        return "finance.view"

    def load_subject(self, subject_type, subject_id):
        model = Carrier if subject_type == "forwarding.carrier" else Client
        return model.objects.filter(pk=subject_id).first()

    def build_context(self, kind, subject, language, params=None):
        params = params or {}
        if not params.get("date_from") or not params.get("date_to"):
            raise DocumentError(
                "params_invalid", "Укажите период акта сверки: даты начала и конца."
            )
        day_from = _parse_day(params["date_from"], "date_from")
        day_to = _parse_day(params["date_to"], "date_to")
        ledger = build_ledger(
            subject, date_from=day_from, date_to=day_to, currency=params.get("currency")
        )
        role, code = ledger["role"], ledger["currency"]
        company = company_block()["name"]
        closing = ledger["closing"]
        return {
            "counterparty": _party(subject, code),
            "reconcile": {
                "role": ROLE_NAMES[role]["kk" if language == "kk" else "ru"],
                "date_from": _date(day_from),
                "date_to": _date(day_to),
                "currency": code,
                "opening": _money(abs(ledger["opening"])),
                "opening_note": _note(role, ledger["opening"], company, language),
                "turnover_debit": _money(ledger["turnover_debit"]),
                "turnover_credit": _money(ledger["turnover_credit"]),
                "closing": _money(abs(closing)),
                "closing_note": _note(role, closing, company, language),
                "closing_words": _words(abs(closing), code, language),
                "rows": [
                    {
                        "n": str(n),
                        "date": _date(row["date"]),
                        "document": row["document"],
                        "debit": _money(row["debit"]) if row["debit"] else "",
                        "credit": _money(row["credit"]) if row["credit"] else "",
                        "balance": _money(row["balance"]),
                    }
                    for n, row in enumerate(ledger["rows"], start=1)
                ],
            },
        }


RECONCILE_PROVIDER = FinanceReconcileProvider()
