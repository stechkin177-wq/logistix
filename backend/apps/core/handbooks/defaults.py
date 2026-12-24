"""Справочники по умолчанию: код -> {name, group, values}. Порядок значений = order с 1."""


def _names(*names):
    return [{"name": n} for n in names]


def _coded(*pairs):
    return [{"name": n, "code": c} for n, c in pairs]


_PERSON_TYPES = _names("Юридическое лицо", "ИП", "Физическое лицо")

DEFAULTS: dict[str, dict] = {
    "order_status": {
        "name": "Статусы заказов",
        "group": "Статусы",
        "values": [
            {"name": "Новый", "is_initial": True, "bg_color": "#e0e7ff"},
            # коды in_progress / in_transit читает автосмена статуса заказа от рейсов
            {"name": "В работе", "code": "in_progress", "bg_color": "#dbeafe"},
            {"name": "На погрузке", "bg_color": "#fef3c7"},
            {"name": "В пути", "code": "in_transit", "bg_color": "#cffafe"},
            {"name": "На выгрузке", "bg_color": "#ede9fe"},
            # code нужен бизнес-логике заказов: completed_at ставится по коду, не по названию
            {"name": "Завершён", "code": "completed", "is_final": True, "bg_color": "#dcfce7"},
            {"name": "Отменён", "code": "cancelled", "is_final": True, "bg_color": "#fee2e2"},
        ],
    },
    "consignment_status": {
        "name": "Статусы грузов",
        "group": "Статусы",
        "values": [
            {"name": "Принят", "is_initial": True, "bg_color": "#e0e7ff"},
            {"name": "На складе", "bg_color": "#fef3c7"},
            {"name": "В пути", "bg_color": "#cffafe"},
            {"name": "Доставлен", "bg_color": "#dcfce7"},
            {"name": "Выдан", "is_final": True, "bg_color": "#d1fae5"},
        ],
    },
    "trip_status": {
        "name": "Статусы рейсов",
        "group": "Статусы",
        "values": [
            # системные коды (system_codes.SYSTEM_CODES): их читает бизнес-логика рейсов
            {"name": "Планируется", "code": "PLANNED", "is_initial": True, "bg_color": "#f3f4f6"},
            {"name": "Ожидает выезда", "code": "ASSIGNED", "bg_color": "#e0e7ff"},
            {"name": "В пути", "code": "IN_PROGRESS", "bg_color": "#cffafe"},
            {"name": "Выгрузка", "code": "UNLOADING", "bg_color": "#ede9fe"},
            {"name": "Завершён", "code": "COMPLETED", "is_final": True, "bg_color": "#dcfce7"},
            {"name": "Отменён", "code": "CANCELLED", "is_final": True, "bg_color": "#fee2e2"},
        ],
    },
    "vat_rate": {
        "name": "Ставки НДС",
        "group": "Финансы",
        # code - процент ставки (строка) либо none для «Без НДС»; читает finance.money.vat_percent
        "values": _coded(
            ("Без НДС", "none"),
            ("НДС 0%", "0"),
            ("НДС 12%", "12"),
            ("НДС 16%", "16"),
        ),
    },
    "currency": {
        "name": "Валюты",
        "group": "Финансы",
        "values": _coded(
            ("Тенге", "KZT"),
            ("Российский рубль", "RUB"),
            ("Доллар США", "USD"),
            ("Евро", "EUR"),
            ("Китайский юань", "CNY"),
            ("Белорусский рубль", "BYN"),
        ),
    },
    "expense_category": {
        "name": "Категории расходов",
        "group": "Финансы",
        # все коды системные (system_codes.SYSTEM_CODES): их читает учёт расходов
        "values": _coded(
            ("Топливо", "FUEL"),
            ("Техобслуживание", "MAINTENANCE"),
            ("Ремонт", "REPAIR"),
            ("Шины", "TIRES"),
            ("Дороги и сборы", "ROAD"),
            ("Водитель", "DRIVER"),
            ("Страхование", "INSURANCE"),
            ("Налоги", "TAX"),
            ("Амортизация", "DEPRECIATION"),
            ("Административные", "ADMINISTRATION"),
            ("Прочее", "OTHER"),
        ),
    },
    "repair_category": {
        "name": "Категории ремонта",
        "group": "Автопарк",
        "values": _names(
            "Ходовая часть",
            "Двигатель",
            "Трансмиссия",
            "Тормоза",
            "Электрика",
            "Кузов и рама",
            "Шины",
            "Расходные материалы",
            "Прочее",
        ),
    },
    "payment_delay_condition": {
        "name": "Условия отсрочки платежа",
        "group": "Финансы",
        "values": _names(
            "По факту выгрузки", "По получении оригиналов", "С даты счёта", "С даты отгрузки"
        ),
    },
    "client_type": {"name": "Типы клиентов", "group": "Контрагенты", "values": _PERSON_TYPES},
    "carrier_type": {"name": "Типы перевозчиков", "group": "Контрагенты", "values": _PERSON_TYPES},
    "packaging": {
        "name": "Виды упаковки",
        "group": "Грузы и маршруты",
        "values": _names("Паллета", "Коробка", "Мешок", "Бочка", "Навалом"),
    },
    "loading_method": {
        "name": "Способы погрузки",
        "group": "Грузы и маршруты",
        "values": _names("Боковая", "Задняя", "Верхняя", "Гидроборт"),
    },
    "country": {
        "name": "Страны",
        "group": "Грузы и маршруты",
        "values": _coded(
            ("Казахстан", "KZ"),
            ("Россия", "RU"),
            ("Китай", "CN"),
            ("Узбекистан", "UZ"),
            ("Киргизия", "KG"),
            ("Беларусь", "BY"),
            ("Туркменистан", "TM"),
            ("Таджикистан", "TJ"),
            ("Азербайджан", "AZ"),
            ("Грузия", "GE"),
            ("Турция", "TR"),
            ("Иран", "IR"),
            ("Монголия", "MN"),
            ("Германия", "DE"),
            ("Польша", "PL"),
            ("Литва", "LT"),
            ("Латвия", "LV"),
            ("Эстония", "EE"),
            ("Армения", "AM"),
            ("Украина", "UA"),
        ),
    },
    "cargo_attribute": {
        "name": "Атрибуты грузов",
        "group": "Грузы и маршруты",
        "values": _names(
            "Опасный груз (ADR)",
            "Скоропортящийся",
            "Хрупкий",
            "Негабарит",
            "Тяжеловес",
            "Ценный груз",
        ),
    },
    "transport_type": {
        "name": "Типы транспорта",
        "group": "Грузы и маршруты",
        "values": _names(
            "Тент",
            "Рефрижератор",
            "Изотерм",
            "Контейнеровоз",
            "Бортовой",
            "Цистерна",
            "Самосвал",
            "Автовоз",
        ),
    },
    "service_category": {
        "name": "Категории услуг заказа",
        "group": "Финансы",
        "values": _names(
            "Перевозка",
            "Погрузка и разгрузка",
            "Простой",
            "Таможенное оформление",
            "Платная дорога",
            "Страхование груза",
            "Прочее",
        ),
    },
    "service_subcategory": {
        "name": "Подкатегории услуг заказа",
        "group": "Финансы",
        "values": [],
    },
    "service_unit": {
        "name": "Единицы измерения услуг",
        "group": "Финансы",
        "values": _names("усл.", "рейс", "тонна", "км", "час"),
    },
    "transport_condition": {
        "name": "Условия перевозки",
        "group": "Грузы и маршруты",
        "values": _names("FCA", "DAP", "CPT"),
    },
}

DEFAULTS["activity_kind"] = {
    "name": "Виды деятельности",
    "group": "Контрагенты",
    "values": _names(
        "Производство",
        "Торговля",
        "Сельское хозяйство",
        "Транспорт и логистика",
        "Строительство",
        "Добыча и переработка",
        "Услуги",
    ),
}
DEFAULTS["work_region"] = {
    "name": "Регионы работы перевозчиков",
    "group": "Контрагенты",
    "values": _names(
        "Казахстан",
        "Россия",
        "Центральная Азия",
        "Китай",
        "Европа",
        "Турция и Закавказье",
    ),
}
DEFAULTS["carrier_permit"] = {
    "name": "Допуски перевозчиков",
    "group": "Контрагенты",
    "values": _names(
        "ADR (опасные грузы)", "TIR", "ЕКМТ", "Рефрижераторные перевозки", "Негабарит"
    ),
}
DEFAULTS["bank"] = {
    "name": "Банки",
    "group": "Контрагенты",
    "values": _names(
        "Halyk Bank",
        "Kaspi Bank",
        "ForteBank",
        "Bereke Bank",
        "Jusan Bank",
        "Eurasian Bank",
        "Bank CenterCredit",
    ),
}
DEFAULTS["party_document_kind"] = {
    "name": "Виды документов контрагента",
    "group": "Контрагенты",
    # коды читает логика документов: договор -> основной, доп. соглашение -> дополнительное
    "values": [
        {"name": "Договор", "code": "contract"},
        {"name": "Дополнительное соглашение", "code": "supplement"},
        {"name": "Приложение / спецификация"},
        {"name": "Акт сверки"},
        {"name": "Счёт"},
        {"name": "Акт выполненных работ"},
        {"name": "Договор-заявка"},
        {"name": "Заявка заказчика"},
        {"name": "CMR"},
        {"name": "Письмо на бланке"},
        {"name": "Скан / прочее"},
    ],
}
DEFAULTS["document_status"] = {
    "name": "Статусы документов контрагента",
    "group": "Контрагенты",
    "values": [
        {"name": "Черновик", "code": "draft", "is_initial": True},
        {"name": "На подписании"},
        {"name": "Подписан"},
        {"name": "Отправлен"},
        {"name": "Расторгнут", "is_final": True},
    ],
}
DEFAULTS["transport_group"] = {
    "name": "Транспортные группы",
    "group": "Грузы и маршруты",
    "values": _names("Тягач", "Полуприцеп", "Грузовик", "Прицеп", "Фургон"),
}


# --- блок D паритета: справочники настроек и карточки сотрудника -------------------------------
# группы как в TransPRO: Статусы, Финансы, Грузы и маршруты, Контрагенты, Транспорт (+ Автопарк)
DEFAULTS["work_region"].update({"name": "Регионы", "group": "Грузы и маршруты"})
DEFAULTS["carrier_permit"].update({"name": "Разрешения", "group": "Транспорт"})
DEFAULTS["transport_type"]["group"] = "Транспорт"
DEFAULTS["transport_group"]["group"] = "Транспорт"
DEFAULTS["document_status"]["name"] = "Статусы документов"
DEFAULTS["service_subcategory"]["name"] = "Подкатегории расходов"
DEFAULTS["service_unit"]["name"] = "Единицы услуг заказа"
DEFAULTS["invoice_unit"] = {
    "name": "Единицы в строке счёта",
    "group": "Финансы",
    "values": _names("усл.", "рейс", "тонна", "час"),
}
DEFAULTS["invoice_split_rule"] = {
    "name": "Правила разбивки счёта",
    "group": "Финансы",
    # код - доли двух счетов в процентах («30_70»), сумма долей 100: его читает форма счёта
    "values": _coded(("30% / 70%", "30_70"), ("50% / 50%", "50_50"), ("70% / 30%", "70_30")),
}
DEFAULTS["invoice_default_line"] = {
    "name": "Строки счёта по умолчанию",
    "group": "Финансы",
    "values": _names("Транспортно-экспедиционные услуги"),
}
DEFAULTS["payment_type"] = {
    "name": "Типы оплаты",
    "group": "Финансы",
    "values": _names("Банковский перевод", "Наличные", "Взаимозачёт"),
}
DEFAULTS["unloading_method"] = {
    "name": "Способы выгрузки",
    "group": "Грузы и маршруты",
    "values": _names("Боковая", "Задняя", "Верхняя"),
}
DEFAULTS["contact_position"] = {
    "name": "Должности контактных лиц",
    "group": "Контрагенты",
    "values": _names("Директор", "Главный бухгалтер", "Менеджер по закупкам", "Логист"),
}
DEFAULTS["employee_position"] = {
    "name": "Должности сотрудников",
    "group": "Контрагенты",
    "values": [],
}


# типы кузова: выпадающий список в карточке ТС и на бирже свободного транспорта
DEFAULTS["body_type"] = {
    "name": "Типы кузова",
    "group": "Транспорт",
    # код refrigerator читает автопарк: по такой технике водитель вводит моточасы установки
    "values": [
        {"name": "Крытая"},
        {"name": "Тент"},
        {"name": "Рефрижератор", "code": "refrigerator"},
        {"name": "Изотерм"},
        {"name": "Открытая"},
        {"name": "Любая"},
    ],
}
