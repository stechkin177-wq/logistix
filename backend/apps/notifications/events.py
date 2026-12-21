"""Каталог событий уведомлений. Список событий фиксирован в коде; компания настраивает, какие из
них включены и по каким каналам идут (правила NotificationRule)."""

from dataclasses import dataclass

DRIVER = "driver"
OFFICE = "office"


@dataclass(frozen=True)
class Event:
    code: str
    name: str  # для настроек
    audience: str  # DRIVER - водитель рейса/документа, OFFICE - сотрудники с правом permission
    permission: str = ""  # для OFFICE: право, которое нужно получателю
    title: str = ""  # шаблоны на русском (Telegram и запасной текст); поля берутся из params
    body: str = ""
    default_app: bool = True
    default_telegram: bool = True


EVENTS: dict[str, Event] = {
    e.code: e
    for e in [
        Event(
            "trip.assigned", "Водителю назначен рейс", DRIVER,
            title="Вам назначен рейс {number}", body="{route}",
        ),
        Event(
            "trip.status_changed", "Статус рейса водителя изменён", DRIVER,
            title="Рейс {number}: {status}", body="{route}",
        ),
        Event(
            "report.uploaded", "Водитель отправил отчёт или документ", OFFICE, "ocr.update",
            title="{driver}: {doc_type}", body="{trip_line}",
        ),
        Event(
            "report.reminder", "Напоминание водителю: нет отчёта по завершённому рейсу", DRIVER,
            title="Отправьте отчёт по рейсу {number}",
            body="Сфотографируйте отчётный лист и чеки",
        ),
        Event(
            "report.reviewed", "Офис проверил документ водителя", DRIVER,
            title="Документ проверен: {doc_type}", body="{trip_line}",
        ),
        Event(
            "trip.arrived_zone", "GPS: машина рейса въехала в зону остановки (справочно)", OFFICE,
            "trips.update", title="Рейс {number}: машина в зоне «{zone}»",
            body="{plate} · {stop_line}. Статус рейса не менялся, отметьте прибытие сами",
        ),
        Event(
            "report.due_soon", "Напоминание водителю: завтра срок сдачи отчёта по рейсу", DRIVER,
            title="Завтра срок отчёта по рейсу {number}",
            body="Сфотографируйте отчётный лист в «Отчёте по рейсу»",
        ),
        Event(
            "trip_report.overdue", "Водитель не сдал отчёт по рейсу в срок", OFFICE, "ocr.update",
            title="Нет отчёта по рейсу {number}", body="{driver}: срок сдачи вышел",
        ),
        Event(
            "trip_report.submitted", "Водитель отправил отчёт по рейсу", OFFICE, "ocr.update",
            title="Отчёт по рейсу {number}", body="{driver}: отчёт ждёт проверки",
        ),
        Event(
            "trip_report.reviewed", "Офис проверил отчёт водителя по рейсу", DRIVER,
            title="Отчёт по рейсу {number}: {result}", body="{note}",
        ),
        Event(
            "fleet.tire", "Шине нужна замена (отметка в заметке)", OFFICE, "fleet.update",
            title="Шина {number} ({plate}): нужна замена",
            body="{note}",
        ),
        Event(
            "fleet.breakdown", "Водитель сообщил о поломке", OFFICE, "fleet.update",
            title="Поломка: {plate}", body="{driver}: {text}",
        ),
        Event(
            "fleet.defect", "Осмотр: водитель отметил неисправность", OFFICE, "fleet.update",
            title="Осмотр {plate}: {count} неисправн.", body="{driver}: {items}",
        ),
        Event(
            "fleet.low_stock", "Запчасть заканчивается на складе", OFFICE, "fleet.update",
            title="Мало на складе: {part}", body="Остаток {stock} {unit}, минимум {min_stock}",
        ),
        Event(
            "invoice.draft_ready", "Без меня: черновик счёта после рейса ждёт проверки", OFFICE,
            "finance.create", title="Черновик счёта по заказу {order}",
            body="{client} · {amount}. Проверьте и отправьте сами",
        ),
        Event(
            "deadline.soon", "Без меня: напоминание о сроке ТО, документа или страховки", OFFICE,
            "fleet.update", title="{subject}: {title}", body="{when}",
        ),
        Event(
            "deadline.driver_soon", "Без меня: напоминание о сроке документа водителя", OFFICE,
            "drivers.update", title="{subject}: {title}", body="{when}",
        ),
        Event(
            "board.still_free", "Доска: «Всё ещё свободен?» перед снятием публикации", DRIVER,
            title="Всё ещё свободны в {city}?",
            body="Публикация на доске скоро погаснет. Продлите её или снимите",
        ),
        Event(
            "board.contact_opened", "Доска: у вашей публикации открыли контакт", DRIVER,
            title="Ваш контакт на доске открыли", body="{company} · {city}",
        ),
    ]
}  # fmt: skip


def render(event: Event, params: dict) -> tuple[str, str]:
    """Заголовок и текст на русском; недостающие поля заменяются пустой строкой."""

    class Safe(dict):
        def __missing__(self, key):
            return ""

    return (
        event.title.format_map(Safe(params)).strip(),
        event.body.format_map(Safe(params)).strip(),
    )
