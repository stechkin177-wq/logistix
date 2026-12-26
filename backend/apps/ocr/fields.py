"""Разбор распознанного текста: поля чека АЗС и общие поля (дата, сумма).

Правила прозрачные и проверяемые; ненайденное просто отсутствует - человек поправит в карточке.
Значения: date - ГГГГ-ММ-ДД, суммы и литры - строки с точкой."""

import re
from datetime import date
from decimal import Decimal, InvalidOperation

DATE_RE = re.compile(r"\b(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b")
NUM = (
    r"(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d{1,2})?(?!\d)"  # 29 500,00
    r"|\d{1,3}(?:,\d{3})+\.\d{1,2}(?!\d)|\d{1,3}(?:\.\d{3})+,\d{1,2}(?!\d)"  # 29,500.00 и 29.500,00
    r"|\d+(?:[.,]\d{1,3})?)"
)
# «к оплате» и «итого» надёжнее слов «сумма» и «всего»: те бывают у НДС, скидки и числа товаров
TOTAL_WORDS = (
    re.compile(r"\bк\s*оплате\b", re.IGNORECASE),
    re.compile(r"\b(?:итого|итог|жиыны|total)\b", re.IGNORECASE),
    re.compile(r"\b(?:сумма|всего|сома)\b", re.IGNORECASE),
)
NOT_TOTAL = re.compile(
    r"ндс|ққс|ккс|vat|скид|бонус|сдач|товар|позиц|наимен|колич|кол-во|литр|об[ъь]?[её]м",
    re.IGNORECASE,
)
# в этих строках числа - не деньги
SERVICE = re.compile(
    r"\b(?:бин|иин|бсн|жсн|инн|рнн|рнм|знм|кгд|фп|фд|касс\w*|чек\w*|смен\w*|тел\w*|карт\w*|код|номер|"
    r"ндс|ққс|vat|серия|терминал\w*|авториз\w*)\b|№",
    re.IGNORECASE,
)
LITERS_RE = re.compile(
    rf"(?:{NUM}\s*(?:л\b|литр|l\b|ltr)|(?:объ[её]м|количество|кол-во|литры|volume)\D{{0,12}}?{NUM})",
    re.IGNORECASE,
)
PRICE_RE = re.compile(rf"(?:цена|price)\D{{0,20}}?{NUM}", re.IGNORECASE)
# Госномер РК: 123ABC01 (латиница; похожие кириллические буквы приводятся к латинице)
PLATE_RE = re.compile(r"\b(\d{3})\s*([A-ZА-Я]{2,3})\s*(\d{2})\b", re.IGNORECASE)
CYR_TO_LAT = str.maketrans("АВЕКМНОРСТУХ", "ABEKMHOPCTYX")
FUELS = (
    ("diesel", re.compile(r"\b(?:дт|дизел\w*|diesel|d[tт]\b)", re.IGNORECASE)),
    ("ai98", re.compile(r"(?:аи|ai)[- ]?98", re.IGNORECASE)),
    ("ai95", re.compile(r"(?:аи|ai)[- ]?95", re.IGNORECASE)),
    ("ai92", re.compile(r"(?:аи|ai)[- ]?92", re.IGNORECASE)),
    ("ai80", re.compile(r"(?:аи|ai)[- ]?80", re.IGNORECASE)),
    ("gas", re.compile(r"\b(?:газ|пропан|lpg|сжиженный)\b", re.IGNORECASE)),
)


def to_decimal(raw: str) -> Decimal | None:
    text = re.sub(r"[ \u00a0\u202f]", "", raw or "")
    if "," in text and "." in text:  # разделитель тысяч - тот, что стоит раньше
        text = text.replace("," if text.rfind(",") < text.rfind(".") else ".", "")
    text = text.replace(",", ".")
    try:
        value = Decimal(text)
    except InvalidOperation:
        return None
    return value if value >= 0 else None


def fmt(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01")) if value.as_tuple().exponent < -2 else value, "f")


def parse_date(text: str, today: date | None = None) -> str | None:
    """Первая правдоподобная дата: не из будущего дальше суток и не старше пяти лет."""
    today = today or date.today()
    for d, m, y in DATE_RE.findall(text):
        year = int(y) + (2000 if len(y) == 2 else 0)
        try:
            found = date(year, int(m), int(d))
        except ValueError:
            continue
        if (found - today).days <= 1 and (today - found).days <= 5 * 366:
            return found.isoformat()
    return None


def _first_decimal(pattern, text) -> Decimal | None:
    for match in pattern.finditer(text):
        raw = next((g for g in match.groups() if g), "")
        value = to_decimal(raw)
        if value is not None and value > 0:
            return value
    return None


def parse_plate(text: str) -> str | None:
    for digits, letters, region in PLATE_RE.findall(text):
        lat = letters.upper().translate(CYR_TO_LAT)
        if re.fullmatch(r"[A-Z]{2,3}", lat):
            return f"{digits}{lat}{region}"
    return None


def parse_fuel_type(text: str) -> str | None:
    for code, pattern in FUELS:
        if pattern.search(text):
            return code
    return None


def _amounts(line: str) -> list[Decimal]:
    """Возможные суммы строки: без процентов, дат, времени и длинных номеров (БИН, карта, телефон)."""
    line = DATE_RE.sub(" ", line)
    line = re.sub(r"\b\d{1,2}:\d{2}(?::\d{2})?\b", " ", line)
    out = []
    for match in re.finditer(NUM, line):
        raw = match.group(1)
        if re.match(r"\s*%", line[match.end():]) or re.fullmatch(r"\d{10,}", raw):
            continue
        value = to_decimal(raw)
        if value is not None and value >= 1:
            out.append(value)
    return out


def parse_total(text: str, product: Decimal | None = None) -> tuple[Decimal | None, bool]:
    """(сумма документа, уверенно ли найдена). product - литры × цена: точнее любого слова."""
    lines = text.splitlines()
    everything = [n for line in lines if not SERVICE.search(line) for n in _amounts(line)]
    if product:
        near = [n for n in everything if abs(n - product) <= max(product / 100, Decimal(1))]
        if near:
            return min(near, key=lambda n: abs(n - product)), True
    for rank, word in enumerate(TOTAL_WORDS):
        found = []
        for i, line in enumerate(lines):
            match = word.search(line)
            if match is None:
                continue
            tail = line[match.end():]
            if NOT_TOTAL.search(re.split(r"\d", tail, maxsplit=1)[0]):  # «итого НДС 3 160»
                continue
            numbers = _amounts(tail)
            if not numbers and not tail.strip(" :=.-*") and i + 1 < len(lines):
                nxt = lines[i + 1]  # сумма на следующей строке чека
                numbers = [] if NOT_TOTAL.search(nxt) or SERVICE.search(nxt) else _amounts(nxt)
            if numbers:
                found.append(numbers[0])
        if found:
            return max(found), rank < 2
    return (max(everything) if everything else None), False


def parse_fields(text: str, doc_type: str = "other", today: date | None = None) -> dict:
    """Поля документа. Для чека АЗС: дата, сумма, литры, цена за литр, вид топлива, госномер;
    для остальных типов: дата и сумма."""
    fields: dict[str, str] = {}
    if found := parse_date(text, today):
        fields["date"] = found
    fuel_receipt = doc_type == "fuel_receipt"
    liters = _first_decimal(LITERS_RE, text) if fuel_receipt else None
    price = _first_decimal(PRICE_RE, text) if fuel_receipt else None
    if price is None and liters is not None:  # «100,00 л x 295,00»
        match = re.search(rf"(?:л|l|литр\w*)\.?\s*[xх×*]\s*{NUM}", text, re.IGNORECASE)
        price = to_decimal(match.group(1)) if match else None
    total, _ = parse_total(text, liters * price if liters and price else None)
    if total is not None:
        fields["amount"] = fmt(total)
    if fuel_receipt:
        if liters is not None:
            fields["liters"] = fmt(liters)
        if price is not None:
            fields["price_per_liter"] = fmt(price)
        if liters is not None and price is None and total is not None and liters > 0:
            fields["price_per_liter"] = fmt((total / liters).quantize(Decimal("0.01")))
        if fuel := parse_fuel_type(text):
            fields["fuel_type"] = fuel
        if plate := parse_plate(text):
            fields["plate"] = plate
    return fields
