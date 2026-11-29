"""Клиент Telegram Bot API (общий бот платформы). Токен не попадает ни в ошибки, ни в журнал."""

import json
import urllib.error
import urllib.request

API = "https://api.telegram.org"


class TelegramError(Exception):
    def __init__(self, message: str, *, status: int = 0, blocked: bool = False):
        super().__init__(message)
        self.status = status
        self.blocked = blocked  # пользователь заблокировал бота или чат недоступен


def api_call(token: str, method: str, payload: dict | None = None, timeout: float = 6) -> dict:
    """POST https://api.telegram.org/bot<token>/<method>; возвращает поле result."""
    request = urllib.request.Request(
        f"{API}/bot{token}/{method}",
        data=json.dumps(payload or {}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310
            body = json.loads(response.read().decode() or "{}")
    except urllib.error.HTTPError as exc:
        try:
            description = json.loads(exc.read().decode()).get("description", "")
        except Exception:  # noqa: BLE001
            description = ""
        raise TelegramError(
            description or f"Telegram ответил ошибкой {exc.code}",
            status=exc.code,
            blocked=exc.code in (400, 403)
            and "chat not found" in description.lower()
            or exc.code == 403,
        ) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise TelegramError("Telegram недоступен: проверьте сеть и повторите") from None
    if not body.get("ok"):
        raise TelegramError(body.get("description") or "Telegram отклонил запрос")
    return body.get("result") or {}
