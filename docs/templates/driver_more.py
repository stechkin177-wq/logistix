"""Ещё макеты отчёта водителя. Телефон: чат, плитки, кошельки, фото. Бумага: столбики, календарь, книжка.

python driver_more.py КАТАЛОГ"""

import json
import sys
from pathlib import Path

from driver_sheet import EXAMPLE
from driver_simple import PHONE, doc, ends, fuel_name, line, num, sheet, tab

ICONS = json.loads(Path(__file__).with_name("icons.json").read_text("utf-8"))


def ic(name, size=24):
    return (f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
            f'stroke-linecap="round" stroke-linejoin="round" style="flex:none">{ICONS[name]}</svg>')


# ---------- телефон ----------
MORE = PHONE + """
.t{min-height:26px}.in{align-items:center}.me,.it{border-radius:17px;padding:10px 14px;margin-bottom:9px;max-width:86%;line-height:1.35}
.me{background:#2563eb;color:#fff;align-self:flex-end}.it{background:#f1f5f9;align-self:flex-start}.it b{display:block;font-size:17px}
.type{margin-top:auto;display:flex;gap:9px;align-items:center}.type .in{flex:1;margin:0;color:#4b5563}.round{width:50px;height:50px;border-radius:50%;background:#2563eb;color:#fff;display:grid;place-items:center;flex:none}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:11px}.tiles div{background:#f1f5f9;border-radius:20px;height:128px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:9px;font-weight:600;font-size:17px}
.tiles svg{color:#1d4ed8}.big{font-size:46px;font-weight:700;text-align:center;margin:14px 0 4px}.wal{border-radius:20px;padding:17px 18px;margin-bottom:11px;background:#f1f5f9;display:flex;justify-content:space-between;align-items:center}
.wal b{font-size:26px;display:block}.wal small{color:#4b5563;font-size:14px}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}.two .b{display:flex;gap:8px;align-items:center;justify-content:center}
.cam{background:#1f2937;border-radius:20px;height:470px;display:grid;place-items:center}.bill{background:#fff;width:190px;padding:18px 16px;font:12px/1.7 monospace;transform:rotate(-2deg)}.th{width:42px;height:52px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:7px;flex:none;display:grid;place-items:center;color:#4b5563}
.seg{display:grid;grid-template-columns:1fr 1fr;background:#f1f5f9;border-radius:14px;padding:4px;margin-top:10px}.seg span{text-align:center;padding:11px 4px;border-radius:11px}.seg .on{background:#fff;font-weight:600;box-shadow:0 1px 3px #0002}
"""


def keys():
    return '<div class="k">' + "".join(f"<span>{x}</span>" for x in "123456789,0⌫") + "</div>"


def screens(*items):
    cols = "".join(f'<div class="c"><p>{t}</p><div class="ph">{b}</div></div>' for t, b in items)
    return f'<!doctype html><html lang="ru"><meta charset="utf-8"><style>{MORE}</style><div class="row">{cols}</div></html>'


def chat():
    me = lambda t: f'<div class="me">{t}</div>'
    it = lambda t: f'<div class="it">{t}</div>'
    field = f'<div class="type"><div class="in">Напишите или скажите</div><div class="round">{ic("mic")}</div></div>'
    ask = lambda *x: '<div class="chips" style="margin:0 0 10px">' + "".join(f"<span>{t}</span>" for t in x) + "</div>"
    return screens(
        ("1. Пишет или говорит, как в сообщении", '<div class="t">Рейс <small>54 860 ₽ · 28 494 ₸ · 510 ¥</small></div>'
         + me("стоянка 300") + it("<b>Стоянка, 300 ₽</b>Записал") + me("заправился 605 литров 41140")
         + it("<b>Заправка 605 л, 41 140 ₽</b>68 ₽ за литр. Записал") + me("перевели 35 тысяч на карту") + it("<b>Получил 35 000 ₽</b>Записал")
         + me("гостиница Москва 3000") + it("<b>Гостиница Москва, 3 000 ₽</b>Записал") + field),
        ("2. Если неясно, переспрашивает", '<div class="t">Рейс <small>54 860 ₽ · 28 494 ₸ · 510 ¥</small></div>'
         + me("такси 20") + it("<b>Такси, 20</b>В какой валюте?") + ask("юани", "рубли", "тенге") + me("юани") + it("<b>Такси, 20 ¥</b>Записал")
         + me("нет, не 20, а 25") + it("<b>Такси, 25 ¥</b>Исправил") + field),
        ("3. В конце задаёт вопросы по одному", '<div class="t">Завершить рейс</div>' + it("Какой пробег?") + me("1 120 214")
         + it("Сколько рублей осталось?<br>По записям 7 798,39 ₽") + me("7800") + it("<b>Сходится</b>Сколько тенге осталось?") + me("0")
         + it("Не хватает записи на 13 006 ₸. Что это было?") + ask("Добавил своих", "Забыл записать") + field))


def tiles():
    tile = lambda i, t: f"<div>{ic(i, 38)}{t}</div>"
    home = ('<div class="t">Россия <small>54 860 ₽ на руках</small></div><div class="tiles">' + tile("fuel", "Заправка") + tile("circle-parking", "Стоянка")
            + tile("car-taxi-front", "Такси") + tile("shower-head", "Душ") + tile("bed", "Гостиница") + tile("pencil", "Другое") + "</div>"
            '<div class="b o" style="margin-top:14px">Получил деньги</div><div class="b o" style="margin-top:auto;background:#f1f5f9;color:#111827">Все записи: 31</div>')
    pay = ('<div class="t">Стоянка <small>отмена</small></div><div class="big">300 ₽</div><p class="g" style="text-align:center">Вы в России, поэтому рубли</p>'
           '<div class="chips" style="justify-content:center"><span>₸</span><span class="on">₽</span><span>¥</span><span>$</span><span>€</span><span>Br</span></div>'
           + keys() + '<div class="b">Записать</div>')
    fuel = ('<div class="t">Заправка <small>отмена</small></div><div class="seg"><span class="on">Тягач</span><span>Реф</span></div>'
            '<div class="seg"><span class="on">Платил сам</span><span>Карта компании</span></div><div class="in"><span class="g">Литры</span><b>605</b></div>'
            '<div class="in"><span class="g">Сумма</span><b>41 140 ₽</b></div><p class="g" style="margin-top:9px">Выходит 68 ₽ за литр</p>' + keys() + '<div class="b">Записать</div>')
    return screens(("1. Большие плитки: на что потратил", home), ("2. Осталось набрать сумму", pay), ("3. Заправка", fuel))


def wallet_app():
    w = lambda n, s, note: f'<div class="wal"><div><small>{n}</small><b>{s}</b><small>{note}</small></div></div>'
    row = lambda a, n, s: f'<div class="l"><span>{a}<small>{n}</small></span><b>{s}</b></div>'
    home = ('<div class="t">Мои кошельки</div>' + w("Рубли", "54 860 ₽", "потратил 190 140") + w("Тенге", "28 494 ₸", "потратил 193 506")
            + w("Юани", "510 ¥", "потратил 490") + '<div class="wal" style="background:none;border:1px dashed #94a3b8"><span>Другая валюта</span>' + ic("plus")
            + '</div><div class="wal"><div><small>Карта компании, топливо</small><b>2 296,29 л</b></div></div>'
            f'<div class="b o" style="margin-top:auto;display:flex;gap:9px;justify-content:center">{ic("arrow-left-right")}Поменял деньги</div>')
    one = ('<div class="t">Рубли</div><div class="big" style="margin-top:0">54 860 ₽</div><p class="g" style="text-align:center;margin-bottom:14px">должно быть на руках и на карте</p>'
           f'<div class="two"><div class="b">{ic("minus")}Потратил</div><div class="b o">{ic("plus")}Получил</div></div><div style="height:12px"></div>'
           + row("Заправка, Владимир", "сегодня · 605 л", "−41 140") + row("Стоянка", "сегодня", "−300") + row("Такси", "вчера", "−390")
           + row("Гостиница Москва", "вчера", "−3 000") + row("Платная дорога", "28 ноября", "−2 366") + row("Наличные", "10 ноября", "+200 000")
           + row("С прошлого рейса", "10 ноября", "+10 000"))
    swap = ('<div class="t">Поменял деньги <small>отмена</small></div><p style="font-weight:600;margin-top:8px">Отдал</p><div class="in"><b style="font-size:24px">10 000</b><b>₽</b></div>'
            '<p style="font-weight:600;margin-top:18px">Получил</p><div class="in"><b style="font-size:24px">60 000</b><b>₸</b></div>'
            '<p class="g" style="margin-top:12px">6 ₸ за рубль. Оба кошелька изменятся сами.</p>' + keys() + '<div class="b">Записать</div>')
    return screens(("1. Кошелёк на каждую валюту", home), ("2. Открыл рубли: потратил или получил", one), ("3. Обмен валюты", swap))


def photo():
    bill = '<div class="bill"><b>ГОСТИНИЦА</b><br>Москва<br>05.12.2026<br>Номер 1 сутки<br>------------------<br><b style="font-size:15px">ИТОГ 3000,00</b></div>'
    home = (f'<div class="t">Снимите чек <small>54 860 ₽</small></div><div class="cam">{bill}</div>'
            f'<div style="margin:16px auto 0"><div class="round" style="width:74px;height:74px">{ic("camera", 34)}</div></div>'
            '<div class="two" style="margin-top:auto"><div class="b o">Без чека</div><div class="b o">Получил</div></div>')
    check = ('<div class="t">Проверьте</div><div class="big">3 000 ₽</div><div class="in"><span class="g">На что</span><b>Гостиница</b></div>'
             '<div class="in"><span class="g">Дата</span><b>5 декабря</b></div><div class="in"><span class="g">Валюта</span><b>₽ рубли</b></div>'
             '<p class="g" style="margin-top:14px;line-height:1.45">Всё заполнено с чека. Ошибка – нажмите на строку и поправьте.</p>'
             '<div style="margin-top:auto;display:grid;gap:9px"><div class="b">Всё верно</div><div class="b o">Снять ещё раз</div></div>')
    row = lambda i, a, n, s: f'<div class="l" style="align-items:center"><span class="th">{ic(i, 20)}</span><span style="flex:1">{a}<small>{n}</small></span><b>{s}</b></div>'
    feed = ('<div class="t">Все записи</div>' + row("receipt", "Гостиница Москва", "5 декабря · чек", "−3 000 ₽") + row("receipt", "Заправка, Владимир", "4 декабря · чек · 605 л", "−41 140 ₽")
            + row("pencil", "Стоянка", "4 декабря · без чека", "−300 ₽") + row("pencil", "Такси", "3 декабря · без чека", "−390 ₽")
            + row("receipt", "Платная дорога", "2 декабря · чек", "−2 366 ₽") + row("pencil", "Получил на карту", "19 ноября", "+122 000 ₸")
            + '<div class="b" style="margin-top:auto">Завершить рейс</div>')
    return screens(("1. Сразу камера", home), ("2. Проверил и подтвердил", check), ("3. Все чеки рейса на месте", feed))


# ---------- бумага ----------
MONEY = (("₸ тенге", "₸"), ("₽ рубли", "₽"), ("¥ юани", "¥"), ("$ доллары", "$"), ("€ евро", "€"), ("Br бел. рубли", "Br"))
SWAP = "Поменяли деньги: что отдали – в «Потратил», что взяли – в «Получил»."


def got(v):
    return {"прошлый рейс": "с прошлого рейса"}.get(v["how"], v["how"])


def spent(d):
    return ([(None, fuel_name(v), v["l"], v["cur"], v["sum"]) for v in d.get("fuel") or []]
            + [(v["date"], v["what"], "", v["cur"], v["sum"]) for v in d.get("spend") or []])


def top(d):
    start = d.get("start") or {}
    return line(("Водитель", d.get("driver")), ("Тягач", ""), ("Прицеп", ""), ("Дата выезда", start.get("date")), ("Пробег на выезде, км", num(start.get("km"))))


def rest(d):
    left = d.get("left") or {}
    return "<h2>Денег осталось, наличные и карта вместе. Нет – 0</h2>" + line(*((t, num((left.get(c) or {}).get("cash"))) for t, c in MONEY))


def columns(d):
    """Валюта - это столбик: писать её не нужно."""
    split = lambda cur, total: [("r w", num(total) if cur == c else "") for c in "₸₽¥"] + [("r w", f"{num(total)} {cur}" if cur in ("$", "€", "Br") else "")]
    widths = [7, 17, 0, 18, 26, 25, 18, 24]
    names = ["₸", "₽", "¥", "$ € Br"]

    def spend_rows(first, count):
        out = []
        for i in range(first, first + count):
            a = spent(d)[i] if i < len(spent(d)) else ("",) * 5
            out.append([("n", i + 1), ("m w", a[0]), ("w", a[1]), ("r w", num(a[2])), *split(a[3], a[4])])
        return tab(widths, ["№", "Дата", "На что потратил", "Литры", *names], out, 7.3)

    rows = []
    for i in range(7):
        v = (d.get("receipts") or [])[i] if i < len(d.get("receipts") or []) else None
        rows.append([("n", i + 1), ("m w", v and v.get("date")), ("w", v and got(v)), *split(v and v["cur"], v and v["sum"])])
    one = ('<h1>Отчёт за рейс</h1>' + top(d) + '<p class="s"><b>Сумму пишите в столбик своей валюты.</b> Доллары, евро, бел. рубли – в последний, со значком. '
           f"За топливо платила карта компании – только литры. {SWAP}</p><h2>Получил</h2>"
           + tab([7, 17, 0, 26, 25, 18, 24], ["№", "Дата", "Откуда", *names], rows, 7.3) + "<h2>Потратил</h2>" + spend_rows(0, 22))
    left = d.get("left") or {}
    two = ("<h2 style='margin-top:0'>Потратил, продолжение</h2>" + spend_rows(22, 28)
           + tab([0, 26, 25, 18, 24], None, [[("", "Денег осталось (наличные и карта), нет – 0")]
                 + [("r w", num((left.get(c) or {}).get("cash"))) for c in "₸₽¥"] + [("", "")]], 9.5, "sum") + ends(d))
    return doc([sheet(one, 1, "столбики"), sheet(two, 2, "столбики")])


WIDE = """<style>@page{size:297mm 210mm}.p{width:297mm;height:210mm;padding:8mm 10mm}.foot{left:10mm;right:10mm;bottom:3.5mm}h2{margin:3mm 0 1mm}
.w{font-size:12pt}.half{position:absolute;top:0;width:148.5mm;height:210mm;padding:9mm 10mm}.fold{position:absolute;left:148.5mm;top:0;height:210mm;border-left:.2mm dashed #999}</style>"""


def wide(pages):
    return doc(pages).replace("</head>", "").replace("</style>", "</style>" + WIDE, 1)


def calendar(d):
    """Строка - день: дни по странам считаются сами."""
    days, fuel, cost = [], {}, {}
    if d:
        plan = [("Казахстан", "₸", 4), ("Китай", "¥", 8), ("Казахстан", "₸", 2), ("Россия", "₽", 13), ("Казахстан", "₸", 1)]
        n = 0
        for land, cur, count in plan:
            for _ in range(count):
                days.append((f"{10 + n}.11" if n < 21 else f"{n - 20:02d}.12", land, cur))
                n += 1
        for key, items, step in (("f", d["fuel"], 1), ("s", d["spend"], 2)):
            for cur in "₸₽¥":
                own = [i for i, x in enumerate(days) if x[2] == cur]
                mine = [v for v in items if (v["cur"] or "₸") == cur]
                for j, v in enumerate(mine):
                    (fuel if key == "f" else cost).setdefault(own[(j // step) % len(own)], []).append(v)

    def part(first, count):
        out = []
        for i in range(first, first + count):
            date, land, _ = days[i] if i < len(days) else ("", "", "")
            f = (fuel.get(i) or [{}])[0]
            place = f'{f["place"]}{" реф" if f["tank"] == "Р" else ""}' if f else ""
            c = (cost.get(i) or []) + [{}] * 3
            out.append([("m w", date), ("w", land), ("w", place), ("r w", num(f.get("l"))), ("r w", num(f.get("sum")))]
                       + [x for v in c[:3] for x in (("w", v.get("what")), ("r w", num(v.get("sum"))))])
        return tab([15, 22, 31, 15, 18, 0, 20, 0, 20, 0, 20], ["Дата", "Страна", "Заправка: где", "Литры", "Сумма", "Потратил", "Сумма", "Потратил", "Сумма", "Потратил", "Сумма"], out, 7.7)

    r = [f'{v.get("date") or ""} {got(v)} {num(v["sum"])} {v["cur"]}' for v in d.get("receipts") or []] + [""] * 8
    one = ("<h1>Календарь рейса</h1>" + top(d) + '<p class="s"><b>Одна строка – один день.</b> Деньги считаются в валюте страны. Платили в другой – поставьте значок рядом с суммой. '
           "Не хватило места – продолжите на пустой строке. За топливо платила карта компании – только литры.</p>"
           "<h2>Получил: дата, откуда, сумма и валюта</h2>" + tab([0] * 4, None, [[("w", x) for x in r[:4]], [("w", x) for x in r[4:8]]], 7.2)
           + "<div style='height:2mm'></div>" + part(0, 15))
    end = d.get("end") or {}
    two = part(15, 17) + "<h2>Конец рейса</h2>" + line(("Дата", end.get("date")), ("Пробег, км", ""), ("Топливо в баке, л", ""), ("Топливо реф, л", ""), ("Моточасы реф", "")) + rest(d)
    return wide([sheet(one, 1, "календарь"), sheet(two, 2, "календарь")])


def booklet(d):
    """A4 складывается пополам: четыре страницы A5."""
    start = d.get("start") or {}
    rows = []
    for i in range(12):
        v = (d.get("receipts") or [])[i] if i < len(d.get("receipts") or []) else {}
        rows.append([("m w", v.get("date")), ("w", got(v) if v else ""), ("m w", v.get("cur")), ("r w", num(v.get("sum")))])
    cover = ("<h1>Книжка рейса</h1>" + line(("Водитель", d.get("driver")), ("Тягач", "")) + line(("Прицеп", ""), ("Дата выезда", start.get("date")))
             + line(("Пробег на выезде, км", num(start.get("km"))), ("Топливо в баке, л", "")) + "<h2>Получил деньги</h2>"
             + tab([18, 0, 18, 30], ["Дата", "Откуда", "Валюта", "Сумма"], rows, 7.4) + f'<p class="s">{SWAP}</p>')

    def part(first, count, title):
        out = []
        for i in range(first, first + count):
            a = spent(d)[i] if i < len(spent(d)) else ("",) * 5
            out.append([("m w", a[0]), ("w", a[1]), ("r w", num(a[2])), ("m w", a[3]), ("r w", num(a[4]))])
        return f"<h2 style='margin-top:0'>{title}</h2>" + tab([16, 0, 19, 15, 27], ["Дата", "На что", "Литры", "Валюта", "Сумма"], out, 7.3)

    left, end = d.get("left") or {}, d.get("end") or {}
    lands = [("Казахстан", "₸"), ("Россия", "₽"), ("Китай", "¥"), ("Беларусь", "Br"), ("Европа", "€"), ("Другая", "$")]
    day = [(t, (left.get(c) or {}).get("days")) for t, c in lands]
    cash = [(t, num((left.get(c) or {}).get("cash"))) for t, c in MONEY]
    back = ("<h1>Конец рейса</h1>" + line(("Дата", end.get("date")), ("Пробег, км", "")) + line(("Топливо в баке, л", ""), ("Топливо реф, л", ""), ("Моточасы реф", ""))
            + "<h2>Сколько дней был</h2>" + line(*day[:3]) + line(*day[3:]) + "<h2>Денег осталось, наличные и карта вместе. Нет – 0</h2>" + line(*cash[:3]) + line(*cash[3:])
            + '<p class="s" style="margin-top:8mm">Сфотографируйте обе стороны развёрнутого листа и отправьте в приложении или отдайте в офис.</p>' + line(("Подпись", "")))
    side = lambda a, b, n: (f'<section class="p"><div class="half" style="left:0">{a}</div><div class="half" style="left:148.5mm">{b}</div><div class="fold"></div>'
                            f'<div class="foot"><span>Logistix · книжка</span><span>Сторона {n} из 2</span></div></section>')
    return wide([side(back, cover, 1), side(part(0, 24, "Потратил"), part(24, 24, "Потратил, продолжение"), 2)])


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    for name, make in (("chat", chat), ("tiles", tiles), ("wallet", wallet_app), ("photo", photo)):
        folder.joinpath(f"m-{name}.html").write_text(make(), "utf-8")
    for name, make in (("columns", columns), ("calendar", calendar), ("booklet", booklet)):
        folder.joinpath(f"m-{name}.html").write_text(make(EXAMPLE), "utf-8")
