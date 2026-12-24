"""Бланк отчётного листа водителя (макет): HTML для печати на A4 с двух сторон.

python driver_sheet.py КАТАЛОГ -> blank.html и example.html (PDF печатает Chromium)."""

import io
import sys
from pathlib import Path

import qrcode
import qrcode.image.svg

CUR = [("₸", "Тенге", "Казахстан"), ("₽", "Рубль", "Россия"), ("¥", "Юань", "Китай"),
       ("$", "Доллар", "Другие страны"), ("€", "Евро", "Европа"), ("Br", "Бел. рубль", "Беларусь")]
CODES = ["Прочее", "Стоянка", "Платная дорога", "Душ, стирка", "Гостиница", "Такси", "ГАИ, штраф",
         "Транспортная инспекция", "Граница, СВХ, пломба", "Связь, интернет", "Запчасти, ремонт",
         "Мойка, санобработка", "Шины"]
RECEIPTS, FUEL, SPEND = 7, 13, 36

CSS = """
@page{size:A4;margin:0}*{box-sizing:border-box;margin:0}
body{font:7.2pt Inter,sans-serif;color:#111}
.p{position:relative;width:210mm;height:297mm;padding:8mm 10mm 0;page-break-after:always;overflow:hidden}
.k{position:absolute;width:5mm;height:5mm;background:#000}
h1{font-size:13pt;line-height:1.1}h2{font-size:8.6pt;margin:2.4mm 0 .9mm}h2 span{font-weight:400;font-size:7pt;color:#444}
.top{display:flex;justify-content:space-between;gap:4mm;padding:0 6mm}.qr svg{width:17mm;height:17mm;display:block}
.pre{display:flex;gap:4mm;margin-top:1.8mm}.pre div{border-bottom:.25mm solid #111;min-width:32mm;height:6.4mm;font-size:6pt;color:#555;position:relative}
.pre b{position:absolute;left:0;bottom:.3mm;font-size:9pt;color:#111}
table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:.2mm solid #555;padding:0 .7mm;vertical-align:middle}
th{font-size:6.2pt;font-weight:600;background:#e9e9e9;height:4.6mm;line-height:1.05;text-align:center}
.n{text-align:center;color:#555;font-size:6.4pt}.c{white-space:nowrap;font-size:0;text-align:right;padding:0 .4mm}
.b{display:inline-block;height:var(--h);width:var(--w,4.35mm);border:.18mm solid #888;margin-left:-.18mm;vertical-align:middle;text-align:center;overflow:hidden}
.b.g{margin-left:.7mm}.b.f{background:#ececec}.dot{display:inline-block;width:1.7mm;font:700 11pt/1 Inter;text-align:center;vertical-align:bottom}
.t{display:inline-block;width:4.1mm;height:4.1mm;border:.28mm solid #111;margin:0 .22mm;font:600 6.6pt/3.7mm Inter;color:#666;text-align:center;vertical-align:middle;position:relative}
.w,.t i{font-family:Caveat;color:#1233a8;font-style:normal}.b.w{font-size:14.5pt;line-height:var(--h)}
td.w{font-size:12.5pt;line-height:1;white-space:nowrap;overflow:hidden}.t i{position:absolute;left:0;top:0;width:100%;height:100%;background:linear-gradient(45deg,transparent 45%,#1233a8 45% 55%,transparent 55%),linear-gradient(-45deg,transparent 45%,#1233a8 45% 55%,transparent 55%)}
.l{font-weight:600;font-size:7.6pt}.l small{display:block;font-weight:400;font-size:6pt;color:#444}
.rules{border:.25mm solid #111;padding:1.2mm 2mm;margin-top:1.8mm;font-size:7pt;line-height:1.4}
.codes{display:grid;grid-template-columns:repeat(7,auto);gap:.5mm 2.5mm;border:.25mm solid #111;padding:1.2mm 2mm;margin-top:1.5mm;font-size:6.9pt}
.foot{position:absolute;bottom:3.4mm;left:18mm;right:18mm;display:flex;justify-content:space-between;font-size:7pt}
"""


def boxes(whole, frac=0, value=None):
    """Клетки: целая часть группами по три, запятая и копейки уже напечатаны."""
    a, b = "", ""
    if value not in (None, ""):
        a, _, b = str(value).partition(".")
        b = b.ljust(frac, "0")
    a = a.rjust(whole)
    out = "".join(
        f'<span class="b w{" g" if i and (whole - i) % 3 == 0 else ""}">{ch.strip()}</span>'
        for i, ch in enumerate(a))
    if frac:
        out += '<span class="dot">,</span>' + "".join(
            f'<span class="b f w">{ch.strip()}</span>' for ch in b.rjust(frac))
    return out


def day(value=None, year=False):
    d = (value or "").replace(".", "")
    n = 6 if year else 4
    return "".join(f'<span class="b w{" g" if i in (2, 4) else ""}">{ch.strip()}</span>'
                   for i, ch in enumerate(d.ljust(n)[:n]))


def ticks(names, on=None):
    return "".join(f'<span class="t">{n}{"<i></i>" if n == on else ""}</span>' for n in names)


SYM = [c[0] for c in CUR]


def table(widths, heads, rows, h, w=4.35):
    cols = "".join(f'<col style="width:{w}mm">' if w else "<col>" for w in widths)
    body = "".join(f'<tr style="height:{h}mm">{r}</tr>' for r in rows)
    return (f'<table style="--h:{h - 1.1:.2f}mm;--w:{w}mm"><colgroup>{cols}</colgroup><tr>'
            + "".join(f"<th>{x}</th>" for x in heads) + f"</tr>{body}</table>")


def cell(html, cls="c", style=""):
    return f'<td class="{cls}" style="{style}">{html or ""}</td>'


MID = "text-align:center"


def qr(text):
    out = io.BytesIO()
    qrcode.make(text, image_factory=qrcode.image.svg.SvgPathImage, border=0).save(out)
    return out.getvalue().decode().split("?>", 1)[-1]


def page(n, body, d):
    marks = "".join(f'<i class="k" style="{s}"></i>' for s in (
        "left:5mm;top:5mm", "right:5mm;top:5mm", "left:5mm;bottom:5mm", "right:5mm;bottom:5mm"))
    return (f'<section class="p">{marks}{body}<div class="foot"><span>Logistix · бланк 1 · '
            f'рейс {d.get("trip") or "____________"}</span><b>Сторона {n} из 2</b></div></section>')


def render(d):
    g = lambda key, i: (d.get(key) or [])[i] if i < len(d.get(key) or []) else None
    pre = "".join(f"<div>{t}<b>{d.get(k) or ''}</b></div>" for k, t in (
        ("driver", "Водитель"), ("truck", "Тягач"), ("trailer", "Прицеп / реф"), ("trip", "Рейс №")))
    head = (f'<div class="top"><div><h1>Отчётный лист водителя</h1><div class="pre">{pre}</div></div>'
            f'<div class="qr">{qr("LGX1|1|" + (d.get("trip") or "-"))}</div></div>'
            '<div class="rules"><b>Одна цифра – одна клетка, прижимайте к запятой.</b> '
            'Валюту отметьте крестиком <span class="t">₽<i></i></span>. '
            '<b>Ошиблись</b> – зачеркните всю строку и пишите на новой. '
            '<b>Денег не осталось</b> – пишите 0, не прочерк. Копеек нет или дату не помните – оставьте клетки пустыми.</div>')
    trip = table([34, 28, 34, 31, 31, 0], ["", "Дата", "Пробег, км", "Топливо тягач, л",
                 "Топливо реф, л", "Моточасы реф"], [
        cell(name, "l") + cell(day(v.get("date"), True), style=MID) + cell(boxes(7, 0, v.get("km")), style=MID)
        + cell(boxes(4, 0, v.get("t")), style=MID) + cell(boxes(4, 0, v.get("r")), style=MID)
        + cell(boxes(5, 0, v.get("h")), style=MID)
        for name, v in (("Начало рейса", d.get("start") or {}), ("Конец рейса", d.get("end") or {}))], 7)
    rows = []
    for i in range(RECEIPTS):
        v = g("receipts", i) or {}
        how = "".join(f'<span style="font-size:6.8pt;margin-right:2mm">{ticks([""], "" if v.get("how") == k else None)} {k}</span>'
                      for k in ("прошлый рейс", "наличные", "на карту"))
        rows.append(cell(i + 1, "n") + cell(day(v.get("date")), style=MID) + cell(how, "c", "text-align:left;padding-left:1mm")
                    + cell(ticks(SYM, v.get("cur")), style=MID) + cell(boxes(7, 2, v.get("sum"))))
    money = table([5, 23, 0, 29, 51], ["№", "Дата", "Откуда деньги", "Валюта", "Сумма"], rows, 7.1, 5)
    rows = []
    for i in range(FUEL):
        v = g("fuel", i) or {}
        rows.append(cell(i + 1, "n") + cell(day(v.get("date")), style=MID) + cell(v.get("place"), "w")
                    + cell(ticks(["Т", "Р"], v.get("tank")), style=MID) + cell(boxes(4, 2, v.get("l")))
                    + cell(ticks(["К"], "К" if v.get("card") else None), style=MID)
                    + cell(boxes(3, 2, v.get("price"))) + cell(ticks(SYM, v.get("cur")), style=MID)
                    + cell(boxes(7, 2, v.get("sum"))))
    fuel = table([4.6, 19.4, 0, 10.4, 30, 6, 25, 28.4, 43.6], ["№", "Дата", "Город, АЗС", "Бак", "Литры",
                 "К", "Цена за литр", "Валюта", "Сумма"], rows, 7.1)
    rows = []
    for sym, name, land in CUR:
        v = (d.get("left") or {}).get(sym) or {}
        rows.append(cell(f"{sym}&ensp;{name}<small>{land}</small>", "l") + cell(boxes(2, 0, v.get("days")), style=MID)
                    + cell(boxes(7, 0, v.get("diem")), style=MID) + cell(boxes(7, 2, v.get("cash")), style=MID)
                    + cell(boxes(7, 2, v.get("card")), style=MID))
    left = table([30, 16, 0, 49, 49], ["Валюта и страна", "Дней", "Командировочные за эти дни",
                 "Остаток наличными", "Остаток на карте"], rows, 7, 4.6)
    one = (head + "<h2>1. Рейс</h2>" + trip
           + "<h2>2. Получено денег <span>– каждое получение отдельной строкой</span></h2>" + money
           + "<h2>3. Заправки <span>– Т тягач, Р реф. Платила топливная карта компании: крестик «К», цену и сумму не пишите</span></h2>" + fuel
           + "<h2>4. Командировочные и остаток на конец рейса</h2>" + left)
    codes = "".join(f"<span><b>{i:02d}</b> {t}</span>" for i, t in [*enumerate(CODES)][1:] + [(0, CODES[0])])
    rows = []
    for i in range(SPEND):
        v = g("spend", i) or {}
        rows.append(cell(i + 1, "n") + cell(day(v.get("date")), style=MID) + cell(boxes(2, 0, v.get("code")), style=MID)
                    + cell(v.get("what"), "w") + cell(ticks([""], "" if v.get("doc") else None), style=MID)
                    + cell(ticks(SYM, v.get("cur")), style=MID) + cell(boxes(7, 2, v.get("sum"))))
    two = (f'<div class="top"><div><h1>Расходы в рейсе</h1><div style="margin-top:1mm">Все траты, кроме топлива и командировочных. '
           'Каждая трата – одна строка.<br>Не хватило строк – возьмите второй бланк.</div></div>'
           f'<div class="qr" >{qr("LGX1|2|" + (d.get("trip") or "-")).replace("<svg", "<svg style=width:14mm;height:14mm", 1)}</div></div>'
           f'<div class="codes">{codes}</div><div style="height:1.5mm"></div>'
           + table([6, 23, 13, 0, 8, 29, 51], ["№", "Дата", "Код", "На что", "Чек", "Валюта", "Сумма"], rows, 6.65, 5)
           + '<div style="display:flex;gap:10mm;margin-top:3.4mm;padding:0 8mm;font-size:7.5pt">'
             '<span>Подпись водителя ______________________</span><span>Дата ______________</span></div>')
    return (f'<!doctype html><html lang="ru"><meta charset="utf-8"><title>Отчётный лист водителя</title><style>{CSS}</style>'
            f"{page(1, one, d)}{page(2, two, d)}</html>")


def _f(tank, liters, price=None, total=None, place=""):
    return {"tank": tank, "l": liters, "price": price, "sum": total, "place": place,
            "card": total is None, "cur": "₽" if total else None}


def _s(cur, *items):
    return [{"cur": cur, "sum": a, "code": f"{c:02d}", "what": w, "date": (r or [None])[0]} for a, c, w, *r in items]


EXAMPLE = {
    "driver": "Иванов И. И.", "trip": "ПРИМЕР",
    "start": {"date": "10.11.26", "km": 1113482}, "end": {"date": "07.12.26"},
    "receipts": [
        {"how": "прошлый рейс", "cur": "₽", "sum": 10000}, {"how": "наличные", "cur": "₸", "sum": 100000},
        {"how": "наличные", "cur": "₽", "sum": 200000}, {"how": "наличные", "cur": "¥", "sum": 1000},
        {"date": "19.11", "how": "на карту", "cur": "₸", "sum": 122000},
        {"date": "04.12", "how": "на карту", "cur": "₽", "sum": 35000}],
    "fuel": [_f("Т", "757.41", place="Павлодар"), _f("Т", "770.00", place="Павлодар Л"), _f("Т", "401.98", place="Павлодар П"),
             _f("Т", "650.32", "68.00", 44214, "Наб. Челны"), _f("Т", "605.00", "68.00", 41140, "Владимир"),
             _f("Т", "300.00", "71.00", 21300, "Наб. Челны"), _f("Т", "500.00", place="Кокшетау"),
             _f("Р", "198.84", place="Павлодар"), _f("Р", "168.06", place="Павлодар"),
             _f("Р", "64.00", "68.00", 4352, "Наб. Челны"), _f("Р", "130.00", "68.00", 8840, "Владимир"),
             _f("Р", "100.00", "71.00", 7100, "Наб. Челны")],
    "left": {"₸": {"days": 7, "diem": 49000, "cash": 0, "card": 0}, "₽": {"days": 13, "diem": 26000, "cash": 7800, "card": 0},
             "¥": {"days": 8, "diem": 1600, "cash": 0, "card": 0}},
    "spend": _s("₸", (4000, 1, "4 стоянки"), (107506, 8, "пломба"), (5000, 8, "ID код"), (500, 0, "автокад"),
                (10000, 4, "Бахты"), (2000, 5, "Бахты"), (15000, 8, "СВХ"), (6000, 9, "роуминг"),
                (21000, 11, "автомойка", "09.12"), (15000, 10, "крыло", "09.12"))
    + _s("₽", (2900, 1, "9 стоянок"), (500, 3, ""), ("23660.61", 2, ""), (10500, 7, ""), (200, 6, ""),
         (8955, 10, "патрубок, доставка"), (10000, 10, "автономка, установка"), (1000, 10, "хомуты, антифриз"),
         (300, 0, "скотч"), (1500, 0, "незамерзайка 4 шт"), (9940, 10, "аккумулятор"), (390, 5, ""), (440, 5, ""),
         (3000, 4, "Москва"), (2000, 0, "на разгрузке"), (500, 8, "пограничники"), (2200, 9, "Мегафон"),
         (820, 2, "Автодор"), (3450, 0, "распечатка реф"), (2000, 11, "санобработка"))
    + _s("¥", (410, 5, "14 поездок"), (20, 12, "шиномонтаж"), (20, 0, "перчатки"), (86, 0, "страховка"), (150, 1, "")),
}

if __name__ == "__main__":
    folder = Path(sys.argv[1])
    folder.joinpath("blank.html").write_text(render({}), "utf-8")
    folder.joinpath("example.html").write_text(render(EXAMPLE), "utf-8")
