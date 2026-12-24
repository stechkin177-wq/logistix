"""Подтверждение компании подписью ЭЦП: SIGEX подменён, проверяем решения сервера."""

from datetime import timedelta

import pytest
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient

from apps.billing.models import Plan
from apps.core import egov, signup
from apps.core.models import Company, EgovSign, SignupContact, SignupSettings

pytestmark = pytest.mark.django_db

SIGNUP, START = "/api/auth/signup/", "/api/auth/egov/"
CHECK, RUN = "/api/auth/egov/check/", "/api/auth/egov/run/"
BIN, IIN = "123456789013", "900101300017"
HEAD, EMPLOYEE = "1.2.398.3.3.4.1.2.1", "1.2.398.3.3.4.1.2.5"
FORM = {
    "activity": "forwarder", "full_name": "Чужое Имя", "company_name": "Чужое название",
    "bin": "000000000000", "phone": "+77005550102", "password": "Solo-pass-2026!x", "consent": True,
}  # fmt: skip


def person(bin_code="", usage=HEAD, **extra):
    rdn = [("2.5.4.3", "ИВАНОВ ИВАН"), ("2.5.4.42", "ИВАНОВИЧ")]
    out = {"userId": f"IIN{IIN}", "ca": "nca", "extKeyUsages": [usage]}
    if bin_code:
        out["businessId"] = f"BIN{bin_code}"
        rdn.append(("2.5.4.10", 'Товарищество с ограниченной ответственностью "ПРИМЕР"'))
    out["subjectStructure"] = [[{"oid": o, "valueInB64": False, "value": v}] for o, v in rdn]
    return {**out, **extra}


class Sigex:
    """Ответы по порядку: приложение ещё не открыто (TimeoutError), данные взяты, подпись."""

    def __init__(self):
        self.who, self.calls = person(BIN), []
        self.data, self.sign = [{}], [self.signature()]

    @staticmethod
    def signature():
        return {"documentsToSign": [{"document": {"file": {"data": "CMS"}}}]}

    def __call__(self, url, payload=None, timeout=15):
        self.calls.append((url, payload))
        if url.endswith("/api/egovQr"):
            expire = (timezone.now() + timedelta(minutes=15)).timestamp() * 1000
            return {
                "qrCode": "QR", "dataURL": f"{egov.BASE}/d", "signURL": f"{egov.BASE}/s",
                "expireAt": expire, "eGovMobileLaunchLink": "https://m.egov.kz/m",
                "eGovBusinessLaunchLink": "https://m.egov.kz/b",
            }  # fmt: skip
        if url.endswith("/api/auth"):
            if not payload:
                return {"nonce": "bm9uY2U="}
            if isinstance(self.who, Exception):
                raise self.who
            return self.who
        reply = (self.data if url.endswith("/d") else self.sign).pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


@pytest.fixture
def sigex(monkeypatch):
    fake = Sigex()
    monkeypatch.setattr(egov, "call", fake)
    monkeypatch.setattr(egov.time, "sleep", lambda s: None)
    return fake


@pytest.fixture
def api(db, sigex):
    cache.clear()
    plan = Plan.objects.filter(code="start").first()
    plan.modules = ["logistics", "finance", "fleet", "drivers", "driver_app", "forwarding"]
    plan.save()
    SignupSettings.objects.all().delete()
    SignupSettings.objects.create(enabled=True, plan_code="start", company_plan_code="start")
    return APIClient()


def post(api, url, **data):
    return api.post(url, data, format="json")


def begin(api):
    done = post(api, START, host="site.kz")
    assert done.status_code == 201, done.content
    return done.json()["secret"]


def sign(api):
    secret = begin(api)
    assert post(api, RUN, secret=secret).status_code == 200
    return secret


def test_company_signs_and_works_at_once(api, sigex):
    sigex.data, secret = [TimeoutError(), {}], begin(api)
    assert post(api, CHECK, secret=secret).json() == {
        "status": "waiting", "running": False, "opened": False,
    }  # fmt: skip
    post(api, RUN, secret=secret)
    assert post(api, CHECK, secret=secret).json() == {
        "status": "signed", "full_name": "Иванов Иван Иванович", "company_name": 'ТОО "ПРИМЕР"',
        "bin": BIN, "company": True,
    }  # fmt: skip
    # проверяется именно тот блок, который выдали на подпись
    sent = next(p for u, p in sigex.calls if u.endswith("/d"))
    assert sent["documentsToSign"][0]["document"]["file"]["data"] == "bm9uY2U="
    assert sigex.calls[-1][1] == {"nonce": "bm9uY2U=", "signature": "CMS", "external": True}

    done = post(api, SIGNUP, **FORM, egov=secret)
    assert done.status_code == 201, done.content
    assert done.json()["access"] and done.json()["review"] == Company.APPROVED
    company = Company.objects.get(bin=BIN)
    contact = SignupContact.objects.get(company=company)
    assert (company.name, contact.user.full_name) == ('ТОО "ПРИМЕР"', "Иванов Иван Иванович")
    assert contact.ecp_role == EgovSign.HEAD and contact.verified_via == ""
    # подпись одноразовая
    again = post(api, SIGNUP, **{**FORM, "phone": "+77005550103"}, egov=secret)
    assert again.status_code == 400 and "egov" in str(again.json())


def test_personal_key_person_or_own_business(api, sigex):
    sigex.who = person()
    secret = sign(api)
    assert post(api, CHECK, secret=secret).json()["company"] is False
    done = post(api, SIGNUP, **{**FORM, "person": True}, egov=secret)
    assert done.status_code == 201, done.content
    company = Company.objects.get(bin=IIN)
    assert company.name == "Иванов Иван Иванович" and company.review == Company.APPROVED
    contact = SignupContact.objects.get(company=company)
    assert contact.person and contact.ecp_role == EgovSign.PERSON

    Company.objects.filter(pk=company.pk).update(review=Company.REJECTED)
    sigex.data, sigex.sign = [{}], [sigex.signature()]
    form = {**FORM, "phone": "+77005550104", "company_name": "ИП Иванов"}
    assert post(api, SIGNUP, **form, egov=sign(api)).status_code == 201
    assert Company.objects.exclude(pk=company.pk).get(bin=IIN).name == "ИП Иванов"


def test_employee_key_is_marked(api, sigex):
    sigex.who = person(BIN, EMPLOYEE)
    assert post(api, SIGNUP, **FORM, egov=sign(api)).status_code == 201
    assert SignupContact.objects.get().ecp_role == EgovSign.EMPLOYEE


@pytest.mark.parametrize(
    "who",
    [
        person(BIN, ca="btsd"),
        person("111111111111"),
        person(BIN, userId="IIN123"),
        person(BIN, subjectStructure=[]),
        egov.SigexError("Signature is not valid"),
    ],
)
def test_bad_certificate_gives_nothing(api, sigex, who):
    sigex.who = who
    secret = sign(api)
    assert post(api, CHECK, secret=secret).json() == {"status": "failed", "reason": "invalid"}
    assert post(api, SIGNUP, **FORM, egov=secret).status_code == 400
    assert not Company.objects.filter(bin=BIN).exists()


def test_cancel_and_lost_connection(api, sigex):
    sigex.sign = [{"status": "CANCELED", "documentsToSign": []}]
    assert post(api, CHECK, secret=sign(api)).json()["reason"] == "canceled"
    sigex.data = [ConnectionError()] * 5
    assert post(api, CHECK, secret=sign(api)).json()["reason"] == "service"


def test_unsigned_or_expired_secret_is_refused(api):
    secret = begin(api)
    assert post(api, SIGNUP, **FORM, egov=secret).status_code == 400
    assert post(api, SIGNUP, **FORM, egov="чужой").status_code == 400
    EgovSign.objects.update(expires_at=timezone.now())
    assert post(api, CHECK, secret=secret).json() == {"status": "expired"}


def test_new_run_takes_over_the_old_one(api, sigex):
    row = egov.find(begin(api))

    def steal(url, payload=None, timeout=15):
        if url.endswith("/d"):
            EgovSign.objects.filter(pk=row.pk).update(run_token="other")
            raise TimeoutError
        return {"nonce": "x"}

    egov.call = steal  # monkeypatch из sigex вернёт исходную функцию
    egov.run(row)
    row.refresh_from_db()
    assert row.run_token == "other" and row.run_until is not None and row.failure == ""


def test_displaced_request_is_not_a_failure(api, sigex):
    """Живой случай: нажали кнопку приложения, второй запуск закрыл запрос первого."""
    row = egov.find(begin(api))
    sigex.data = [egov.Displaced(), {}]
    egov.run(row)
    row.refresh_from_db()
    assert row.failure == "" and row.bin == BIN

    old = egov.find(begin(api))

    def displaced(url, payload=None, timeout=15):
        if url.endswith("/d"):
            EgovSign.objects.filter(pk=old.pk).update(run_token="new")
            raise egov.SigexError("старый запуск не решает за новый")
        return {"nonce": "x"}

    egov.call = displaced  # monkeypatch из sigex вернёт исходную функцию
    egov.run(old)
    old.refresh_from_db()
    assert old.failure == ""


def test_signature_beats_unchecked_request_with_same_bin(api):
    fake = post(api, SIGNUP, **{**FORM, "bin": BIN, "phone": "+77005550109"})
    assert fake.json()["review"] == Company.PENDING
    pending = Company.objects.get(bin=BIN)
    assert post(api, SIGNUP, **FORM, egov=sign(api)).status_code == 201
    with pytest.raises(signup.ValidationError):  # вторую с тем же БИН уже не открыть
        signup.review_company(pending, Company.APPROVED)


def test_limits_and_switch(api, monkeypatch):
    monkeypatch.setattr(egov, "MAX_PER_IP_HOUR", 1)
    secret = begin(api)
    assert post(api, START, host="site.kz").status_code == 429
    post(api, RUN, secret=secret)
    assert api.get(SIGNUP).json()["egov"] is True
    SignupSettings.objects.update(egov_enabled=False)
    assert api.get(SIGNUP).json()["egov"] is False
    assert post(api, START, host="site.kz").status_code == 403
    done = post(api, SIGNUP, **{**FORM, "bin": BIN}, egov=secret)  # выключено: обычная заявка
    assert done.json()["review"] == Company.PENDING


def test_service_down_on_start(api, monkeypatch):
    def down(*args, **kwargs):
        raise ConnectionError

    monkeypatch.setattr(egov, "call", down)
    assert post(api, START, host="site.kz").status_code == 503


def test_only_sigex_address():
    with pytest.raises(egov.SigexError):
        egov.call("https://sigex.kz.evil.kz/x")
