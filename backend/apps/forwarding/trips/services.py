"""Сервисы рейсов.

Порядок блокировок строк (select_for_update) единый для всех сервисов, иначе параллельные
вызовы с пересекающимися грузами могут взаимно заблокироваться (deadlock):
1) строка рейса (reassign, change_trip_status);
2) строка заказа (только путь «грузы одного заказа» в create_trip - под ней считается n);
3) строки грузов по возрастанию pk.
Сборный путь заказы не блокирует (счётчик сборных рейсов даёт уникальность).
"""

from datetime import date, datetime, time
from decimal import Decimal

from django.db import IntegrityError, OperationalError, transaction
from django.db.models import Exists, OuterRef, Q, Subquery
from django.utils import timezone
from rest_framework import status as http_status
from rest_framework.exceptions import (
    APIException,
    ErrorDetail,
    NotFound,
    PermissionDenied,
    ValidationError,
)

from apps.core.audit import services as audit
from apps.core.handbooks.models import HandbookValue
from apps.core.numbering.services import next_number, peek_number

from ..consignments.models import Consignment, ConsignmentPoint
from ..consignments.services import initial_status
from ..finance_lines.models import company_zone
from ..models import Carrier, Order
from ..orders.services import (
    IN_PROGRESS_CODE,
    IN_TRANSIT_CODE,
    _default_currency,
    advance_order_status,
)
from . import legs as leg_rules
from . import resources
from .models import Trip, TripConsignment

# поля рейса, принимаемые при создании (остальное - номер, статус, цена - обрабатывается отдельно)
TRIP_FIELDS = (
    "vehicle_plate",
    "driver_name",
    "driver_phone",
    "trailer_plate",
    "currency",
    "vehicle",
    "trailer",
    "driver",
    "own_transport",
    "carrier_contact",
    "transport_type",
    "load_method",
    "unload_method",
    "vat_rate",
    "note",
    "forwarder",
)
NUMBER_CONSTRAINT = "trip_company_number_uniq"
COMPLETED_CODE = "COMPLETED"  # системный код статуса рейса «Завершён»
COMPLETED_ORDER_CODE = "completed"  # системный код статуса заказа «Завершён»
REVERT_PERMISSION = "trips.revert_completed"


class TripNumberConflict(APIException):
    status_code = http_status.HTTP_409_CONFLICT
    default_detail = (
        "Номер рейса уже занят: проверьте счётчик нумерации сборных рейсов в настройках компании"
    )
    default_code = "number_conflict"


def _unique(ids) -> list[int]:
    """Без повторов, в порядке запроса."""
    return list(dict.fromkeys(ids))


DEADLOCK_PGCODES = ("40P01", "40001")  # deadlock_detected, serialization_failure


class ConcurrentChange(APIException):
    status_code = http_status.HTTP_409_CONFLICT
    default_detail = "Конфликт одновременных изменений, повторите запрос"
    default_code = "concurrent_change"


def is_concurrency_failure(exc: BaseException) -> bool:
    """Только deadlock и сбой сериализации PostgreSQL (по pgcode), не прочие ошибки БД."""
    if not isinstance(exc, OperationalError):
        return False
    code = getattr(exc.__cause__, "sqlstate", None) or getattr(exc.__cause__, "pgcode", None)
    return code in DEADLOCK_PGCODES


def locked_consignments_qs(ids):
    """Запрос блокировки грузов: всегда по возрастанию pk (единый порядок блокировок)."""
    return (
        Consignment.objects.select_for_update(of=("self",))
        .select_related("order")
        .filter(pk__in=ids, order__deleted_at__isnull=True)
        .order_by("pk")
    )


def _load_consignments(consignment_ids, *, lock_single_order=False) -> list[Consignment]:
    """Грузы текущей компании (не удалённые, заказ не удалён), заблокированные до конца
    транзакции, чтобы их нельзя было удалить параллельно. Иначе 400 с перечнем id."""
    ids = _unique(consignment_ids)
    if not ids:
        raise ValidationError({"consignments": "В рейсе должен быть хотя бы один груз"})
    if lock_single_order:  # шаг 2 порядка блокировок: заказ раньше грузов
        order_ids = set(
            Consignment.objects.filter(pk__in=ids, order__deleted_at__isnull=True).values_list(
                "order_id", flat=True
            )
        )
        if len(order_ids) == 1:
            Order.objects.select_for_update().filter(pk=next(iter(order_ids))).first()
    found = {c.pk: c for c in locked_consignments_qs(ids)}
    missing = [pk for pk in ids if pk not in found]
    if missing:
        raise ValidationError(
            {"consignments": f"Грузы не найдены или удалены: {', '.join(map(str, missing))}"}
        )
    return [found[pk] for pk in ids]


CARRIER_WORK_FORBIDDEN = (
    "Перевозчик не прошёл проверку: в его карточке снят признак «Работа разрешена», "
    "ставить его в рейсы нельзя. Включите признак или выберите другого перевозчика."
)


def ensure_carrier_allowed(carrier) -> None:
    """Перевозчика, не прошедшего проверку, нельзя ставить в рейс (уже созданные рейсы работают)."""
    if carrier is not None and not carrier.work_allowed:
        raise ValidationError({"carrier": [CARRIER_WORK_FORBIDDEN]}, code="party_work_forbidden")


def _carrier(carrier_id) -> Carrier | None:
    if carrier_id is None:
        return None
    carrier = Carrier.objects.filter(pk=carrier_id, status=Carrier.ACTIVE).first()
    if carrier is None:
        raise ValidationError({"carrier": "Нужен активный перевозчик этой компании"})
    ensure_carrier_allowed(carrier)
    return carrier


def _check_price(price) -> None:
    if price is not None and price < 0:
        raise ValidationError({"carrier_price": "Цена не может быть отрицательной"})


def _carrier_price(data: dict):
    """Стоимость перевозчика из data: ключи carrier_price и price (устаревший алиас).

    Оба ключа допустимы; если заданы оба и значения различаются (Decimal) - ValidationError
    на поле price. None, если ни одного нет.
    """
    has_main, has_alias = "carrier_price" in data, "price" in data
    if (
        has_main
        and has_alias
        and Decimal(str(data["carrier_price"])) != Decimal(str(data["price"]))
    ):
        raise ValidationError({"price": "Поля price и carrier_price различаются"})
    if has_main:
        return data["carrier_price"]
    return data["price"] if has_alias else None


def _single_order_number(order: Order) -> str:
    """Номер {order}-{n}: n = 1 + число рейсов (в т.ч. мягко удалённых), везивших груз заказа.

    Строка заказа заблокирована вызывающим (_load_consignments), поэтому параллельные рейсы
    заказа получают разные n. Если груз рейса переназначили в другой заказ, счёт уменьшился,
    а номер остался занятым: n увеличивается, пока номер не окажется свободным.
    """
    n = (
        TripConsignment.all_objects.filter(
            company_id=order.company_id, consignment__order_id=order.pk
        )
        .values("trip_id")
        .distinct()
        .count()
        + 1
    )
    while True:
        # проба без расхода счётчика ({index} в шаблоне); номер выдаём, когда он свободен
        probe = peek_number("trip", order=order.number, n=n)
        if not Trip.all_objects.filter(company_id=order.company_id, number=probe).exists():
            return next_number("trip", order=order.number, n=n)
        n += 1


def _specs_from_input(legs: list[dict], consignments: dict[int, Consignment]) -> dict:
    """Явные участки из запроса -> {id груза: [LegSpec]}. Остановки ищутся среди остановок
    компании (чужие/несуществующие id - ValidationError). Участок без остановок - весь маршрут."""
    stop_ids = {sid for item in legs for sid in (item.get("from_stop"), item.get("to_stop")) if sid}
    stops = {p.pk: p for p in ConsignmentPoint.objects.filter(pk__in=stop_ids)}
    result: dict[int, list] = {}
    for item in legs:
        consignment = consignments[item["consignment"]]
        from_id, to_id = item.get("from_stop"), item.get("to_stop")
        if (from_id is None) != (to_id is None):
            raise ValidationError({"legs": "Укажите обе остановки участка или ни одной"})
        if from_id is None:
            whole = leg_rules.whole_spec(consignment)
            first, last = whole.from_stop, whole.to_stop
        else:
            first, last = stops.get(from_id), stops.get(to_id)
            if first is None or last is None:
                raise ValidationError({"legs": "Остановка участка не найдена"})
        shares = item.get("shares") or {}
        result.setdefault(consignment.pk, []).append(
            leg_rules.LegSpec(
                consignment,
                first,
                last,
                shares.get("weight_kg"),
                shares.get("volume_m3"),
                shares.get("pallets"),
            )
        )
    return result


def _leg_ordinals(specs: list) -> list:
    """Участки груза в рейсе по порядку маршрута (для leg_seq)."""
    return sorted(
        specs,
        key=lambda s: (s.from_stop.seq if s.from_stop else 0, s.to_stop.seq if s.to_stop else 0),
    )


def _new_links(trip: Trip, specs: list, status: str) -> list[TripConsignment]:
    return [
        TripConsignment(
            company_id=trip.company_id,
            trip=trip,
            consignment=spec.consignment,
            from_stop=spec.from_stop,
            to_stop=spec.to_stop,
            leg_seq=n,
            status=status,
            weight_kg=spec.weight_kg,
            volume_m3=spec.volume_m3,
            pallets=spec.pallets,
        )
        for n, spec in enumerate(_leg_ordinals(specs), start=1)
    ]


def _repr(value):
    return None if value is None else str(value)


def _leg_repr(consignment_id, from_id, to_id, weight, volume, pallets) -> list:
    """Участок в аудите: [груз, от остановки, до остановки, вес, объём, паллеты]."""
    return [consignment_id, from_id, to_id, _repr(weight), _repr(volume), pallets]


def _spec_repr(spec) -> list:
    return _leg_repr(
        spec.consignment.pk,
        spec.from_stop.pk if spec.from_stop else None,
        spec.to_stop.pk if spec.to_stop else None,
        spec.weight_kg,
        spec.volume_m3,
        spec.pallets,
    )


def _link_repr(link: TripConsignment) -> list:
    return _leg_repr(
        link.consignment_id,
        link.from_stop_id,
        link.to_stop_id,
        link.weight_kg,
        link.volume_m3,
        link.pallets,
    )


def _plan_specs(
    consignments: list[Consignment], consignment_ids, legs: list[dict]
) -> tuple[dict, set]:
    """Участки по грузам: явные из ``legs``, для остальных грузов из ``consignment_ids`` -
    весь маршрут. Возвращает ({id груза: [LegSpec]}, {id грузов с явными участками})."""
    by_id = {c.pk: c for c in consignments}
    explicit = _specs_from_input(legs, by_id) if legs else {}
    specs = {}
    for c in consignments:
        specs[c.pk] = explicit.get(c.pk) or [leg_rules.whole_spec(c)]
    return specs, set(explicit)


def refresh_tracking(consignment_ids) -> None:
    """Пересчёт местонахождения грузов после изменения их участков (рейс создан/изменён/отменён)."""
    from ..tracking.services import recompute_location

    for consignment in Consignment.objects.filter(pk__in=sorted(set(consignment_ids))).order_by(
        "pk"
    ):
        recompute_location(consignment)


# --- автосмена статуса заказа от рейсов (всегда включена, без настроек) ---
# Всё по СИСТЕМНЫМ кодам (рейса: ASSIGNED/IN_PROGRESS/UNLOADING/COMPLETED/CANCELLED; заказа:
# in_progress/in_transit/completed), названия значений справочников нигде не читаются.
# Уровень заказа считается по действующим рейсам: 0 - нет, 1 - «В работе» (рейс назначен:
# перевозчик/своя машина/статус «Ожидает выезда» и дальше), 2 - «В пути» (рейс в статусе
# «В пути»; «Выгрузка» уровень НЕ повышает), 3 - «Завершён» (все рейсы завершены, свободных
# грузов нет). Статус заказа меняется только когда уровень ВЫРОС от события (до -> после) и
# только вперёд: ручной откат статуса пользователем не перебивается, пока рейсы не дали нового
# повода; «Отменён» и «Завершён» не трогаются.
ASSIGNED_TRIP_CODES = ("ASSIGNED", "IN_PROGRESS", "UNLOADING", COMPLETED_CODE)
IN_TRANSIT_TRIP_CODES = ("IN_PROGRESS",)
LEVEL_CODES = {1: IN_PROGRESS_CODE, 2: IN_TRANSIT_CODE, 3: COMPLETED_ORDER_CODE}


def order_level(order_id: int) -> int:
    """Уровень заказа по его действующим рейсам (см. выше); 0 - рейсов нет."""
    live = list(
        Trip.objects.filter(
            links__consignment__order_id=order_id, links__consignment__deleted_at__isnull=True
        )
        .exclude(status__code="CANCELLED")
        .select_related("status")
        .distinct()
    )
    if not live:
        return 0
    if _all_trips_completed(order_id):
        return 3
    if any(t.status.code in IN_TRANSIT_TRIP_CODES for t in live):
        return 2
    if any(
        t.carrier_id is not None or t.own_transport or t.status.code in ASSIGNED_TRIP_CODES
        for t in live
    ):
        return 1
    return 0


def trip_order_ids(trip: Trip) -> set[int]:
    return set(
        Consignment.objects.filter(
            trip_links__trip=trip, order__deleted_at__isnull=True
        ).values_list("order_id", flat=True)
    )


def order_levels(order_ids) -> dict[int, int]:
    """Снимок уровней заказов ДО изменения рейса (передаётся в sync_order_statuses)."""
    return {oid: order_level(oid) for oid in sorted(set(order_ids))}


def sync_order_statuses(
    trip: Trip, user, *, ip: str | None = None, before: dict[int, int] | None = None
) -> None:
    """Автосмена статуса заказов рейса после события (создание/смена/состав/перевозчик/
    удаление рейса). before - order_levels(...) до события; для заказа, чей уровень вырос,
    ставится статус по коду уровня (только вперёд, в историю и аудит - «автоматически: рейс X»).
    Без before (устаревший вызов) считается, что до события уровень был 0."""
    before = before or {}
    note = f"автоматически: рейс {trip.number}"
    for order in Order.objects.filter(pk__in=sorted({*before, *trip_order_ids(trip)})).order_by(
        "pk"
    ):
        if order.deleted_at is not None:
            continue
        level = order_level(order.pk)
        if level > before.get(order.pk, 0):
            advance_order_status(order, LEVEL_CODES[level], user, ip=ip, note=note)


def _all_trips_completed(order_id: int) -> bool:
    """У заказа есть рейсы, все они (кроме отменённых) завершены, а каждый действующий груз
    заказа доехал до последней выгрузки."""
    live = Trip.objects.filter(
        links__consignment__order_id=order_id, links__consignment__deleted_at__isnull=True
    ).exclude(status__code="CANCELLED")
    if not live.exists() or live.exclude(status__code=COMPLETED_CODE).exists():
        return False
    return not undelivered_cargo([order_id])


def undelivered_cargo(order_ids) -> set[int]:
    """Заказы, у которых есть груз, не доехавший до последней выгрузки: он ещё без рейса или
    завершено только первое плечо. Отменённые и удалённые рейсы не считаются."""
    finish = (
        ConsignmentPoint.objects.filter(consignment=OuterRef("pk"), kind=ConsignmentPoint.UNLOAD)
        .order_by("-seq", "-pk")
        .values("pk")[:1]
    )
    arrived = TripConsignment.objects.filter(
        consignment=OuterRef("pk"), trip__deleted_at__isnull=True,
        trip__status__code=COMPLETED_CODE,
    ).filter(Q(to_stop__isnull=True) | Q(to_stop=OuterRef("finish")))  # fmt: skip
    return set(
        Consignment.objects.filter(order_id__in=list(order_ids))
        .annotate(finish=Subquery(finish))
        .filter(~Exists(arrived))
        .values_list("order_id", flat=True)
    )


def sync_orders_after_consignment_removed(order_id: int, user, *, ip: str | None = None) -> None:
    """Удалён свободный груз: заказ «Завершён», если остальные грузы уже в завершённых рейсах."""
    if order_level(order_id) == 3:
        order = Order.objects.filter(pk=order_id).first()
        if order is not None:
            advance_order_status(
                order,
                COMPLETED_ORDER_CODE,
                user,
                ip=ip,
                note="автоматически: удалён свободный груз",
            )


@transaction.atomic
def create_trip(
    consignment_ids: list[int],
    carrier_id: int | None,
    data: dict,
    user,
    *,
    legs: list[dict] | None = None,
    ip: str | None = None,
) -> Trip:
    """Создаёт рейс на грузы (не менее одного) в одной транзакции.

    consignment_ids - грузы на весь маршрут (участок от первой погрузки до последней выгрузки);
    legs (необязательно) - явные участки [{consignment, from_stop, to_stop, shares}]: грузы
    участков добавляются к consignment_ids, для грузов с явными участками «весь маршрут» не
    создаётся. Участки проверяются правилами legs (остановки груза, доли, пересечения с другими
    рейсами).

    Все грузы должны быть грузами текущей компании, не удалены, заказ не удалён; иначе
    ValidationError с id. Грузы одного заказа: номер {order}-{n} и is_consolidated=False;
    грузы нескольких заказов: сборный номер (C{index}) и is_consolidated=True. Статус -
    начальный trip_status, валюта по умолчанию KZT. data - проверенные поля
    vehicle_plate, driver_name, carrier_price (или устаревший алиас price), currency (остальные
    игнорируются). Пишет аудит create.
    """
    legs = legs or []
    all_ids = _unique([*(consignment_ids or []), *(item["consignment"] for item in legs)])
    consignments = _load_consignments(all_ids, lock_single_order=True)
    specs, explicit = _plan_specs(consignments, consignment_ids, legs)
    for c in consignments:
        leg_rules.check_consignment_legs(c, specs[c.pk])
    carrier = _carrier(carrier_id)
    fields = {k: data[k] for k in TRIP_FIELDS if k in data}
    carrier_price = _carrier_price(data)
    if carrier_price is not None:
        fields["carrier_price"] = carrier_price
    _check_price(fields.get("carrier_price"))
    if fields.get("currency") is None:
        fields["currency"] = _default_currency()
    orders = {c.order_id: c.order for c in consignments}
    levels_before = order_levels(orders)
    consolidated = len(orders) > 1
    if consolidated:
        number = next_number("consolidated_trip")
    else:
        number = _single_order_number(next(iter(orders.values())))
    trip = Trip(
        number=number,
        carrier=carrier,
        status=initial_status("trip_status"),
        is_consolidated=consolidated,
        created_by=user,
        **fields,
    )
    try:
        with transaction.atomic():
            trip.save()
    except IntegrityError as exc:
        constraint = getattr(getattr(exc.__cause__, "diag", None), "constraint_name", "") or ""
        if constraint != NUMBER_CONSTRAINT:
            raise
        raise TripNumberConflict() from None
    status = leg_rules.leg_status_for(trip.status.code)
    TripConsignment.objects.bulk_create(
        [link for c in consignments for link in _new_links(trip, specs[c.pk], status)]
    )
    changes = audit.diff({}, audit.snapshot(trip), audit.masked_fields(trip))
    changes["consignments"] = [[], sorted(c.pk for c in consignments)]
    if explicit:
        changes["legs"] = [
            [],
            sorted((_spec_repr(s) for c in consignments for s in specs[c.pk]), key=repr),
        ]
    audit.log("create", trip, user, changes, ip=ip)
    refresh_tracking(c.pk for c in consignments)
    from apps.finance import hooks  # новый рейс меняет условия признания (только engine=new)

    hooks.after_trip_changed(trip, user)
    sync_order_statuses(trip, user, ip=ip, before=levels_before)
    return trip


def _locked_trip(trip: Trip) -> Trip:
    locked = Trip.objects.select_for_update().filter(pk=trip.pk).first()
    if locked is None:  # удалён параллельно
        raise NotFound()
    return locked


@transaction.atomic
def reassign(
    trip: Trip,
    consignment_ids: list[int],
    user,
    *,
    legs: list[dict] | None = None,
    ip: str | None = None,
) -> Trip:
    """Заменяет набор грузов рейса (требования к грузам как при создании). Пустой набор допустим:
    грузы выходят из рейса и снова свободны, рейс остаётся пустым («без грузов»).

    consignment_ids - грузы (для новых - участок на весь маршрут, у прежних участки сохраняются);
    legs (необязательно) - явные участки: для грузов с явными участками участки рейса заменяются
    на указанные (сужение/расширение/передача), грузы участков добавляются к набору.
    is_consolidated пересчитывается (грузов больше чем одного заказа). Номер рейса НИКОГДА
    не меняется: он уже мог попасть в документы, даже если рейс стал сборным или наоборот.
    Пишет аудит update {"consignments": [было, стало]} (списки id) и {"legs": [...]}, если
    набор грузов/участков изменился.
    """
    locked = _locked_trip(trip)
    legs = legs or []
    all_ids = _unique([*(consignment_ids or []), *(item["consignment"] for item in legs)])
    consignments = _load_consignments(all_ids) if all_ids else []
    new_ids = [c.pk for c in consignments]
    old_order_ids = set(locked.consignments.values_list("order_id", flat=True))
    levels_before = order_levels({*old_order_ids, *(c.order_id for c in consignments)})
    current = list(
        TripConsignment.objects.filter(trip=locked).select_related("from_stop", "to_stop")
    )
    old_ids = sorted({link.consignment_id for link in current})
    if locked.status.code == COMPLETED_CODE and set(new_ids) - set(old_ids):
        raise ValidationError({"trip": "В завершённый рейс грузы добавлять нельзя"})
    by_consignment: dict[int, list] = {}
    for link in current:
        by_consignment.setdefault(link.consignment_id, []).append(link)
    explicit_specs = _specs_from_input(legs, {c.pk: c for c in consignments}) if legs else {}
    status = leg_rules.leg_status_for(locked.status.code)
    active = status != TripConsignment.CANCELLED
    legs_before, legs_after = [], []
    changed_legs = False
    # 1) грузы, которых больше нет в рейсе
    removed = [link.pk for link in current if link.consignment_id not in set(new_ids)]
    if removed:
        legs_before += [_link_repr(link) for link in current if link.pk in set(removed)]
        TripConsignment.objects.filter(pk__in=removed).delete()
        changed_legs = True
    # 2) участки оставшихся и новых грузов
    for c in consignments:
        kept = by_consignment.get(c.pk, [])
        if c.pk in explicit_specs:
            desired = explicit_specs[c.pk]
        elif kept:
            legs_before += [_link_repr(link) for link in kept]
            legs_after += [_link_repr(link) for link in kept]
            continue  # участки груза не трогаем
        else:
            desired = [leg_rules.whole_spec(c)]
        if active:
            leg_rules.check_consignment_legs(c, desired, exclude_trip_id=locked.pk)
        want = {spec.key: spec for spec in desired}
        legs_before += [_link_repr(link) for link in kept]
        legs_after += [_spec_repr(spec) for spec in desired]
        gone = [
            link.pk
            for link in kept
            if (link.consignment_id, link.from_stop_id, link.to_stop_id) not in want
        ]
        if gone:
            TripConsignment.objects.filter(pk__in=gone).delete()
            changed_legs = True
        have = {
            (link.consignment_id, link.from_stop_id, link.to_stop_id): link
            for link in kept
            if link.pk not in gone
        }
        ordered = _leg_ordinals(desired)
        for n, spec in enumerate(ordered, start=1):
            link = have.get(spec.key)
            if link is None:
                new_link = _new_links(locked, [spec], status)[0]
                new_link.leg_seq = n
                new_link.save()
                changed_legs = True
                continue
            fields = {}
            for field in (*leg_rules.DIMENSIONS, "leg_seq"):
                value = n if field == "leg_seq" else getattr(spec, field)
                if getattr(link, field) != value:
                    fields[field] = value
            if fields:
                TripConsignment.objects.filter(pk=link.pk).update(**fields)
                changed_legs = True
    changes = {}
    if old_ids != sorted(new_ids):
        changes["consignments"] = [old_ids, sorted(new_ids)]
    if legs and changed_legs:
        changes["legs"] = [sorted(legs_before, key=repr), sorted(legs_after, key=repr)]
    if changes:
        audit.log("update", locked, user, changes, ip=ip)
    consolidated = len({c.order_id for c in consignments}) > 1
    if consolidated != locked.is_consolidated:
        locked.is_consolidated = consolidated
        locked.save(update_fields=["is_consolidated", "updated_at"])
    refresh_tracking([*new_ids, *old_ids])
    from apps.finance import hooks  # пересчёт признания по прежним и новым заказам

    hooks.after_trip_changed(locked, user, extra_order_ids=old_order_ids)
    sync_order_statuses(locked, user, ip=ip, before=levels_before)
    return locked


@transaction.atomic
def add_consignments(
    trip: Trip, consignment_ids: list[int], user, *, ip: str | None = None
) -> Trip:
    """Добавляет грузы к действующим грузам рейса («Добавить в консолидацию»): участки прежних
    грузов сохраняются, новые едут на весь маршрут. Завершённый и отменённый рейс не меняется."""
    locked = _locked_trip(trip)
    if locked.status.code in (COMPLETED_CODE, "CANCELLED"):
        raise ValidationError({"trip": "В завершённый или отменённый рейс грузы добавлять нельзя"})
    if not consignment_ids:
        raise ValidationError({"consignment_ids": "Выберите хотя бы один груз"})
    current = TripConsignment.objects.filter(trip=locked).order_by("consignment_id")
    ids = _unique([*current.values_list("consignment_id", flat=True), *consignment_ids])
    return reassign(locked, ids, user, ip=ip)


def _completion_time(trip: Trip, day: date | None):
    zone = company_zone(trip.company_id)
    now = timezone.now()
    today = now.astimezone(zone).date()
    before = trip.last_completed_at
    if day is None:
        return before or now
    if day > today:
        raise ValidationError({"completed_on": "Дата завершения не может быть в будущем"})
    if day == today:
        return now
    if before is not None and before.astimezone(zone).date() == day:
        return before
    return datetime.combine(day, time(12), tzinfo=zone)


def _check_month(trip: Trip, at, perms, reason) -> None:
    """Завершённый рейс даёт прибыль и зарплату своего месяца: закрытый месяц так не меняется."""
    from apps.finance import periods

    if at is not None:
        day = at.astimezone(company_zone(trip.company_id)).date()
        periods.check_system_date(trip.company_id, day, perms, reason)


@transaction.atomic
def change_trip_status(
    trip: Trip,
    status: HandbookValue,
    user,
    *,
    ip: str | None = None,
    reason: str | None = None,
    can_revert: bool = False,
    perms=(),
    adjust_reason: str | None = None,
    completed_on: date | None = None,
) -> Trip:
    """Переводит рейс в активный статус trip_status компании (любой -> любой, кроме того же).

    Переход В статус с системным кодом COMPLETED ставит completed_at: день completed_on, если он
    указан; у рейса, который уже завершали, - прежнее время (правка рейса не переносит прибыль и
    зарплату в другой месяц); иначе now(). Закрытый месяц защищён, как у любых денег.
    Выход ИЗ COMPLETED требует права trips.revert_completed (can_revert; иначе 403) и
    обязательной причины reason (иначе 400); completed_at обнуляется, а в аудит пишутся статус
    (было, стало), completed_at (было, стало) и reason. Остальные переходы - без новых требований.
    """
    locked = _locked_trip(trip)
    if (
        status.handbook.code != "trip_status"
        or status.company_id != locked.company_id
        or not status.is_active
    ):
        raise ValidationError({"status": "Нужен активный статус рейса этой компании"})
    if status.pk == locked.status_id:
        raise ValidationError({"status": "Рейс уже в этом статусе"})
    if status.code in resources.BUSY_CODES:  # ресурсы рейса не заняты другим рейсом в работе
        resources.assert_free(locked)
    leaving = locked.status.code == COMPLETED_CODE
    reason = (reason or "").strip()
    if leaving:
        if not can_revert:
            raise PermissionDenied("Недостаточно прав для выхода рейса из статуса «Завершён»")
        if not reason:
            raise ValidationError(
                {"reason": ErrorDetail("Укажите причину выхода из статуса «Завершён»", "required")}
            )
    before = audit.snapshot(locked)
    levels_before = order_levels(trip_order_ids(locked))
    locked.status = status
    update_fields = ["status", "updated_at"]
    if leaving:
        _check_month(locked, locked.completed_at, perms, adjust_reason or reason)
        locked.last_completed_at, locked.completed_at = locked.completed_at, None
        update_fields += ["completed_at", "last_completed_at"]
    elif status.code == COMPLETED_CODE and locked.completed_at is None:
        locked.completed_at = _completion_time(locked, completed_on)
        _check_month(locked, locked.completed_at, perms, adjust_reason or reason)
        update_fields.append("completed_at")
    locked.save(update_fields=update_fields)
    changes = audit.diff(before, audit.snapshot(locked))
    if leaving:
        changes["completed_at"] = [before["completed_at"], None]
        changes["reason"] = reason
    audit.log("update", locked, user, changes, ip=ip)
    leg_rules.sync_leg_statuses(locked)  # статусы участков следуют за статусом рейса
    refresh_tracking(
        TripConsignment.objects.filter(trip=locked).values_list("consignment_id", flat=True)
    )
    from apps.finance import hooks  # признание дохода (только engine=new; ошибка откатывает)

    hooks.after_trip_changed(locked, user, perms=perms, reason=adjust_reason or reason)
    from apps.notifications import services as notifications  # водителю: статус его рейса изменён

    notifications.trip_status_changed(locked, user)
    sync_order_statuses(locked, user, ip=ip, before=levels_before)
    if status.code == "CANCELLED":
        from apps.reports import handover

        handover.trip_dropped(locked)  # деньги водителя уходят в его следующий рейс
    if status.code == COMPLETED_CODE:  # «Что делать без меня»: черновик счёта, не отправка
        from apps.finance import auto_invoice

        auto_invoice.after_trip_completed(locked, user)
    return locked
