"""Каталог прав: коды вида "<раздел>.<действие>" и системные роли."""

SECTIONS = [
    "clients",
    "carriers",
    "orders",
    "consignments",
    "trips",
    "finance",
    "trash",
    "users",
    "roles",
    "company",
    "handbooks",
    "numbering",
    "documents",
    "drivers",
    "fleet",
    "ocr",
    "knowledge",
]
ACTIONS = ["view", "create", "update", "delete"]

# Особые права сверх сетки «раздел + действие»: обход лимита кредита, отмена счёта, выход
# рейса из статуса «Завершён» (только Администратору) и права финансовой архитектуры.
FINANCE_EXTRA_PERMISSIONS = ["finance.override_limit", "finance.cancel_invoice"]
# Права финансовой архитектуры (периоды, обратное датирование, настройки). Отдельный список, а не
# FINANCE_EXTRA_PERMISSIONS: Бухгалтер получает только часть (ACCOUNTANT_FINANCE_PERMISSIONS).
FINANCE_ARCHITECTURE_PERMISSIONS = [
    "finance.close_period",
    "finance.reopen_period",
    "finance.adjust_closed",
    "finance.backdate",
    "finance.manage_settings",
]
ACCOUNTANT_FINANCE_PERMISSIONS = [
    "finance.close_period",
    "finance.adjust_closed",
    "finance.backdate",
]
EXTRA_PERMISSIONS = [
    *FINANCE_EXTRA_PERMISSIONS,
    "trips.revert_completed",
    *FINANCE_ARCHITECTURE_PERMISSIONS,
]
# Права модульной архитектуры (этап 1.5-A): отдельный список, не входит в общие extra-списки.
# company.manage_modules - включение и отключение модулей компании (по умолчанию только
# Администратор; другим ролям назначается штатно, как trips.revert_completed).
MODULE_MANAGEMENT_PERMISSIONS = ["company.manage_modules"]
# Право передач груза (этап 1.5-D): подтверждение передачи/сторно. Отдельный список, не входит в
# общие extra-списки; по умолчанию Администратор, Менеджер, Диспетчер. Инициировать передачу можно
# с consignments.transfer или consignments.update.
TRANSFER_PERMISSIONS = ["consignments.transfer"]

# Право на журнал аудита и входов (раньше чтение журнала требовало company.view). Отдельный код,
# чтобы менеджеру можно было открыть историю своих записей, не давая доступ к настройкам.
# Не входит в «Наблюдатель» (там все *.view): аудит - не для наблюдателя по умолчанию.
AUDIT_PERMISSIONS = ["audit.view"]

# Метки: создание, правка и удаление меток компании. Назначать метки может тот, кто правит объект
# (раздел.update); видеть - тот, кто видит объект.
LABEL_PERMISSIONS = ["labels.manage"]

# Исходящая почта (apps.mail): просмотр писем, отправка, настройка ящика компании. Наблюдателю по
# умолчанию не выдаётся (переписка - персональные данные).
MAIL_PERMISSIONS = ["mail.view", "mail.send", "mail.manage_account"]
# Ограничение, а не расширение: роль с «mail.own_only» видит в почте только письма, которые написала
# сама. Никому не выдаётся по умолчанию (в том числе Администратору); включается в роли вручную.
MAIL_RESTRICTION_PERMISSIONS = ["mail.own_only"]

# GPS-мониторинг (apps.gps): просмотр позиций, юнитов, геозон и событий; настройка аккаунта Wialon,
# привязки юнитов и геозон. Наблюдателю по умолчанию достаётся только просмотр (все *.view).
GPS_PERMISSIONS = ["gps.view", "gps.manage"]

# Распознавание документов (apps.ocr): просмотр, загрузка и правка идут по сетке раздела «ocr»;
# отдельное право - настройка движков и ключей компании.
OCR_PERMISSIONS = ["ocr.manage"]

# Уведомления (apps.notifications): правила компании по событиям. Свои уведомления и личные
# настройки видит каждый пользователь без отдельного права.
NOTIFICATION_PERMISSIONS = ["notifications.manage"]

# Мобильная версия водителя (модуль driver_app): одно право - вход в интерфейс водителя; рейсы
# водитель видит только свои (проверка по привязке Driver.user), офисные разделы ему не даются.
DRIVER_APP_PERMISSIONS = ["driver.use"]

# Доска свободного транспорта (apps.board): просмотр объявлений и контактов (экспедитор) и
# публикация своего свободного транспорта (перевозчик). Наблюдателю не выдаётся.
BOARD_PERMISSIONS = ["board.view", "board.publish"]

# Внутренний мессенджер (apps.messenger): личные и групповые разговоры сотрудников компании.
# Одно право - пользоваться мессенджером; доступны только свои разговоры. Наблюдателю по
# умолчанию не выдаётся (переписка - персональные данные).
MESSENGER_PERMISSIONS = ["messenger.use"]

ALL_PERMISSIONS: list[str] = (
    [f"{s}.{a}" for s in SECTIONS for a in ACTIONS]
    + EXTRA_PERMISSIONS
    + MODULE_MANAGEMENT_PERMISSIONS
    + TRANSFER_PERMISSIONS
    + AUDIT_PERMISSIONS
    + LABEL_PERMISSIONS
    + MAIL_PERMISSIONS
    + MAIL_RESTRICTION_PERMISSIONS
    + GPS_PERMISSIONS
    + OCR_PERMISSIONS
    + NOTIFICATION_PERMISSIONS
    + DRIVER_APP_PERMISSIONS
    + BOARD_PERMISSIONS
    + MESSENGER_PERMISSIONS
)


def _codes(sections, actions):
    return [f"{s}.{a}" for s in sections for a in actions]


_OPERATIONS = ["clients", "carriers", "orders", "consignments", "trips"]
_VCU = ["view", "create", "update"]

SYSTEM_ROLES: dict[str, list[str]] = {
    "Администратор": [p for p in ALL_PERMISSIONS if p not in MAIL_RESTRICTION_PERMISSIONS],
    "Менеджер": _codes(_OPERATIONS, _VCU)
    + BOARD_PERMISSIONS[:1]
    + LABEL_PERMISSIONS
    + MAIL_PERMISSIONS[:2]
    + TRANSFER_PERMISSIONS
    + _codes(["finance", "trash", "handbooks", "drivers", "fleet"], ["view"])
    + GPS_PERMISSIONS[:1]
    + _codes(["ocr"], _VCU)
    + _codes(["documents"], ["view", "create"])
    + _codes(["knowledge"], ["view"])
    + MESSENGER_PERMISSIONS,
    "Бухгалтер": _codes(["finance"], ACTIONS)
    + FINANCE_EXTRA_PERMISSIONS
    + ACCOUNTANT_FINANCE_PERMISSIONS
    + _codes([*_OPERATIONS, "handbooks"], ["view"])
    + _codes(["ocr"], _VCU)
    + _codes(["documents"], ["view", "create"])
    + _codes(["knowledge"], ["view"])
    + MESSENGER_PERMISSIONS,
    "Диспетчер": _codes(["orders", "consignments", "trips"], _VCU)
    + BOARD_PERMISSIONS[:1]
    + LABEL_PERMISSIONS
    + MAIL_PERMISSIONS[:2]
    + TRANSFER_PERMISSIONS
    + _codes(["clients", "carriers", "handbooks", "drivers", "fleet"], ["view"])
    + GPS_PERMISSIONS[:1]
    + _codes(["ocr"], _VCU)
    + _codes(["documents"], ["view", "create"])
    + _codes(["knowledge"], ["view"])
    + MESSENGER_PERMISSIONS,
    "Механик": [
        "trips.view",
        *_codes(["fleet"], _VCU),
        *GPS_PERMISSIONS[:1],
        *_codes(["ocr"], ["view", "create"]),
        *_codes(["knowledge"], ["view"]),
        *MESSENGER_PERMISSIONS,
    ],
    "Наблюдатель": [
        p
        for p in ALL_PERMISSIONS
        if p.endswith(".view")
        and p not in AUDIT_PERMISSIONS
        and p not in BOARD_PERMISSIONS
        and p != "mail.view"
    ],
    "Водитель": list(DRIVER_APP_PERMISSIONS),
}

ADMIN_ROLE_NAME = "Администратор"


# Одиночка (владелец-водитель): роль создаётся при самостоятельной регистрации и не входит
# в SYSTEM_ROLES (обычные компании её не получают). Права: приложение водителя, рейсы,
# финансы кармана, парк, распознавание.
SOLO_ROLE_NAME = "Владелец-водитель"
SOLO_PERMISSIONS = [
    "driver.use", "orders.view", "orders.create", "trips.view", "trips.create", "trips.update",
    "finance.view", "finance.create", "finance.update", "fleet.view", "fleet.create", "ocr.view",
    "ocr.create", "board.publish",
]  # fmt: skip
