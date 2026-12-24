"""Подтверждение личности и компании подписью ЭЦП в eGov Mobile (физлицо) или eGov Business (компания).

Посредник - SIGEX: он передаёт приложению данные на подпись и проверяет её. Подписывается только
одноразовый случайный блок, документов человек не подписывает. SIGEX держит соединение открытым,
пока приложение не ответит, поэтому ждёт сервер (``run``), а браузер лишь опрашивает результат:
на телефоне страница засыпает, как только открылось приложение.
"""

import json
import logging
import re
import secrets
import time
import urllib.error
import urllib.request
from datetime import timedelta

from django.db import connection
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from apps.core.messenger_auth import TooManyAttempts, _hash
from apps.core.models import EgovSign

logger = logging.getLogger(__name__)

BASE = "https://sigex.kz"
SIGNED_TTL = timedelta(minutes=30)  # дозаполнить анкету после подписи
KEEP = timedelta(days=1)
MAX_PER_IP_HOUR = 20
MAX_RUNNING = 60  # SIGEX разрешает 100 одновременных подписаний с одного адреса
RUN_SECONDS = 230  # меньше предела функции (vercel.json, maxDuration)
ATTEMPT_SECONDS = 55
CA = "nca"  # только Национальный удостоверяющий центр РК

# роль подписавшего по назначению ключа (extKeyUsage НУЦ РК)
ROLES = {
    "1.2.398.3.3.4.1.2.1": EgovSign.HEAD,
    "1.2.398.3.3.4.1.2.2": EgovSign.SIGNER,
}


class SigexError(Exception):
    """SIGEX ответил отказом."""


class Displaced(Exception):
    """Запрос закрыт новым запросом к той же подписи: это не отказ."""


class EgovUnavailable(APIException):
    status_code = 503
    default_detail = "Сервис ЭЦП сейчас не отвечает. Попробуйте позже или заполните анкету вручную"
    default_code = "egov_unavailable"


def call(url: str, payload: dict | None = None, timeout: float = 15) -> dict:
    """Запрос к SIGEX. TimeoutError - ответа ещё нет, SigexError - отказ."""
    if not url.startswith(f"{BASE}/"):
        raise SigexError("чужой адрес")
    request = urllib.request.Request(  # noqa: S310 - адрес проверен выше
        url,
        data=None if payload is None else json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310
            body = json.loads(response.read(2_000_000))
    except urllib.error.HTTPError as exc:
        if exc.code in (502, 503, 504):  # соединение закрыл промежуточный сервер
            raise TimeoutError from None
        raise SigexError(f"HTTP {exc.code}") from None
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, TimeoutError):
            raise TimeoutError from None
        raise ConnectionError(str(exc.reason)) from None
    except ValueError:
        raise SigexError("непонятный ответ") from None
    if not isinstance(body, dict):
        raise SigexError("непонятный ответ")
    if "endpoint connected" in str(body.get("message")):
        raise Displaced
    if body.get("message"):
        raise SigexError(str(body["message"])[:200])
    return body


# --- начало ----------------------------------------------------------------------------------


def start(ip: str, app_name: str) -> tuple[str, dict, EgovSign]:
    """Новая подпись: (секрет браузера, ответ SIGEX с QR и ссылками, запись)."""
    now = timezone.now()
    EgovSign.objects.filter(created_at__lt=now - KEEP).delete()
    ip_hash = _hash(ip or "unknown")
    hour = EgovSign.objects.filter(ip_hash=ip_hash, created_at__gte=now - timedelta(hours=1))
    if hour.count() >= MAX_PER_IP_HOUR:
        raise TooManyAttempts()
    try:
        reply = call(f"{BASE}/api/egovQr", {"description": f"Регистрация в {app_name}"})
        data = {
            "qr": f"data:image/png;base64,{reply['qrCode']}",
            "mobile": reply["eGovMobileLaunchLink"],
            "business": reply["eGovBusinessLaunchLink"],
        }
        data_url, sign_url = reply["dataURL"], reply["signURL"]
        expires = now + timedelta(seconds=max(60, reply["expireAt"] / 1000 - time.time()))
    except (SigexError, OSError, KeyError, TypeError) as exc:
        logger.warning("SIGEX: подпись не начата: %s", exc)
        raise EgovUnavailable() from None
    if not all(data[key].startswith("https://") for key in ("mobile", "business")):
        raise EgovUnavailable()
    secret = secrets.token_urlsafe(32)
    row = EgovSign.objects.create(
        secret_hash=_hash(secret), ip_hash=ip_hash, data_url=data_url, sign_url=sign_url,
        app_name=app_name[:100], expires_at=min(expires, now + timedelta(minutes=15)),
    )  # fmt: skip
    return secret, data, row


def _active():
    return EgovSign.objects.filter(used_at=None, expires_at__gt=timezone.now())


def find(secret) -> EgovSign | None:
    if not isinstance(secret, str) or not secret:
        return None
    return _active().filter(secret_hash=_hash(secret)).first()


def signed(secret) -> EgovSign:
    """Готовая подпись для анкеты (под блокировкой, чтобы не использовать дважды)."""
    row = find(secret)
    if row is not None:
        row = _active().select_for_update().filter(pk=row.pk).first()
    if row is None or not row.iin:
        raise ValidationError({"egov": "Подпись устарела. Подпишите ещё раз"})
    return row


# --- ожидание приложения ---------------------------------------------------------------------


def _release() -> None:
    """Пока ждём приложение, соединение с базой не держим."""
    if not connection.in_atomic_block:
        connection.close()


def run(row: EgovSign) -> None:
    """Передаёт данные приложению и ждёт подпись. Новый запуск перехватывает прежний."""
    now = timezone.now()
    if EgovSign.objects.filter(run_until__gt=now).exclude(pk=row.pk).count() >= MAX_RUNNING:
        raise TooManyAttempts()
    token = secrets.token_hex(8)
    mine = _active().filter(pk=row.pk, iin="", failure="")
    if not mine.update(run_token=token, run_until=now + timedelta(seconds=ATTEMPT_SECONDS + 20)):
        return
    deadline = time.monotonic() + RUN_SECONDS
    problems = 0
    while (left := deadline - time.monotonic()) > 5:
        row = mine.filter(run_token=token).first()
        if row is None:  # подписано, истекло или ждёт уже другой запуск
            return
        mine.filter(run_token=token).update(
            run_until=timezone.now() + timedelta(seconds=ATTEMPT_SECONDS + 20)
        )
        _release()
        try:
            _step(row, min(ATTEMPT_SECONDS, left))
            problems = 0
        except TimeoutError:
            continue
        except Displaced:  # обычно нас сменил новый запуск: начало цикла это увидит
            time.sleep(1)
            continue
        except SigexError as exc:
            logger.warning("SIGEX: отказ при подписании: %s", exc)
            mine.filter(run_token=token).update(failure="invalid")
            return
        except OSError as exc:
            problems += 1
            logger.warning("SIGEX: нет связи: %s", exc)
            if problems >= 5:
                mine.filter(run_token=token).update(failure="service")
                return
            time.sleep(2)
    mine.filter(run_token=token).update(run_until=None)


def _step(row: EgovSign, timeout: float) -> None:
    if not row.nonce:
        nonce = call(f"{BASE}/api/auth", {}).get("nonce")
        if not isinstance(nonce, str) or not nonce:
            raise SigexError("нет блока для подписи")
        call(
            row.data_url,
            {
                "signMethod": "CMS_SIGN_ONLY",
                "version": 1,
                "documentsToSign": [
                    {
                        "id": 1,
                        "nameRu": f"Подтверждение регистрации в {row.app_name}",
                        "nameKz": f"{row.app_name} сайтында тіркелуді растау",
                        "nameEn": f"Registration in {row.app_name}",
                        "meta": [],
                        "document": {"file": {"mime": "", "data": nonce}},
                    }
                ],
            },
            timeout,
        )
        EgovSign.objects.filter(pk=row.pk).update(nonce=nonce)
        return
    reply = call(row.sign_url, timeout=timeout)
    if reply.get("status") == "CANCELED":
        EgovSign.objects.filter(pk=row.pk).update(failure="canceled")
        return
    try:
        signature = reply["documentsToSign"][0]["document"]["file"]["data"]
    except (KeyError, IndexError, TypeError):
        raise SigexError("нет подписи в ответе") from None
    person = call(
        f"{BASE}/api/auth", {"nonce": row.nonce, "signature": signature, "external": True}, 30
    )
    EgovSign.objects.filter(pk=row.pk).update(
        **identity(person), expires_at=timezone.now() + SIGNED_TTL, run_until=None
    )


# --- сертификат ------------------------------------------------------------------------------


def _name(text: str) -> str:
    return " ".join("-".join(p.capitalize() for p in w.split("-")) for w in text.split())


SHORT = [
    (r"товарищество\s+с\s+ограниченной\s+ответственностью", "ТОО"),
    (r"жауапкершілігі\s+шектеулі\s+серіктестігі?", "ЖШС"),
    (r"акционерное\s+общество", "АО"),
    (r"индивидуальный\s+предприниматель", "ИП"),
]


def _company(text: str) -> str:
    for pattern, short in SHORT:
        text = re.sub(pattern, short, text, flags=re.IGNORECASE)
    return " ".join(text.split())[:200]


def identity(reply: dict) -> dict:
    """Кто подписал: ИИН и ФИО, для ключа компании ещё БИН, название и роль."""
    from apps.core.signup import valid_bin

    if reply.get("ca") != CA:
        raise SigexError("сертификат не НУЦ РК")
    iin = str(reply.get("userId") or "").removeprefix("IIN")
    bin_code = str(reply.get("businessId") or "").removeprefix("BIN")
    if not valid_bin(iin) or (bin_code and not valid_bin(bin_code)):
        raise SigexError("в сертификате нет ИИН или БИН")
    fields: dict[str, str] = {}
    for group in reply.get("subjectStructure") or []:
        for item in group:
            if not item.get("valueInB64"):
                fields.setdefault(str(item.get("oid")), str(item.get("value") or "").strip())
    full_name = _name(f"{fields.get('2.5.4.3', '')} {fields.get('2.5.4.42', '')}")[:150]
    if len(full_name) < 2:
        raise SigexError("в сертификате нет ФИО")
    role = EgovSign.PERSON
    if bin_code:
        usages = reply.get("extKeyUsages") or []
        role = next((ROLES[oid] for oid in ROLES if oid in usages), EgovSign.EMPLOYEE)
    return {
        "iin": iin, "bin": bin_code, "full_name": full_name, "role": role,
        "company_name": _company(fields.get("2.5.4.10", "")) if bin_code else "",
    }  # fmt: skip


def state(row: EgovSign | None) -> dict:
    """Что показать браузеру."""
    if row is None:
        return {"status": "expired"}
    if row.failure:
        return {"status": "failed", "reason": row.failure}
    if row.iin:
        return {
            "status": "signed", "full_name": row.full_name, "company_name": row.company_name,
            "bin": row.bin or row.iin, "company": bool(row.bin),
        }  # fmt: skip
    running = row.run_until is not None and row.run_until > timezone.now()
    return {"status": "waiting", "running": running, "opened": bool(row.nonce)}
