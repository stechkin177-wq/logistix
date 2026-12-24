"""Макеты простого отчёта водителя: 1 телефон, 2 журнал, 3 кошельки. python driver_simple.py КАТАЛОГ."""

import sys
from pathlib import Path

from driver_sheet import EXAMPLE

CSS = """
@page{size:A4;margin:0}*{box-sizing:border-box;margin:0}body{font:9pt Inter,sans-serif;color:#111}
.p{position:relative;width:210mm;height:297mm;padding:9mm 11mm;page-break-after:always;overflow:hidden}
h1{font-size:15pt}h2{font-size:11.5pt;margin:4mm 0 1.2mm}.s{color:#444;font-size:9pt;line-height:1.4;margin-top:1mm}
table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:.2mm solid #777;padding:0 1.5mm;overflow:hidden;white-space:nowrap}
th{font-size:8pt;background:#eee;height:6mm}.n{text-align:center;color:#777;font-size:7pt;padding:0}
.w{font:700 14pt/1 Caveat;color:#1233a8}td.r{text-align:right}td.m{text-align:center}
.f{display:flex;gap:5mm;margin-top:2.5mm}.f div{flex:1;border-bottom:.3mm solid #111;height:8.6mm;font-size:7.5pt;color:#555;position:relative}
.f b{position:absolute;left:0;bottom:-.4mm;font:700 15pt/1.1 Caveat;color:#1233a8}
.sum td{border:.5mm solid #111;height:9.5mm;font-weight:700}.foot{position:absolute;bottom:5mm;left:11mm;right:11mm;font-size:7.5pt;color:#555;display:flex;justify-content:space-between}
"""


def num(value):
    if value in (None, ""):
        return ""
    whole, _, cents = str(value).partition(".")
    return f"{int(whole):,}".replace(",", " ") + (f",{cents}" if cents.strip("0") else "")


def tab(widths, heads, rows, h, cls=""):
    cols = "".join(f'<col style="width:{w}mm">' if w else "<col>" for w in widths)
    top = "<tr>" + "".join(f"<th>{x}</th>" for x in heads) + "</tr>" if heads else ""
    return (f'<table class="{cls}"><colgroup>{cols}</colgroup>{top}'
            + "".join(f'<tr style="height:{h}mm">' + "".join(f'<td class="{c}">{t or ""}</td>' for c, t in r) + "</tr>" for r in rows)
            + "</table>")


def line(*pairs):
    return '<div class="f">' + "".join(f"<div>{t}<b>{v or ''}</b></div>" for t, v in pairs) + "</div>"


def sheet(body, side, name):
    return (f'<section class="p">{body}<div class="foot"><span>Logistix · {name}</span>'
            f"<span>Сторона {side} из 2</span></div></section>")


def fuel_name(v):
    return f'{"заправка" if v["tank"] == "Т" else "заправка реф"}, {v["place"]}'


def doc(pages):
    return (f'<!doctype html><html lang="ru"><meta charset="utf-8"><title>Отчёт водителя</title><style>{CSS}</style>'
            + "".join(pages) + "</html>")


def ends(d):
    """Конец рейса: показания и дни. Командировочные считает система: дни x норма."""
    days = d.get("left") or {}
    return ("<h2>Конец рейса</h2>" + line(("Дата", (d.get("end") or {}).get("date")), ("Пробег, км", ""), ("Топливо в баке, л", ""),
                                          ("Топливо реф, л", ""), ("Моточасы реф", ""))
            + "<h2>Сколько дней был</h2>" + line(*((t, (days.get(c) or {}).get("days")) for t, c in (
                ("Казахстан", "₸"), ("Россия", "₽"), ("Китай", "¥"), ("Беларусь", "Br"), ("Европа", "€"), ("Другая страна", "$")))))


def journal(d):
    rows = [(v.get("date"), "остаток с прошлого рейса" if v["how"] == "прошлый рейс" else v["how"], "", v["cur"], v["sum"], "") for v in d.get("receipts") or []]
    rows += [(None, fuel_name(v), v["l"], v["cur"], "", v["sum"]) for v in d.get("fuel") or []]
    rows += [(v["date"], v["what"], "", v["cur"], "", v["sum"]) for v in d.get("spend") or []]
    first, second = 30, 24

    def part(start, count):
        out = []
        for i in range(start, start + count):
            a = rows[i] if i < len(rows) else ("",) * 6
            out.append([("n", i + 1), ("m w", a[0]), ("w", a[1]), ("r w", num(a[2])), ("m w", a[3]), ("r w", num(a[4])), ("r w", num(a[5]))])
        return tab([7, 17, 0, 19, 17, 31, 31], ["№", "Дата", "Что было", "Литры", "Валюта", "Получил", "Потратил"], out, 7.4)

    left = d.get("left") or {}
    one = ("<h1>Журнал рейса</h1>" + line(("Водитель", d.get("driver")), ("Машина", ""), ("Дата выезда", (d.get("start") or {}).get("date")),
                                          ("Пробег на выезде, км", num((d.get("start") or {}).get("km"))))
           + '<p class="s" style="margin:2.5mm 0"><b>Одно событие – одна строка:</b> получил деньги, заправился, заплатил. '
             "За топливо платила карта компании – пишите только литры.</p>" + part(0, first))
    two = ("<h1>Журнал рейса, продолжение</h1><div style='height:2mm'></div>" + part(first, second) + ends(d)
           + "<h2>Денег осталось (наличные и карта вместе), нет – 0</h2>"
           + line(*((t, num((left.get(c) or {}).get("cash"))) for t, c in (
               ("₸ тенге", "₸"), ("₽ рубли", "₽"), ("¥ юани", "¥"), ("$ доллары", "$"), ("€ евро", "€"), ("Br бел. рубли", "Br")))))
    return doc([sheet(one, 1, "журнал"), sheet(two, 2, "журнал")])


def wallets(d):
    def wallet(cur, title, got, spent):
        a = [v for v in d.get("receipts") or [] if v["cur"] == cur]
        b = [(f'{fuel_name(v)} {num(v["l"])} л', v["sum"]) for v in d.get("fuel") or [] if v["cur"] == cur]
        b += [(v["what"], v["sum"]) for v in d.get("spend") or [] if v["cur"] == cur]
        up = [[("w", {"прошлый рейс": "с прошлого рейса"}.get(a[i]["how"], a[i]["how"]) if i < len(a) else ""),
               ("r w", num(a[i]["sum"]) if i < len(a) else "")] for i in range(got)]
        down = [[("w", b[i][0] if i < len(b) else ""), ("r w", num(b[i][1]) if i < len(b) else "")] for i in range(spent)]
        rest = num(((d.get("left") or {}).get(cur) or {}).get("cash"))
        return (f'<div style="flex:1;min-width:0"><h2 style="font-size:14pt">{title}</h2>' + tab([0, 29], ["Получил", "Сумма"], up, 7)
                + tab([0, 29], ["Потратил", "Сумма"], down, 7) + tab([0, 29], None, [[("", "Осталось"), ("r w", rest)]], 9.5, "sum") + "</div>")

    pair = lambda *w: f'<div style="display:flex;gap:5mm">{"".join(w)}</div>'
    one = ("<h1>Кошельки рейса</h1>" + line(("Водитель", d.get("driver")), ("Машина", ""), ("Дата выезда", (d.get("start") or {}).get("date")),
                                            ("Пробег на выезде, км", num((d.get("start") or {}).get("km"))))
           + '<p class="s">У каждой валюты свой кошелёк: сколько получил, на что потратил, сколько осталось.</p>'
           + pair(wallet("₸", "₸ Тенге", 4, 26), wallet("₽", "₽ Рубли", 4, 26)))
    card = [v for v in d.get("fuel") or [] if v["card"]]
    cells = [[("w", card[i]["place"] + (", реф" if card[i]["tank"] == "Р" else "") if i < len(card) else ""),
              ("r w", num(card[i]["l"]) if i < len(card) else "")] for i in range(16)]
    two = (pair(wallet("¥", "¥ Юани", 3, 14), wallet("$" if d.get("x") else "-", "Другая валюта: ____________", 3, 14))
           + "<h2>Заправки по карте компании <span style='font-weight:400;font-size:9pt'>– только литры</span></h2>"
           + pair(tab([0, 25], ["Где", "Литры"], cells[:8], 7), tab([0, 25], ["Где", "Литры"], cells[8:], 7)) + ends(d))
    return doc([sheet(one, 1, "кошельки"), sheet(two, 2, "кошельки")])


PHONE = """
body{width:1290px;padding:34px 30px;background:#eef1f5;font:15px Inter,sans-serif;color:#111827}*{box-sizing:border-box;margin:0}
.row{display:flex;gap:30px}.c{width:390px}.c>p{font-weight:600;font-size:17px;margin-bottom:14px}
.ph{height:800px;background:#fff;border-radius:38px;border:9px solid #111827;overflow:hidden;display:flex;flex-direction:column;padding:20px 18px 18px}
.t{display:flex;justify-content:space-between;align-items:center;font-weight:600;font-size:18px;margin-bottom:14px}.t small,.g{color:#4b5563;font-weight:400;font-size:13px}
.w{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px}.w div{background:#f1f5f9;border-radius:14px;padding:10px;font-weight:700;font-size:16px;white-space:nowrap}.w small{display:block;font-weight:400;color:#4b5563;font-size:12px}.red{color:#b91c1c}
.l{display:flex;justify-content:space-between;padding:11px 0;border-bottom:1px solid #e5e7eb;gap:8px}.l b{white-space:nowrap}.l small{display:block;color:#4b5563;font-size:12.5px}
.b{background:#2563eb;color:#fff;border-radius:15px;text-align:center;padding:16px;font-weight:600;font-size:17px}.b.o{background:#e8effd;color:#1d4ed8}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.chips span{border:1px solid #cbd5e1;border-radius:12px;padding:9px 13px}.chips .on{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:600}
.k{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin:auto 0 12px}.k span{background:#f1f5f9;border-radius:12px;text-align:center;font-size:23px;padding:10px}
.in{border:1px solid #cbd5e1;border-radius:12px;padding:12px 14px;display:flex;justify-content:space-between;margin-top:8px}
"""


def phone():
    def row(what, note, total, red=False):
        return f'<div class="l"><span>{what}<small>{note}</small></span><b class="{"" if red else "gr"}">{total}</b></div>'

    home = ('<div class="t">Рейс в пути <small>18-й день</small></div><div class="w"><div><small>Тенге</small>28 494 ₸</div>'
            '<div><small>Рубли</small>54 860 ₽</div><div><small>Юани</small>510 ¥</div></div>'
            + row("Заправка, Владимир", "сегодня · 605 л · чек есть", "−41 140 ₽") + row("Стоянка", "сегодня", "−300 ₽")
            + row("Такси", "вчера", "−390 ₽") + row("Перевод на карту", "19 ноября", "+122 000 ₸") + row("Заправка, Павлодар", "карта компании", "757,41 л")
            + row("Пломба", "12 ноября · чек есть", "−107 506 ₸")
            + '<div style="margin-top:auto;display:grid;gap:9px"><div class="b">Потратил</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:9px">'
              '<div class="b o">Получил</div><div class="b o">Заправился</div></div></div>')
    keys = "".join(f"<span>{x}</span>" for x in "123456789,0⌫")
    add = ('<div class="t">Потратил <small>отмена</small></div><div style="font-size:42px;font-weight:700;text-align:center;margin:6px 0">3 000 ₽</div>'
           '<div class="chips" style="justify-content:center"><span>₸</span><span class="on">₽</span><span>¥</span><span>$</span><span>€</span><span>Br</span></div>'
           '<div class="in"><span>Гостиница</span></div><p class="g" style="margin-top:12px">Что писали раньше</p><div class="chips" style="margin-top:6px"><span>Стоянка</span><span>Душ</span><span>Такси</span>'
           '<span class="on">Гостиница</span><span>СВХ</span></div><div class="in"><span>Сфотографировать чек</span><span class="g">по желанию</span></div>'
           f'<div class="k">{keys}</div><div class="b">Записать</div>')
    end = ('<div class="t">Завершить рейс</div><div class="in"><span class="g">Пробег, км</span><b>1 120 214</b></div><div class="in"><span class="g">Топливо в баке, л</span><b>100</b></div>'
           '<p style="font-weight:600;margin:18px 0 2px">Дней в стране</p><div class="w" style="margin-top:8px"><div><small>Казахстан</small>7</div><div><small>Россия</small>13</div><div><small>Китай</small>8</div></div>'
           '<p style="font-weight:600;margin:8px 0 2px">Сколько денег осталось?</p><p class="g">По записям должно быть 7 798,39 ₽</p>'
           '<div class="in"><span class="g">Рубли</span><b>7 800 ₽ ✓</b></div><div class="in"><span class="g">Тенге</span><b>0 ₸</b></div>'
           '<div style="background:#fef2f2;border-radius:12px;padding:12px 14px;margin-top:10px" class="red">Не хватает записи на 13 006 ₸. Добавил своих или забыл записать?</div>'
           '<div class="b" style="margin-top:auto">Сдать отчёт</div>')
    cols = "".join(f'<div class="c"><p>{t}</p><div class="ph">{b}</div></div>' for t, b in (
        ("1. Главный экран: сколько на руках", home), ("2. Записал трату сразу", add), ("3. Конец рейса: сверил и сдал", end)))
    return f'<!doctype html><html lang="ru"><meta charset="utf-8"><style>{PHONE}</style><div class="row">{cols}</div></html>'


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    folder.joinpath("s-phone.html").write_text(phone(), "utf-8")
    for name, make in (("journal", journal), ("wallets", wallets)):
        folder.joinpath(f"s-{name}.html").write_text(make(EXAMPLE), "utf-8")
        folder.joinpath(f"s-{name}-blank.html").write_text(make({}), "utf-8")
