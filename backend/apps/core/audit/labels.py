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


# --- значения-идентификаторы словами (статус 1 -> 6 показываем как «Новый -> В работе») ---

HANDBOOK_KEYS = frozenset(
    {
        "status_id",
        "currency_id",
        "cargo_value_currency_id",
        "transport_condition_id",
        "payment_delay_condition_id",
        "packaging_id",
        "transport_type_id",
        "load_method_id",
        "unload_method_id",
        "vat_rate_id",
    }
)
USER_KEYS = frozenset({"manager_id", "forwarder_id"})
PARTY_KEYS = {"client_id": "Client", "carrier_id": "Carrier"}


def _ids(changes: dict, keys) -> set[int]:
    """Идентификаторы из значений changes для ключей keys (пара [было, стало] или одно значение)."""
    found: set[int] = set()
    for key, value in changes.items():
        if key not in keys:
            continue
        for item in value if isinstance(value, list) else [value]:
            if isinstance(item, int) and not isinstance(item, bool):
                found.add(item)
    return found


def _lookup(model, ids: set[int], name) -> dict[int, str]:
    if not ids:
        return {}
    manager = getattr(model, "all_objects", model.objects)
    return {obj.pk: name(obj) for obj in manager.filter(pk__in=ids)}


def changes_display(object_type: str, changes) -> dict:
    """Значения changes словами только для ключей-идентификаторов справочников, сотрудников и
    контрагентов: {ключ: [было, стало] | значение}. Нет названия (удалён) - остаётся числом.
    Сами changes в журнале не меняются."""
    if not isinstance(changes, dict) or not changes:
        return {}
    from apps.core.handbooks.models import HandbookValue
    from apps.core.models import User
    from apps.forwarding import models as fw

    names: dict[str, dict[int, str]] = {}
    names["handbook"] = _lookup(HandbookValue, _ids(changes, HANDBOOK_KEYS), lambda o: o.name)
    names["user"] = _lookup(User, _ids(changes, USER_KEYS), lambda o: o.full_name or str(o))
    for key, model_name in PARTY_KEYS.items():
        names[key] = _lookup(getattr(fw, model_name), _ids(changes, {key}), lambda o: o.name)

    def resolve(key: str, item):
        if not isinstance(item, int) or isinstance(item, bool):
            return item
        kind = "handbook" if key in HANDBOOK_KEYS else "user" if key in USER_KEYS else key
        return names.get(kind, {}).get(item, item)

    result = {}
    for key, value in changes.items():
        if key not in HANDBOOK_KEYS and key not in USER_KEYS and key not in PARTY_KEYS:
            continue
        result[key] = (
            [resolve(key, v) for v in value] if isinstance(value, list) else resolve(key, value)
        )
    return result
