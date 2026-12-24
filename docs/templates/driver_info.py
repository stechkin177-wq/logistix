"""Макеты отчёта водителя от списка сведений владельца (рейс вымышленный).

Бумага: 1 по разделам, 2 по странам. Телефон: 1 разделы, 2 страны. python driver_info.py КАТАЛОГ"""

import sys
from decimal import Decimal
from pathlib import Path

from driver_more import ic, screens
from driver_simple import doc, line, num, sheet, tab

CUR = [("₸", "тенге", "Казахстан"), ("₽", "рубли", "Россия"), ("¥", "юани", "Китай"),
       ("Br", "бел. рубли", "Беларусь"), ("€", "евро", "Европа"), ("$", "доллары", "Другая страна")]
MAIN = ["Стоянки", "Платные дороги", "Душ, стирка", "ГАИ, штрафы", "Транспортная инспекция", "Гостиница"]
TRIP = {
    "driver": "Иванов И. И.", "truck": "123 ABC 02", "trailer": "45 BCD 02",
    "start": ("02.11.26", 482150, 600, 150, 3120), "end": ("25.11.26", 491830, 220, 60, 3385),
    "days": {"₸": 8, "₽": 11, "¥": 2, "Br": 3}, "norm": {"₸": 7000, "₽": 2000, "¥": 200, "Br": 40},
    "prev": {"₸": 15000, "₽": 4200}, "cash": {"₸": 150000, "₽": 120000, "¥": 2000, "Br": 300},
    "transfers": [("14.11", 80000, "₸"), ("18.11", 40000, "₽")], "swap": [("09.11", 10000, "₽", 60000, "₸")],
    "fuel": [("08.11", "Кокшетау", "Т", 250, 82500, "₸"), ("10.11", "Курган", "Т", 300, 21000, "₽"), ("13.11", "Казань", "Т", 320, 22720, "₽"),
             ("15.11", "Москва", "Р", 80, 5680, "₽"), ("19.11", "Минск", "Т", 60, 156, "Br")],
    "card": [("05.11", "Алматы", "Т", 700, "₸"), ("05.11", "Алматы", "Р", 150, "₸"), ("07.11", "Астана", "Т", 400, "₸")],
    "main": {"Стоянки": {"₸": 6000, "₽": 3300, "¥": 100, "Br": 20}, "Платные дороги": {"₽": "14250.50"},
             "Душ, стирка": {"₸": 1000, "₽": 900}, "ГАИ, штрафы": {"₽": 500}, "Гостиница": {"₸": 10000}},
    "other": [("04.11", "страховка", 90, "¥"), ("04.11", "такси", 60, "¥"), ("05.11", "пломба", 45000, "₸"), ("05.11", "СВХ", 15000, "₸"),
              ("12.11", "связь", 1200, "₽"), ("14.11", "шиномонтаж", 3000, "₽"), ("16.11", "ремень генератора", 6400, "₽")],
    "on_card": {"₸": 60000, "₽": 30000},
}


def rest(d, cur):
    """Сколько должно остаться: получил - потратил - командировочные."""
    if not d:
        return None
    n = Decimal(d["prev"].get(cur, 0)) + d["cash"].get(cur, 0) + sum(v[1] for v in d["transfers"] if v[2] == cur)
    n += sum(v[3] for v in d["swap"] if v[4] == cur) - sum(v[1] for v in d["swap"] if v[2] == cur)
    n -= sum(v[4] for v in d["fuel"] if v[5] == cur) + sum(v[2] for v in d["other"] if v[3] == cur)
    n -= sum(Decimal(str(v.get(cur, 0))) for v in d["main"].values()) + d["days"].get(cur, 0) * d["norm"].get(cur, 0)
    return n


def cash_left(d, cur):
    return num(rest(d, cur) - d["on_card"].get(cur, 0)) if d and cur in d["days"] else ""


def get(items, i, n):
    return items[i] if i < len(items) else ("",) * n


H2 = "<h2 style='margin:3.2mm 0 1mm'>"


def trip_table(d):
    rows = []
    for t, k in (("Выезд", "start"), ("Приезд", "end")):
        v = d.get(k) or ("",) * 5
        rows.append([("", f"<b>{t}</b>"), ("m w", v[0]), *(("r w", num(x)) for x in v[1:])])
    return tab([24, 30, 0, 0, 0, 0], ["", "Дата", "Пробег, км", "Топливо тягач, л", "Топливо реф, л", "Моточасы реф"], rows, 8.4)


def top(d):
    return line(("Водитель", d.get("driver")), ("Тягач", d.get("truck")), ("Прицеп", d.get("trailer")), ("Рейс №", "")) + "<div style='height:3mm'></div>" + trip_table(d)


def by_sections(d):
    days = d.get("days") or {}
    day = tab([0] * 7, [land for *_, land in CUR] + ["Всего дней"], [[("m w", days.get(c)) for c, *_ in CUR] + [("m w", sum(days.values()) or "")]], 8.4)
    money = tab([36, 0, 0, 0, 0], ["Валюта", "Было с прошлого рейса", "Выдали наличными", "Осталось наличными", "Осталось на карте"],
                [[("", f"<b>{c}</b>&ensp;{n}"), ("r w", num((d.get("prev") or {}).get(c))), ("r w", num((d.get("cash") or {}).get(c))),
                  ("r w", cash_left(d, c)), ("r w", num((d.get("on_card") or {}).get(c)))] for c, n, _ in CUR], 10)
    tr, sw = d.get("transfers") or [], d.get("swap") or []
    transfers = tab([18, 0, 18], ["Дата", "Сумма", "Валюта"], [[("m w", v[0]), ("r w", num(v[1])), ("m w", v[2])] for v in (get(tr, i, 3) for i in range(11))], 8.4)
    swap = tab([18, 0, 13, 0, 13], ["Дата", "Отдал", "Вал.", "Получил", "Вал."],
               [[("m w", v[0]), ("r w", num(v[1])), ("m w", v[2]), ("r w", num(v[3])), ("m w", v[4])] for v in (get(sw, i, 5) for i in range(5))], 8.4)
    one = ("<h1>Отчёт за рейс</h1>" + top(d) + H2 + "1. Сколько дней был в стране</h2>" + day + H2 + "2. Деньги <span style='font-weight:400;font-size:9pt'>– если ничего нет, пишите 0</span></h2>" + money
           + '<div style="display:flex;gap:5mm"><div style="width:76mm">' + H2 + "3. Переводы на карту в рейсе</h2>" + transfers + '</div><div style="flex:1">'
           + H2 + "4. Обмен валюты</h2>" + swap + H2 + "Заметки для офиса</h2><div style='border:.2mm solid #777;height:34mm'></div></div></div>"
           + '<div style="width:90mm;margin-top:3mm">' + line(("Подпись водителя", "")) + "</div>")
    fu, ca, ot = d.get("fuel") or [], d.get("card") or [], d.get("other") or []
    fuel = tab([15, 0, 10, 17, 24, 13], ["Дата", "Город", "Т / Р", "Литры", "Сумма", "Вал."],
               [[("m w", v[0]), ("w", v[1]), ("m w", v[2]), ("r w", num(v[3])), ("r w", num(v[4])), ("m w", v[5])] for v in (get(fu, i, 6) for i in range(12))], 7.4)
    card = tab([15, 0, 10, 17], ["Дата", "Город", "Т / Р", "Литры"],
               [[("m w", v[0]), ("w", v[1]), ("m w", v[2]), ("r w", num(v[3]))] for v in (get(ca, i, 5) for i in range(12))], 7.4)
    main = tab([44, 0, 0, 0, 0, 0, 0], ["Всего за рейс"] + [f"{c} {n}" for c, n, _ in CUR],
               [[("", t), *(("r w", num(((d.get("main") or {}).get(t) or {}).get(c))) for c, *_ in CUR)] for t in MAIN], 7.6)
    part = lambda a: tab([15, 0, 24, 13], ["Дата", "На что", "Сумма", "Вал."],
                         [[("m w", v[0]), ("w", v[1]), ("r w", num(v[2])), ("m w", v[3])] for v in (get(ot, i, 4) for i in range(a, a + 13))], 7.4)
    two = ('<div style="display:flex;gap:4mm"><div style="width:113mm"><h2 style="margin:0 0 1mm">5. Заправки за деньги</h2>' + fuel
           + '</div><div style="flex:1"><h2 style="margin:0 0 1mm">6. По топливной карте</h2>' + card + "</div></div>"
           + H2 + "7. Основные расходы</h2>" + main + H2 + "8. Прочие расходы <span style='font-weight:400;font-size:9pt'>– всё, чего нет выше, своими словами</span></h2>"
           + f'<div style="display:flex;gap:4mm"><div style="flex:1">{part(0)}</div><div style="flex:1">{part(13)}</div></div>')
    return doc([sheet(one, 1, "по разделам. Т – тягач, Р – реф"), sheet(two, 2, "по разделам. Т – тягач, Р – реф")])


def by_country(d):
    def block(cur, fuel_n, card_n, move_n, cost_n, h=6.9):
        name, land = next((n, t) for c, n, t in CUR if c == cur)
        mine = lambda k, i: [v for v in d.get(k) or [] if v[i] == cur]
        two = lambda rows, w=30: tab([0, w], None, rows, h)
        moves = [("перевод на карту", v[0], v[1]) for v in mine("transfers", 2)] + [("обмен", v[0], v[3]) for v in mine("swap", 4)]
        costs = [("обмен", v[0], v[1]) for v in mine("swap", 2)] + [(t.lower(), "", v[cur]) for t, v in (d.get("main") or {}).items() if cur in v]
        costs += [(v[1], v[0], v[2]) for v in mine("other", 3)]
        fuel, card = mine("fuel", 5), mine("card", 4)
        tank = lambda v: v[1] + (" реф" if v[2] == "Р" else "")
        got = [[("", "Было с прошлого рейса"), ("r w", num((d.get("prev") or {}).get(cur)))], [("", "Выдали наличными"), ("r w", num((d.get("cash") or {}).get(cur)))]]
        line3 = lambda v: [("m w", v[1]), ("w", v[0]), ("r w", num(v[2]))]
        return (f'<div style="flex:1;min-width:0"><div style="display:flex;justify-content:space-between;align-items:end;margin:3mm 0 1mm"><b style="font-size:12.5pt">{land}, {cur} {name}</b>'
                f'<span style="font-size:8.5pt">дней <span class="w" style="display:inline-block;width:13mm;border-bottom:.3mm solid #111;text-align:center">{(d.get("days") or {}).get(cur) or "&nbsp;"}</span></span></div>'
                + two(got) + tab([15, 0, 30], ["Дата", "Получил ещё: перевод, обмен", "Сумма"], [line3(get(moves, i, 3)) for i in range(move_n)], h)
                + tab([15, 0, 18, 26], ["Дата", "Заправка за деньги", "Литры", "Сумма"],
                      [[("m w", v[0]), ("w", tank(v) if v[1] else ""), ("r w", num(v[3])), ("r w", num(v[4]))] for v in (get(fuel, i, 6) for i in range(fuel_n))], h)
                + (tab([15, 0, 18], ["Дата", "По топливной карте", "Литры"],
                       [[("m w", v[0]), ("w", tank(v) if v[1] else ""), ("r w", num(v[3]))] for v in (get(card, i, 5) for i in range(card_n))], h) if card_n else "")
                + tab([15, 0, 30], ["Дата", "Расходы", "Сумма"], [line3(get(costs, i, 3)) for i in range(cost_n)], h)
                + tab([0, 30], None, [[("", "Осталось наличными"), ("r w", cash_left(d, cur))], [("", "Осталось на карте"), ("r w", num((d.get("on_card") or {}).get(cur)))]], 7.4, "sum")
                + "</div>")

    pair = lambda *b: f'<div style="display:flex;gap:5mm">{"".join(b)}</div>'
    one = "<style>.sum td{height:7.4mm}</style><h1>Отчёт за рейс</h1>" + top(d) + pair(block("₸", 5, 4, 3, 12, 6.95), block("₽", 5, 4, 3, 12, 6.95))
    two = pair(block("¥", 2, 0, 1, 8, 7.1), block("Br", 2, 0, 1, 8, 7.1)) + "<div style='height:3mm'></div>" + pair(block("€", 2, 0, 1, 8, 7.1), block("$", 2, 0, 1, 8, 7.1))
    return doc([sheet(one, 1, "по странам. Реф заправляли – напишите «реф»"), sheet(two, 2, "по странам. Не хватило строк – возьмите ещё лист")])


def money(cur, n):
    return f"{num(n)} {cur}"


def row(a, note, total):
    return f'<div class="l"><span>{a}<small>{note}</small></span><b>{total}</b></div>'


def app_sections(d):
    left = "".join(f"<div><small>{n.capitalize()}</small>{money(c, rest(d, c))}</div>" for c, n, _ in CUR[:4])
    home = ('<div class="t">Мой рейс <small>выезд 2 ноября</small></div>'
            + row("Дни в странах", "Китай 2, Казахстан 8, Россия 11, Беларусь 3", "24") + row("Выдали наличными", "₸ ₽ ¥ Br", "4 валюты") + row("Переводы на карту", "14 и 18 ноября", "2")
            + row("Заправки за деньги", "Казахстан, Россия, Беларусь", "1 010 л") + row("Топливная карта", "платит компания", "1 250 л")
            + row("Основные расходы", "стоянки, дороги, душ, гостиница", "9") + row("Прочие расходы", "всё остальное", "7") + row("Обмен валюты", "9 ноября", "1")
            + f'<div class="b" style="margin-top:auto;display:flex;gap:9px;justify-content:center">{ic("plus")}Добавить</div>')
    pick = ('<div class="t">Добавить <small>отмена</small></div><div class="tiles">'
            + "".join(f"<div>{ic(i, 36)}{t}</div>" for i, t in (("pencil", "Расход"), ("fuel", "Заправка"), ("receipt", "Топл. карта"), ("plus", "Перевод"), ("arrow-left-right", "Обмен"), ("camera", "Фото чека")))
            + '</div><p class="g" style="margin-top:18px;line-height:1.5">Дальше только сумма, валюта и пара слов. Дату и страну приложение подставит само, их можно поправить.</p>')
    end = ('<div class="t">Приехал</div><div class="in" style="margin-top:0"><span class="g">Дата приезда</span><b>25 ноября</b></div><div class="in"><span class="g">Пробег, км</span><b>491 830</b></div>'
           '<p style="font-weight:600;margin:16px 0 8px">Должно остаться</p><div class="w" style="grid-template-columns:1fr 1fr">' + left + "</div>"
           '<p style="font-weight:600;margin:4px 0 0">Сколько на самом деле?</p><div class="in"><span class="g">Рубли: наличные</span><b>' + cash_left(d, "₽") + '</b></div>'
           '<div class="in"><span class="g">Рубли: на карте</span><b>30 000</b></div><p style="color:#166534;margin-top:12px;font-weight:600">Рубли сошлись. Дальше тенге.</p><div class="b" style="margin-top:auto">Дальше</div>')
    return screens(("1. Все сведения рейса на одном экране", home), ("2. Добавить: шесть понятных плиток", pick), ("3. Приехал: сверка по валютам", end))


def app_countries(d):
    here = ('<div class="t">Россия <small>5-й день</small></div><div class="wal"><div><small>Рублей на руках и на карте</small><b>69 280 ₽</b></div></div>'
            '<div class="two" style="margin-bottom:10px"><div class="b">Расход</div><div class="b">Заправка</div></div><div class="two" style="margin-bottom:8px"><div class="b o">Перевод</div><div class="b o">Обмен</div></div>'
            + row("Заправка, Казань", "13 ноября · 320 л", "−22 720 ₽") + row("Связь", "12 ноября", "−1 200 ₽") + row("Заправка, Курган", "10 ноября · 300 л", "−21 000 ₽") + row("Обмен на тенге", "9 ноября", "−10 000 ₽")
            + '<div class="b o" style="margin-top:auto">Въехал в другую страну</div>')
    border = ('<div class="t">Куда въехали? <small>отмена</small></div>'
              + "".join(f'<div class="wal" style="padding:14px 18px{";background:#2563eb;color:#fff" if land == "Беларусь" else ""}"><span style="font-weight:600;font-size:18px">{land}</span><span>{c}</span></div>'
                        for c, _, land in CUR if land != "Россия")
              + '<p class="g" style="line-height:1.5;margin-top:4px">С этого дня считаем дни в Беларуси, а расходы предлагаем в бел. рублях. Командировочные посчитаются сами.</p><div class="b" style="margin-top:auto">Подтвердить</div>')
    total = ('<div class="t">Итог рейса <small>2 – 25 ноября</small></div>'
             + "".join(f'<div class="wal" style="padding:13px 18px"><div><small>{land}, {d["days"][c]} дн.</small><b style="font-size:21px">{money(c, rest(d, c))}</b><small>командировочные {money(c, d["days"][c] * d["norm"][c])}</small></div>'
                       f'<div style="color:#166534">{ic("check")}</div></div>' for c, _, land in CUR[:4])
             + '<div class="wal" style="padding:13px 18px"><div><small>Топливная карта компании</small><b style="font-size:21px">1 250 л</b></div></div><div class="b" style="margin-top:auto">Сдать отчёт</div>')
    return screens(("1. Страна, где вы сейчас", here), ("2. Граница: одно нажатие", border), ("3. Итог: дни и остатки сами", total))


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    for c, *_ in CUR[:4]:
        print(c, rest(TRIP, c))
    folder.joinpath("i-app1.html").write_text(app_sections(TRIP), "utf-8")
    folder.joinpath("i-app2.html").write_text(app_countries(TRIP), "utf-8")
    folder.joinpath("i-paper1.html").write_text(by_sections(TRIP), "utf-8")
    folder.joinpath("i-paper2.html").write_text(by_country(TRIP), "utf-8")
