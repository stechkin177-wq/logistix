from django.db import IntegrityError, transaction
from django.db.models import OuterRef, Q
from django.utils import timezone
from rest_framework import status as http_status
from rest_framework.exceptions import APIException, ValidationError

from apps.core.audit import services as audit
from apps.core.handbooks.models import HandbookValue
from apps.core.models import LegalEntity
from apps.core.numbering.services import next_number

from ..consignments.services import create_consignment, created_changes, initial_status
from ..finance_lines.services import sync_base_line
from ..trips.models import TripConsignment
from .models import Order, OrderStatusHistory

COMPLETED_CODE = "completed"
BASE_CURRENCY_CODE = "KZT"  # базовая валюта компании: в ней считается прибыль дашборда
NUMBER_CONSTRAINT = "order_company_number_uniq"


class NumberConflict(APIException):
    status_code = http_status.HTTP_409_CONFLICT
    default_detail = (
        "Номер заказа уже занят: проверьте счётчик нумерации заказов в настройках компании"
    )
    default_code = "number_conflict"


def carried_with_carrier(order=OuterRef("pk")):
    """Груз заказа едет в не удалённом рейсе с исполнителем: привлечённым перевозчиком или своей
    машиной из автопарка (рейс без перевозчика и без своей машины, а также отменённый не считается)."""
    return TripConsignment.objects.filter(
        Q(trip__carrier__isnull=False) | Q(trip__vehicle__isnull=False),
        consignment__order=order,
        consignment__deleted_at__isnull=True,
        trip__deleted_at__isnull=True,
    ).exclude(trip__status__code="CANCELLED")


class InTripBlocked(APIException):
    """Удаление груза/заказа, груз которого лежит в рейсе: 400 с понятным текстом."""

    status_code = http_status.HTTP_400_BAD_REQUEST
    default_code = "in_trip"


def trip_numbers_of_consignments(consignment_ids) -> list[str]:
    """Номера не удалённых рейсов, в которых едут грузы (по возрастанию номера)."""
    return sorted(
        set(
            TripConsignment.objects.filter(
                consignment_id__in=list(consignment_ids), trip__deleted_at__isnull=True
            ).values_list("trip__number", flat=True)
        )
    )


def ensure_consignment_not_in_trip(consignment) -> None:
    numbers = trip_numbers_of_consignments([consignment.pk])
    if numbers:
        raise InTripBlocked(
            f"Нельзя удалить груз: он в рейсе {', '.join(numbers)}. "
            "Сначала уберите его из рейса (карточка рейса, вкладка «Грузы»)."
        )


def ensure_order_not_in_trips(order) -> None:
    ids = order.consignments.filter(deleted_at__isnull=True).values_list("pk", flat=True)
    numbers = trip_numbers_of_consignments(ids)
    if numbers:
        raise InTripBlocked(
            f"Нельзя удалить заказ: его грузы в рейсах {', '.join(numbers)}. "
            "Сначала уберите грузы из рейсов."
        )


def _default_currency() -> HandbookValue:
    value = HandbookValue.objects.filter(
        handbook__code="currency", code=BASE_CURRENCY_CODE, is_active=True
    ).first()
    if value is None:
        raise ValidationError(
            {"currency": f"Укажите валюту: значение {BASE_CURRENCY_CODE} недоступно"}
        )
    return value


def _default_legal_entity(user=None) -> LegalEntity:
    """Юрлицо нового заказа: личное юрлицо сотрудника, иначе основное юрлицо компании."""
    if user is not None:
        from apps.core.models import Membership
        from apps.core.tenancy import get_current_company_id

        personal = (
            Membership.objects.filter(user=user, company_id=get_current_company_id())
            .values_list("default_legal_entity_id", flat=True)
            .first()
        )
        if personal:
            entity = LegalEntity.objects.filter(pk=personal).first()
            if entity is not None:
                return entity
    entity = LegalEntity.objects.filter(is_default=True).first()
    if entity is None:
        raise ValidationError({"legal_entity": "Укажите юрлицо: юрлицо по умолчанию не задано"})
    return entity


CLIENT_INACTIVE = (
    "Клиент неактивен: новые заказы по нему не создаются. "
    "Сделайте клиента активным или выберите другого."
)


CLIENT_WORK_FORBIDDEN = (
    "Работа с клиентом приостановлена: в карточке клиента снят признак «Работа разрешена». "
    "Новые заказы по нему не создаются. Включите признак или выберите другого клиента."
)


def ensure_client_active(client) -> None:
    """Новый заказ нельзя завести на неактивного клиента и на клиента с неразрешённой работой
    (уже созданные заказы и рейсы работают)."""
    if client.status == client.INACTIVE:
        raise ValidationError({"client": [CLIENT_INACTIVE]}, code="party_inactive")
    if not client.work_allowed:
        raise ValidationError({"client": [CLIENT_WORK_FORBIDDEN]}, code="party_work_forbidden")


@transaction.atomic
def create_order(data: dict, user, *, ip: str | None = None) -> Order:
    """Создаёт заказ вместе с грузами и точками в одной транзакции.

    data - проверенные значения (модели вместо id): client обязателен; manager (по умолчанию
    user), legal_entity (юрлицо компании по умолчанию), currency (KZT) подставляются; номер
    выдаёт next_number, статус - начальный order_status; extra_managers и consignments (каждый
    с points) необязательны. Пишет первую строку истории статусов и аудит create.
    """
    data = dict(data)
    ensure_client_active(data["client"])
    consignments = data.pop("consignments", None) or []
    extra_managers = data.pop("extra_managers", None) or []
    for forbidden in ("number", "status", "completed_at", "created_by"):
        data.pop(forbidden, None)
    data.setdefault("manager", user)
    if data.get("legal_entity") is None:
        data["legal_entity"] = _default_legal_entity(user)
    if data.get("currency") is None:
        data["currency"] = _default_currency()
    status = initial_status("order_status")
    # номер берётся внутри внешней транзакции: строка правила заблокирована до коммита,
    # поэтому параллельные заказы получают разные последовательные номера
    order = Order(number=next_number("order"), status=status, created_by=user, **data)
    try:
        with transaction.atomic():
            order.save()
    except IntegrityError as exc:
        constraint = getattr(getattr(exc.__cause__, "diag", None), "constraint_name", "") or ""
        if constraint != NUMBER_CONSTRAINT:
            raise
        raise NumberConflict() from None
    if extra_managers:
        order.extra_managers.set(extra_managers)
    OrderStatusHistory(order=order, from_status=None, to_status=status, user=user).save()
    sync_base_line(order)  # «Начальная ставка» = client_rate; аудит заказа её уже покрывает
    from apps.finance import hooks  # хук новой финансовой архитектуры (только engine=new)

    hooks.after_order_saved(order, user)
    changes = audit.diff({}, audit.snapshot(order))
    if extra_managers:  # как при PATCH: [было, стало] списками id
        changes["extra_managers"] = [[], sorted(u.pk for u in extra_managers)]
    audit.log("create", order, user, changes, ip=ip)
    for item in consignments:
        consignment = create_consignment(order, item)
        audit.log("create", consignment, user, created_changes(consignment), ip=ip)
    return order


@transaction.atomic
def change_status(
    order: Order, status: HandbookValue, user, *, ip: str | None = None, note: str | None = None
) -> Order:
    """Переводит заказ в статус order_status; возвращает обновлённый заказ.

    Переходы свободные (любой -> любой), запрещён только тот же статус (ValidationError).
    completed_at ставится ТОЛЬКО при статусе с кодом `completed` и сбрасывается при любом
    другом (переоткрытие). Пишет строку истории и аудит update с разницей полей.
    """
    locked = Order.objects.select_for_update().get(pk=order.pk)
    if (
        status.handbook.code != "order_status"
        or status.company_id != locked.company_id
        or not status.is_active
    ):
        raise ValidationError({"status": "Нужен активный статус заказа этой компании"})
    if status.pk == locked.status_id:
        raise ValidationError({"status": "Заказ уже в этом статусе"})
    before = audit.snapshot(locked)
    old_status_id = locked.status_id
    locked.status = status
    locked.completed_at = timezone.now() if status.code == COMPLETED_CODE else None
    locked.save(update_fields=["status", "completed_at", "updated_at"])
    OrderStatusHistory(
        order=locked,
        from_status_id=old_status_id,
        to_status=status,
        user=user,
        note=note or "",
    ).save()
    changes = audit.diff(before, audit.snapshot(locked))
    if note:  # автосмена: «автоматически: рейс X» (в аудите; строка истории статусов без текста)
        changes["reason"] = note
    audit.log("update", locked, user, changes, ip=ip)
    return locked


# --- автосмена статуса заказа от рейсов (всегда включена, без настроек) ---

IN_PROGRESS_CODE = "in_progress"  # системный код статуса заказа «В работе»
IN_TRANSIT_CODE = "in_transit"  # системный код статуса заказа «В пути»


def advance_order_status(
    order: Order, code: str, user, *, ip: str | None = None, note: str | None = None
) -> bool:
    """Переводит заказ в статус order_status с системным кодом ``code``, только если он «позже»
    текущего (по порядку справочника). Не откатывает назад, не трогает заказ в конечном
    статусе («Завершён», «Отменён»). Нет активного значения с таким кодом - тихо ничего.
    История статусов и аудит пишутся change_status. Возвращает True, если статус сменён."""
    target = HandbookValue.objects.filter(
        handbook__code="order_status", code=code, is_active=True
    ).first()
    if target is None:
        return False
    locked = Order.objects.select_for_update().select_related("status").filter(pk=order.pk).first()
    if locked is None or locked.deleted_at is not None:
        return False
    current = locked.status
    if current.is_final or target.pk == current.pk or target.order <= current.order:
        return False
    change_status(locked, target, user, ip=ip, note=note)
    return True
