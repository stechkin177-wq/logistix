"""Бланк отчётного листа водителя (макет): HTML для печати на A4 с двух сторон.

python driver_sheet.py КАТАЛОГ -> blank-a|b|c.html и example-a|b|c.html (PDF печатает Chromium)."""

import io
import sys
from pathlib import Path

import qrcode
import qrcode.image.svg

CUR = [("₸", "Тенге", "Казахстан"), ("₽", "Рубль", "Россия"), ("¥", "Юань", "Китай"),
       ("$", "Доллар", "Другие страны"), ("€", "Евро", "Европа"), ("Br", "Бел. рубль", "Беларусь")]
# строк в таблицах: А - единый список расходов, Б - расходы по валютам, В - всё на одном листе
SIZES = {"А": {"receipts": 9, "exchange": 4, "fuel": 20, "service": 8, "spend": 30},
         "Б": {"receipts": 9, "exchange": 4, "fuel": 20, "service": 8},
         "В": {"receipts": 6, "exchange": 2, "fuel": 13, "spend": 36}}

CSS = """
@page{size:A4;margin:0}*{box-sizing:border-box;margin:0}
body{font:7.2pt Inter,sans-serif;color:#111}
.p{position:relative;width:210mm;height:297mm;padding:8mm 10mm 0;page-break-after:always;overflow:hidden}
.k{position:absolute;width:5mm;height:5mm;background:#000}
h1{font-size:13pt;line-height:1.1}h2{font-size:8.6pt;margin:2.4mm 0 .9mm}h2 span{font-weight:400;font-size:7pt;color:#444}
.top{display:flex;justify-content:space-between;gap:4mm;padding:0 6mm}.qr svg{width:17mm;height:17mm;display:block}
.pre{display:flex;gap:4mm;margin-top:1.8mm}.pre div{line-height:1.2;border-bottom:.25mm solid #111;min-width:32mm;height:7.4mm;font-size:6pt;color:#555;position:relative}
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


def page(n, body, d, sides, form):
    marks = "".join(f'<i class="k" style="{s}"></i>' for s in (
        "left:5mm;top:5mm", "right:5mm;top:5mm", "left:5mm;bottom:5mm", "right:5mm;bottom:5mm"))
    return (f'<section class="p">{marks}{body}<div class="foot"><span>Logistix · бланк {form} · '
            f'рейс {d.get("trip") or "____________"} · водитель {d.get("driver") or "______________________"}</span>'
            f'<b>{f'Лист {(n + 1) // 2} из 2, с' if sides == 4 else 'С'}торона {n} из {sides}</b></div></section>')


def head(n, title, note, d, form):
    return (f'<div class="top"><div><h1>{title}</h1><div style="margin-top:1.2mm;font-size:8pt;line-height:1.4">{note}</div></div>'
            f'<div class="qr">{qr(f"LGX1{form}|{n}|" + (d.get("trip") or "-"))}</div></div>')


def spend_table(d, first, count, h=8.4, w=5.4):
    rows = []
    for i in range(first, first + count):
        v = (d.get("spend") or [])[i] if i < len(d.get("spend") or []) else {}
        rows.append(cell(i + 1, "n") + cell(day(v.get("date")), style=MID) + cell(v.get("what"), "w")
                    + cell(boxes(2, 0, v.get("n")), style=MID)
                    + cell(ticks([""], "" if v.get("doc") else None), style=MID)
                    + cell(ticks(SYM, v.get("cur")), style=MID) + cell(boxes(7, 2, v.get("sum"))))
    return table([6, 4 * w + 2.2, 0, 2 * w + 2, 8, 29, 9 * w + 5.6], ["№", "Дата", "На что потратили", "Кол-во", "Чек", "Валюта",
                 "Сумма всего"], rows, h, w)


def money_block(d, sym, count):
    """Вариант Б: блок одной валюты, как на обороте прежнего бланка."""
    mine = [v for v in d.get("spend") or [] if v["cur"] == sym]
    rows = []
    for i in range(count):
        v = mine[i] if i < len(mine) else {}
        rows.append(cell(i + 1, "n") + cell(v.get("what"), "w", "font-size:11pt") + cell(boxes(7, 2, v.get("sum"))))
    name = next(f"{s}&ensp;{n}" for s, n, _ in CUR if s == sym)
    return (f'<div style="flex:1;min-width:0"><h2 style="font-size:10pt">{name}</h2>'
            + table([5, 0, 46.5], ["№", "На что потратили", "Сумма"], rows, 7.9, 4.5) + "</div>")


def render(d, form="А"):
    size, small = SIZES[form], form == "В"
    g = lambda key, i: (d.get(key) or [])[i] if i < len(d.get(key) or []) else {}
    pre = "".join(f"<div>{t}<b>{d.get(k) or ''}</b></div>" for k, t in (
        ("driver", "Водитель"), ("truck", "Тягач"), ("trailer", "Прицеп / реф"), ("trip", "Рейс №")))
    rules = ('<div class="rules"><b>Одна цифра – одна клетка, прижимайте к запятой.</b> '
             'Валюту отметьте крестиком <span class="t">₽<i></i></span>. '
             '<b>Ошиблись</b> – зачеркните всю строку и пишите на новой. '
             '<b>Денег не осталось</b> – пишите 0, не прочерк. Копеек нет или дату не помните – оставьте клетки пустыми.</div>')
    trip = table([34, 32, 36, 0, 0, 0], ["", "Дата", "Пробег, км", "Топливо тягач, л",
                 "Топливо реф, л", "Моточасы реф"], [
        cell(name, "l") + cell(day(v.get("date"), True), style=MID) + cell(boxes(7, 0, v.get("km")), style=MID)
        + cell(boxes(4, 0, v.get("t")), style=MID) + cell(boxes(4, 0, v.get("r")), style=MID)
        + cell(boxes(5, 0, v.get("h")), style=MID)
        for name, v in (("Начало рейса", d.get("start") or {}), ("Конец рейса", d.get("end") or {}))], 7 if small else 8.4, 4.7)
    rows = []
    for i in range(size["receipts"]):
        v = g("receipts", i)
        how = "".join(f'<span style="font-size:6.8pt;margin-right:1.6mm">{ticks([""], "" if v.get("how") == k else None)} {k}</span>'
                      for k in ("прошлый рейс", "наличные", "на карту"))
        rows.append(cell(i + 1, "n") + cell(day(v.get("date")), style=MID) + cell(how, "c", "text-align:left;padding-left:1mm")
                    + cell(v.get("who"), "w") + cell(ticks(SYM, v.get("cur")), style=MID) + cell(boxes(7, 2, v.get("sum"))))
    money = table([5, 21, 62, 0, 29, 49], ["№", "Дата", "Откуда деньги", "От кого", "Валюта", "Сумма"], rows, 6.8 if small else 7.9, 4.8)
    rows = []
    for i in range(size["exchange"]):
        v = g("exchange", i)
        rows.append(cell(i + 1, "n") + cell(day(v.get("date")), style=MID)
                    + cell(ticks(SYM, v.get("cur")), style=MID) + cell(boxes(7, 2, v.get("sum")), style=MID)
                    + cell(ticks(SYM, v.get("cur2")), style=MID) + cell(boxes(7, 2, v.get("sum2")), style=MID))
    change = table([5, 21, 29, 0, 29, 0], ["№", "Дата", "Отдал: валюта", "Отдал: сумма", "Получил: валюта",
                   "Получил: сумма"], rows, 6.1 if small else 7.9, 4.7)
    rows = []
    for sym, name, land in CUR:
        v = (d.get("left") or {}).get(sym) or {}
        rows.append(cell(f"{sym}&ensp;{name}<small>{land}</small>", "l") + cell(boxes(2, 0, v.get("days")), style=MID)
                    + cell(boxes(7, 0, v.get("diem")), style=MID) + cell(boxes(7, 2, v.get("cash")), style=MID)
                    + cell(boxes(7, 2, v.get("card")), style=MID))
    left = table([30, 16, 0, 50, 50], ["Валюта и страна", "Дней", "Командировочные за эти дни",
                 "Остаток наличными", "Остаток на карте"], rows, 6.9 if small else 8, 4.7)
    count = lambda key: boxes(2, 0, len(d.get(key) or []) if d else None)
    total = table([0, 0, 0], ["Заправок (сторона 2)", "Ремонтов и ТО (сторона 2)", "Расходов (стороны 3 и 4)"],
                  [cell(count("fuel"), style=MID) + cell(count("service"), style=MID) + cell(count("spend"), style=MID)], 8, 5)
    one = (head(1, "Отчётный лист водителя", f'<div class="pre">{pre}</div>', d, form) + rules
           + "<h2>1. Рейс</h2>" + trip
           + "<h2>2. Получено денег <span>– каждое получение отдельной строкой</span></h2>" + money
           + "<h2>3. Обмен валюты <span>– если меняли деньги в пути</span></h2>" + change
           + "<h2>4. Командировочные и остаток на конец рейса</h2>" + left
           + "<h2>5. Сколько строк заполнено <span>– чтобы ничего не потерялось, если нет – 0</span></h2>" + total
           + '<div style="display:flex;gap:10mm;margin-top:4mm;padding:0 8mm;font-size:7.5pt">'
             '<span>Подпись водителя ______________________</span><span>Дата ______________</span></div>')
    fuel_note = "<span>– Т тягач, Р реф. Платила топливная карта компании: крестик «К», цену и сумму не пишите</span></h2>"
    rows = []
    for i in range(size["fuel"]):
        v = g("fuel", i)
        rows.append(cell(i + 1, "n") + cell(day(v.get("date")), style=MID) + cell(v.get("place"), "w")
                    + cell(ticks(["Т", "Р"], v.get("tank")), style=MID) + cell(boxes(4, 2, v.get("l")))
                    + cell(ticks(["К"], "К" if v.get("card") else None), style=MID)
                    + cell(boxes(3, 2, v.get("price"))) + cell(ticks(SYM, v.get("cur")), style=MID)
                    + cell(boxes(7, 2, v.get("sum"))))
    fuel = table([4.8, 19.4, 0, 10.4, 30, 6, 25, 28.4, 43.6], ["№", "Дата", "Город, АЗС", "Бак", "Литры",
                 "К", "Цена за литр", "Валюта", "Сумма"], rows, 7 if small else 8.2)
    rows = []
    for i in range(size.get("service", 0)):
        v = g("service", i)
        rows.append(cell(i + 1, "n") + cell(day(v.get("date")), style=MID) + cell(ticks(["Т", "П"], v.get("unit")), style=MID)
                    + cell(boxes(7, 0, v.get("km")), style=MID) + cell(v.get("what"), "w")
                    + cell(ticks(SYM, v.get("cur")), style=MID) + cell(boxes(7, 2, v.get("sum"))))
    service = table([4.8, 19.4, 10.4, 33.5, 0, 28.4, 43.6], ["№", "Дата", "Где", "Пробег, км", "Что сделали",
                    "Валюта", "Сумма"], rows, 8.2)
    two = (head(2, "Заправки и ремонт", "Записали здесь – в расходах не повторяйте.", d, form)
           + "<h2>6. Заправки " + fuel_note + fuel
           + "<h2>7. Ремонт и техобслуживание <span>– Т тягач, П прицеп</span></h2>" + service)
    note = ("Пишите своими словами всё, что было в этом рейсе. Каждая трата и каждая валюта – отдельная строка.<br>"
            "Например: стоянка, платная дорога, душ, гостиница, такси, ГАИ, граница, СВХ, связь, запчасти, шины.")
    gap = '<div style="height:2mm"></div>'
    if form == "Б":
        pair = lambda a, b, n: (f'<div style="display:flex;gap:4mm">{money_block(d, a, n)}{money_block(d, b, n)}</div>')
        note = note.replace("Каждая трата и каждая валюта – отдельная строка.", "Каждую трату – в блок своей валюты.")
        sides = [one, two, head(3, "Расходы в рейсе", note, d, form) + pair("₸", "₽", 30),
                 head(4, "Расходы в рейсе, продолжение", "Не хватило строк – возьмите ещё один такой лист.", d, form)
                 + pair("¥", "$", 14) + pair("€", "Br", 14)]
    elif form == "В":
        first = (head(1, "Отчётный лист водителя", f'<div class="pre">{pre}</div>', d, form) + rules
                 + "<h2>1. Рейс</h2>" + trip + "<h2>2. Получено денег</h2>" + money
                 + "<h2>3. Заправки " + fuel_note + fuel + "<h2>4. Командировочные и остаток на конец рейса</h2>" + left)
        sign = ('<div style="display:flex;gap:7mm;align-items:center;margin-top:2mm;padding:0 8mm;font-size:7.5pt;--h:5.4mm">'
                f'<span>Заполнено строк: заправок {count("fuel")} расходов {count("spend")}</span>'
                '<span>Подпись водителя __________________</span><span>Дата ____________</span></div>')
        sides = [first, head(2, "Расходы в рейсе", note, d, form) + gap + spend_table(d, 0, size["spend"], 6.1, 5)
                 + "<h2>Обмен валюты</h2>" + change + sign]
    else:
        sides = [one, two, head(3, "Расходы в рейсе", note, d, form) + gap + spend_table(d, 0, size["spend"]),
                 head(4, "Расходы в рейсе, продолжение", "Не хватило строк – возьмите ещё один такой лист.", d, form)
                 + gap + spend_table(d, size["spend"], size["spend"])]
    return (f'<!doctype html><html lang="ru"><meta charset="utf-8"><title>Отчётный лист водителя</title><style>{CSS}</style>'
            + "".join(page(n, body, d, len(sides), form) for n, body in enumerate(sides, 1)) + "</html>")


def _f(tank, liters, price=None, total=None, place=""):
    return {"tank": tank, "l": liters, "price": price, "sum": total, "place": place,
            "card": total is None, "cur": "₽" if total else None}


def _s(cur, *items):
    return [{"cur": cur, "sum": a, "what": w, "n": (r or [None])[0], "date": (r + [None, None])[1]} for a, w, *r in items]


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
    "spend": _s("₸", (4000, "стоянка", 4), (107506, "пломба"), (5000, "ID код"), (500, "автокад"), (10000, "гостиница Бахты"),
                (2000, "такси Бахты"), (15000, "СВХ"), (6000, "роуминг"), (21000, "автомойка", None, "09.12"),
                (15000, "крыло", None, "09.12"))
    + _s("₽", (2900, "стоянка", 9), (500, "душ, стирка", 2), ("23660.61", "платные дороги", 10), (10500, "транспортники", 2),
         (200, "ГАИ", 1), (8955, "патрубок, доставка"), (10000, "автономка, установка"), (1000, "хомуты, антифриз"),
         (300, "скотч"), (1500, "незамерзайка", 4), (9940, "аккумулятор"), (390, "такси"), (440, "такси"),
         (3000, "гостиница Москва"), (2000, "на разгрузке"), (500, "пограничники"), (2200, "Мегафон, связь"),
         (820, "Автодор"), (3450, "распечатка реф"), (2000, "санобработка"))
    + _s("¥", (410, "такси", 14), (20, "шиномонтаж"), (20, "перчатки"), (86, "страховка Китай"), (150, "стоянка")),
}

if __name__ == "__main__":
    folder = Path(sys.argv[1])
    for latin, form in zip("abc", SIZES, strict=True):
        folder.joinpath(f"blank-{latin}.html").write_text(render({}, form), "utf-8")
        folder.joinpath(f"example-{latin}.html").write_text(render(EXAMPLE, form), "utf-8")
