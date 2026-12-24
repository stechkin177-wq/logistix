"""Валюта строки отчётного листа. Порядок: написана на листе -> страна -> цена за литр.

Валюта не придумывается: чего не видно по листу, то помечается (by = unknown), и её подтверждает
человек. Цена за литр - надёжная подсказка для топлива: в тенге она в разы больше, чем в рублях,
а в рублях - чем в юанях. Границы широкие, соседние валюты (евро, доллар, бел. рубль) пересекаются,
и тогда ответа нет."""

import re
from decimal import Decimal

DEFAULT = "KZT"
WRITTEN, COUNTRY, PRICE, UNKNOWN = "written", "country", "price", "unknown"

# порядок важен: «бел.руб» раньше «руб»
_WORDS = (
    ("BYN", r"бел[а-я]*[\s.]*р(?:уб|\b)|byn|byr"),
    ("KZT", r"₸|тенге|теңге|тнг|(?<![а-я])т(?:г|ен)(?![а-я])|kzt"),
    ("RUB", r"₽|(?<![а-я])руб(?:л|\b)|\d\s?р\.|rub|rur"),  # не «трубка» и не «рубашка»
    ("CNY", r"¥|￥|юан|cny|rmb|yuan"),
    ("USD", r"\$|долл|usd"),
    ("EUR", r"€|\beuro?\b"),
)
# только в самой клетке валюты: в примечании «евро» - это ещё и сорт топлива, а «р» - что угодно
_CELL = (("EUR", r"евро"), ("RUB", r"^р\.?$"), ("KZT", r"^т\.?$"), ("CNY", r"^ю\.?$"))
# банк, на карту которого пришёл перевод
_BANKS = (
    ("KZT", r"kaspi|каспи|halyk|халык|jusan|жусан|forte|bcc|бцк"),
    ("RUB", r"сбер|sber|тинькоф|т-банк|tinkoff|втб|альфа"),
    ("CNY", r"wechat|вичат|alipay|алипей"),
)
_COUNTRIES = (
    ("BYN", r"белорус|беларус|\bрб\b|^by$"),
    ("KZT", r"казахстан|қазақстан|\bрк\b|\bкз\b|^kz$"),
    ("RUB", r"росси|\bрф\b|^ru$|^рос"),
    ("CNY", r"китай|қытай|\bкнр\b|^cn$"),
    ("EUR", r"европ|^eu$"),
)
# цена литра дизеля
_LITRE = {
    "KZT": (180, 900), "RUB": (40, 170), "CNY": (5, 14),
    "BYN": ("1.8", "4.5"), "EUR": (1, "2.4"), "USD": ("0.5", 2),
}  # fmt: skip


def _find(rules, text) -> str | None:
    low = str(text or "").strip().lower()
    return next((code for code, rx in rules if low and re.search(rx, low)), None)


def written(cell=None, *texts) -> str | None:
    """Код валюты из клетки «валюта» («руб.», «тг», «RUB») или из слов рядом со строкой."""
    found = _find(_WORDS, cell) or _find(_CELL, cell)
    return found or next((c for t in texts if (c := _find(_WORDS, t))), None)


def of_country(*texts) -> str | None:
    return next((c for t in texts if (c := _find(_COUNTRIES, t))), None)


def of_bank(*texts) -> str | None:
    return next((c for t in texts if (c := _find(_BANKS, t))), None)


def by_price(amount=None, liters=None, price=None) -> list[str]:
    """Валюты, для которых цена литра похожа на настоящую; пусто - подсказки нет."""
    if amount and liters and liters > 0:
        price = Decimal(amount) / Decimal(liters)
    if not price or price <= 0:
        return []
    return [c for c, (low, high) in _LITRE.items() if Decimal(low) <= price <= Decimal(high)]


def detect(cell=None, country=None, texts=(), amount=None, liters=None, price=None):
    """(код, откуда он известен)."""
    if code := written(cell, *texts):
        return code, WRITTEN
    if code := of_country(country, *texts):
        return code, COUNTRY
    fits = by_price(amount, liters, price)
    return (fits[0], PRICE) if len(fits) == 1 else (DEFAULT, UNKNOWN)
