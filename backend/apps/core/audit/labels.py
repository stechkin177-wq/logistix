"""Подписи полей в журнале аудита для пользователя: object_type -> {ключ changes: подпись}.

Старые записи не переписываются: в них остаётся прежний ключ (price), новые пишут новый
(carrier_price); подпись у обоих одинаковая.
"""

FIELD_LABELS: dict[str, dict[str, str]] = {
    "core.companymodule": {
        "module_code": "Модуль",
        "enabled": "Включён",
        "reason": "Причина",
    },
    "forwarding.trip": {
        "price": "К оплате перевозчику",
        "carrier_price": "К оплате перевозчику",
        "completed_at": "Дата завершения",
        "status_id": "Статус",
        "reason": "Причина",
        "carrier_id": "Перевозчик",
        "contract_id": "Договор",
        "vehicle_id": "Транспорт",
        "trailer_id": "Прицеп",
        "driver_id": "Водитель",
        "vehicle_plate": "Номер ТС",
        "trailer_plate": "Номер прицепа",
        "driver_name": "Водитель",
        "driver_phone": "Телефон водителя",
        "own_transport": "Свой транспорт",
        "carrier_contact_id": "Контактное лицо перевозчика",
        "transport_type_id": "Тип транспорта",
        "load_method_id": "Способ погрузки",
        "unload_method_id": "Способ выгрузки",
        "vat_rate_id": "Тариф НДС",
        "note": "Примечание",
        "forwarder_id": "Экспедитор",
        "currency_id": "Валюта",
        "is_consolidated": "Сборный рейс",
        "consignments": "Грузы",
        "legs": "Плечи маршрута",
    },
    "forwarding.order": {
        "client_id": "Клиент",
        "client_ref": "Номер заказа у клиента",
        "order_date": "Дата заказа",
        "contract_number": "Номер договора",
        "contract_id": "Договор",
        "contact_id": "Контактное лицо",
        "manager_id": "Менеджер",
        "forwarder_id": "Экспедитор",
        "extra_managers": "Дополнительные менеджеры",
        "legal_entity_id": "Наше юрлицо",
        "client_rate": "Ставка клиента",
        "currency_id": "Валюта",
        "transport_condition_id": "Условие перевозки",
        "delivery_days": "Срок доставки, дней",
        "payment_delay_days": "Отсрочка платежа, дней",
        "payment_delay_condition_id": "Условие отсрочки",
        "comment": "Комментарий",
        "status_id": "Статус",
        "completed_at": "Дата завершения",
    },
    "forwarding.consignment": {
        "name": "Наименование",
        "weight_kg": "Вес, кг",
        "volume_m3": "Объём, м³",
        "pallets": "Паллет",
        "packaging_id": "Упаковка",
        "container_number": "Номер контейнера",
        "waybill": "Накладная",
        "temperature": "Температурный режим",
        "insurance": "Страховка",
        "cargo_value": "Стоимость груза",
        "cargo_value_currency_id": "Валюта стоимости",
        "status_id": "Статус груза",
        "location_status": "Положение груза",
    },
}


def changes_labels(object_type: str, changes) -> dict[str, str]:
    """Подписи только для ключей changes, которые есть в справочнике подписей."""
    labels = FIELD_LABELS.get(object_type, {})
    if not isinstance(changes, dict):
        return {}
    return {key: labels[key] for key in changes if key in labels}
