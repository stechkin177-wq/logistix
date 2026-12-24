"""Сводный макет отчёта водителя: телефон (рейс, завершение, сдача) и приёмка в офисе. Рейс вымышленный.

python driver_final.py КАТАЛОГ"""

import sys
from pathlib import Path

from driver_more import MORE, ic, screens
from driver_simple import num

ORDER = ("₸", "₽", "¥", "Br", "$", "€")
# валюта: было, наличные, переводы, обмен, потрачено с командировочными, осталось со слов водителя
MONEY = {"₸": (15000, 150000, 80000, 60000, 318000, 0), "₽": (4200, 120000, 40000, -10000, 130950, 23250),
         "¥": (0, 2000, 0, 0, 650, 1300), "Br": (0, 300, 0, 0, 296, 4)}


def row(a, note, total=""):
    return f'<div class="l" style="align-items:center"><span>{a}<small>{note}</small></span><b>{total}</b></div>'


def field(name, value, gray=False):
    return f'<div class="in"><span class="g">{name}</span><b{" class=g" if gray else ""}>{value}</b></div>'


def chips(*items, on=""):
    return '<div class="chips">' + "".join(f'<span class="{"on" if x == on else ""}">{x}</span>' for x in items) + "</div>"


def seg(a, b):
    return f'<div class="seg"><span class="on">{a}</span><span>{b}</span></div>'


def title(text, note=""):
    return f'<div class="t">{text}<small>{note}</small></div>'


def bottom(text):
    return f'<div class="b" style="margin-top:auto">{text}</div>'


def trip():
    tool = lambda i, t: f'<div style="height:72px;font-size:13px;gap:5px;border-radius:14px">{ic(i, 22)}{t}</div>'
    home = (title("Мой рейс", "11-й день") + '<div class="two"><div class="in" style="margin:0"><span class="g">Страна</span><b>Россия ▾</b></div><div class="in" style="margin:0"><span class="g">Дата</span><b>сегодня ▾</b></div></div>'
            '<p style="font-weight:600;margin-top:16px">Новый расход</p><div style="display:flex;gap:8px"><div class="in" style="flex:1"><b style="font-size:24px">1 200</b></div>'
            '<div class="in" style="align-items:center"><b style="font-size:20px">₽ ▾</b></div></div>' + field("На что", "Связь") + chips("Стоянка", "Душ", "Платная дорога", "Связь", "Такси", "СВХ", on="Связь")
            + f'<div style="display:flex;gap:9px"><div class="b" style="flex:1">Записать</div><div class="b o" style="padding:13px 17px">{ic("camera")}</div></div>'
            '<div class="tiles" style="grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0 4px">' + tool("fuel", "Заправка") + tool("plus", "Перевод") + tool("arrow-left-right", "Обмен") + tool("mic", "Чат") + "</div>"
            + row("Платная дорога", "сегодня · Россия", "−2 850 ₽") + row("Пломба", "4 ноября · Китай, платил в тенге", "−45 000 ₸")
            + '<div class="b o" style="margin-top:auto">Завершил рейс</div>')
    fuel = (title("Заправка", "отмена") + '<p style="font-weight:600">Чем платил</p>' + seg("Деньгами", "Топливной картой") + '<p style="font-weight:600;margin-top:16px">Что заправил</p>' + seg("Тягач", "Реф")
            + '<div style="height:8px"></div>' + field("Литры", "320") + field("Сумма", "22 720") + chips(*ORDER, on="₽") + field("Город", "Казань") + field("Страна", "Россия ▾") + field("Дата", "сегодня")
            + f'<div class="in"><span class="g">Фото чека, по желанию</span>{ic("camera")}</div><p class="g" style="margin-top:14px;line-height:1.45">Для топливной карты сумма не нужна, только литры.</p>' + bottom("Записать"))
    me = lambda t: f'<div class="me">{t}</div>'
    it = lambda t: f'<div class="it">{t}</div>'
    talk = (title("Чат", "закрыть") + me("стоянка 300 и душ 200") + it("<b>Стоянка, 300 ₽</b><b>Душ, 200 ₽</b>Россия, сегодня. Записал") + me("4 ноября в Китае такси 20 юаней")
            + it("<b>Такси, 20 ¥</b>Китай, 4 ноября. Записал")
            + me("поменял 10 тысяч рублей на 60 тысяч тенге") + it("<b>Обмен 10 000 ₽ → 60 000 ₸</b>Записал") + me("400 литров по топливной")
            + it("<b>Топливная карта, 400 л</b>Тягач или реф?") + '<div class="chips" style="margin:0 0 10px"><span>Тягач</span><span>Реф</span></div>' + f'<div class="type"><div class="in">Напишите или скажите</div><div class="round">{ic("mic")}</div></div>')
    return screens(("1. Рейс: быстрая запись расхода", home), ("2. Заправка («Реф» – только если он есть)", fuel), ("3. Чат: текстом или голосом", talk))


def finish():
    swap = (title("Обмен валюты", "отмена") + '<p style="font-weight:600">Отдал</p><div class="in"><b style="font-size:24px">10 000</b></div>' + chips(*ORDER, on="₽")
            + '<p style="font-weight:600;margin-top:18px">Получил</p><div class="in"><b style="font-size:24px">60 000</b></div>' + chips(*ORDER, on="₸") + field("Дата", "сегодня") + bottom("Записать"))
    end = (title("Завершил рейс", "шаг 1 из 2") + field("Дата выезда", "2 ноября") + field("Дата приезда", "25 ноября") + field("Пробег, км", "491 830") + field("Топливо в баке, л", "220")
           + '<p style="font-weight:600;margin-top:18px">Рефрижератор</p>' + field("Моточасы", "3 385") + field("Топливо рефа, л", "60")
           + '<p style="font-weight:600;margin-top:18px">Дней в стране <span class="g">всего 24</span></p><div class="w" style="grid-template-columns:repeat(4,1fr);margin:8px 0 0"><div><small>Казахстан</small>8</div><div><small>Россия</small>11</div><div><small>Китай</small>2</div><div><small>Беларусь</small>3</div></div>'
             '<p class="g" style="margin-top:10px;line-height:1.45">Дни посчитаны по смене страны. Ошибка – нажмите и поправьте.</p>' + bottom("Дальше"))
    left = (title("Сколько денег осталось?", "шаг 2 из 2") + '<p class="g" style="line-height:1.45;margin-bottom:6px">Деньги рейса: наличные и на карте вместе. Ничего нет – напишите 0.</p>'
            + field("Тенге", "0 ₸") + field("Рубли", "23 250 ₽") + field("Юани", "1 300 ¥") + field("Бел. рубли", "4 Br") + '<p style="margin-top:16px;color:#1d4ed8;font-weight:600">Другая валюта</p>' + bottom("К отчёту"))
    return screens(("4. Обмен валюты", swap), ("5. Завершил рейс (реф – только если он есть)", end), ("6. Остаток денег", left))


def submit():
    clip = f'<div class="in" style="padding:15px 14px"><span><b>Отчётный лист</b><small class="g" style="display:block">записывали на бумаге – снимите обе стороны</small></span>{ic("camera")}</div>'
    check = (title("Отчёт за рейс", "2 – 25 ноября") + row("Расходы", "можно дописать сейчас", "18") + row("Заправки деньгами", "1 010 л", "5") + row("Топливная карта", "1 250 л", "3")
             + row("Переводы на карту", "80 000 ₸ и 40 000 ₽", "2") + row("Обмен валюты", "10 000 ₽ → 60 000 ₸", "1") + row("Осталось денег", "₽ ¥ Br", "✓") + row("Пробег, моточасы, дни", "заполнено", "✓")
             + f'<div class="b o" style="margin-top:14px;display:flex;gap:8px;justify-content:center">{ic("plus")}Добавить запись</div>' + clip + bottom("Сдать отчёт"))
    sent = (title("Отчёт за рейс", "2 – 25 ноября") + '<div class="wal" style="background:#e8effd"><div><small>Статус</small><b style="font-size:22px">На проверке</b></div></div>'
            '<p class="g" style="line-height:1.5;margin:6px 0 14px">Офис проверит отчёт. Если что-то нужно поправить, придёт уведомление с причиной.</p>'
            + row("Расходы", "", "18") + row("Заправки деньгами", "1 010 л", "5") + row("Топливная карта", "1 250 л", "3") + row("Документы", "лист и чеки", "9"))
    new = (title("Мой рейс", "1-й день") + '<div class="in" style="margin:0"><span class="g">Сейчас в стране</span><b>Казахстан ▾</b></div><p style="font-weight:600;margin-top:18px">Получено в рейс</p>'
           + row("С прошлого рейса", "29 ноября", "+20 000 ₽") + row("С прошлого рейса", "29 ноября", "+1 300 ¥") + row("С прошлого рейса", "29 ноября", "+4 Br") + row("Наличные", "29 ноября", "+150 000 ₸")
           + '<p style="font-weight:600;margin-top:20px">Перешло с прошлого рейса</p>' + field("Пробег, км", "491 830") + field("Моточасы рефа", "3 385") + '<div class="b o" style="margin-top:auto">Записать расход</div>')
    return screens(("7. Проверил и сдал", check), ("8. Сдано: водитель видит только статус", sent), ("9. Следующий рейс: остаток уже внутри", new))


def office():
    def money(n, c):
        return (("−" if n < 0 else "") + f"{num(abs(n)) or 0} {c}").replace(" ", "\u00a0")

    box = lambda t, w=104: f'<span class="ed" style="width:{w}px">{t}</span>'
    table, cards = [], []
    for c, (prev, cash, sent, swap, spent, fact) in MONEY.items():
        due = prev + cash + sent + swap - spent
        lack = max(due, 0) - fact
        if due < 0:
            state, act = f'<b class="blue">Долг водителю {money(-due, c)}</b>', '<span class="g">сам попадёт в зарплату</span>'
        else:
            keep = {"₽": 20000}.get(c, fact)
            state = f'<b class="red">Не хватает {money(lack, c)}</b>' if lack else '<b class="green">Сошлось</b>'
            act = f'<span class="pair"><i>На следующий рейс</i>{box(num(keep))}</span><span class="pair"><i>Сдал в кассу</i>{box(num(fact - keep) or 0)}</span>'
            if lack:
                act += f'<span class="pair"><i>Причина нехватки</i>{box("Расход без чека ▾", 160)}</span>'
        cells = "".join(f"<td>{money(x, c) if x else '–'}</td>" for x in (prev, cash, sent, swap))
        table.append(f"<tr>{cells}<td>{money(spent, c)}</td><td><b>{money(due, c)}</b></td><td><b>{money(fact, c)}</b></td></tr><tr class=a><td colspan=7><div>{state}<span class=acts>{act}</span></div></td></tr>")
        cards.append(f'<div class="card"><div class="h"><b>Осталось {money(fact, c)}</b>{state}</div><p class="g">Получил {money(prev + cash + sent + swap, c)} − потратил {money(spent, c)} = {money(due, c)}</p>{act}</div>')
    css = MORE + """
.desk{flex:1;background:#fff;border-radius:18px;padding:24px;box-shadow:0 2px 14px #0001}h1{font-size:21px}table{width:100%;border-collapse:collapse;margin-top:16px}
th{font-size:12.5px;color:#4b5563;font-weight:500;text-align:right;padding:8px 6px}td{text-align:right;padding:13px 6px 4px;white-space:nowrap;font-size:14px}.a td{padding:4px 6px 13px;border-bottom:1px solid #e5e7eb}
.a div{display:flex;justify-content:space-between;align-items:center;gap:10px;min-height:38px}.acts{display:flex;gap:14px;align-items:center}.pair{display:inline-flex;gap:7px;align-items:center}.pair i{font-style:normal;color:#4b5563;font-size:13px}
.ed{border:1px solid #cbd5e1;border-radius:9px;padding:8px 10px;text-align:right;display:inline-block;font-size:14px}.blue{color:#1d4ed8}.green{color:#166534}.pay{background:#f1f5f9;border-radius:14px;padding:14px 16px;margin-top:18px;display:flex;justify-content:space-between;align-items:center}
.end{display:flex;gap:10px;justify-content:flex-end;margin-top:18px}.end .b{padding:12px 22px;font-size:15px}.card{border:1px solid #e5e7eb;border-radius:14px;padding:11px 12px;margin-bottom:9px}.card .h{display:flex;justify-content:space-between;align-items:center;font-size:14px}.card .h>b:first-child{font-size:15.5px}.card p{margin:3px 0 0;line-height:1.35}.card>.g{display:block}
.card .pair{display:flex;justify-content:space-between;margin-top:6px}.card .ed{padding:6px 10px}.c.o{flex:none}"""
    head = "".join(f"<th>{t}</th>" for t in ("С прошлого рейса", "Наличные", "Переводы", "Обмен", "Потратил", "Должно остаться", "Осталось у водителя"))
    desk = (f'<div class="desk"><h1>Деньги рейса</h1><p class="g" style="margin-top:4px">Иванов И. И., 2 – 25 ноября. Командировочные по дням уже в «Потратил»</p><table><tr>{head}</tr>{"".join(table)}</table>'
            '<div class="pay"><span>Зарплата за рейс 250 000 ₸ + долг водителю 13 000 ₸<br><span class="g">водитель этого не видит</span></span><b style="font-size:19px">К выдаче 263 000 ₸</b></div>'
            '<div class="end"><div class="b o">Вернуть водителю</div><div class="b">Принять отчёт</div></div></div>')
    phone = '<div class="ph" style="height:auto;min-height:800px">' + title("Деньги рейса", "Иванов И. И.") + "".join(cards) + '<div class="pay" style="margin:0 0 12px;padding:11px 13px"><span class="g">Зарплата 250 000 ₸<br>+ долг 13 000 ₸</span><b>К выдаче 263 000 ₸</b></div><div class="two" style="margin-top:auto"><div class="b o">Вернуть</div><div class="b">Принять</div></div></div>'
    return (f'<!doctype html><html lang="ru"><meta charset="utf-8"><style>{css}</style><style>body{{width:1420px}}</style><div class="row"><div style="flex:1"><p style="font-weight:600;font-size:17px;margin-bottom:14px">10. Приёмка в офисе: компьютер</p>{desk}</div>'
            f'<div class="c o"><p>То же на телефоне</p>{phone}</div></div></html>')


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    for name, make in (("trip", trip), ("finish", finish), ("submit", submit), ("office", office)):
        folder.joinpath(f"z-{name}.html").write_text(make(), "utf-8")
