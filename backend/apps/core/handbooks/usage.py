"""Где используются значения справочников: сколько записей ссылается на значение.

Один сервис для всех справочников: обход обратных связей HandbookValue (внешние ключи
других моделей, в том числе служебные таблицы M2M), поэтому новые поля с ссылкой на справочник
учитываются сами. Считаются записи, а не ссылки: если на значение ссылаются два поля одной записи
(валюта и базовая валюта счёта), запись считается один раз. Записи в корзине тоже считаются:
они блокируют удаление значения (PROTECT).
"""

from collections import defaultdict

from django.db.models import Count, Q

from .models import HandbookValue


def _reverse_fks():
    """Модель -> список имён полей-внешних ключей на HandbookValue."""
    by_model: dict[type, list[str]] = defaultdict(list)
    for rel in HandbookValue._meta.get_fields(include_hidden=True):
        if rel.auto_created and not rel.concrete and (rel.one_to_many or rel.one_to_one):
            by_model[rel.related_model].append(rel.field.name)
    return by_model


def usage_counts(value_ids) -> dict[int, int]:
    """{id значения: число записей, где оно стоит}; значения без использования не попадают в словарь."""
    ids = list(value_ids)
    totals: dict[int, int] = defaultdict(int)
    if not ids:
        return totals
    for model, fields in _reverse_fks().items():
        manager = model._base_manager  # включая записи в корзине
        if len(fields) == 1:
            field = fields[0]
            rows = manager.filter(**{f"{field}__in": ids}).values(field).annotate(n=Count("pk"))
            for row in rows:
                totals[row[field]] += row["n"]
            continue
        cond = Q()
        for field in fields:
            cond |= Q(**{f"{field}__in": ids})
        seen: dict[int, set] = defaultdict(set)
        for row in manager.filter(cond).values_list("pk", *fields):
            for value_id in row[1:]:
                if value_id in ids:
                    seen[value_id].add(row[0])
        for value_id, pks in seen.items():
            totals[value_id] += len(pks)
    return totals
