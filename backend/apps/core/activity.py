"""Чем занимается компания: одиночка, перевозчик, экспедитор или экспедитор со своими машинами.

Тип и модули не расходятся: смена типа включает и скрывает модули направлений, а включение или
отключение модуля направления вручную меняет тип (``derive`` вызывается из sync_projection).
Данные при смене типа не удаляются: скрытые разделы возвращаются вместе с типом.
"""

from django.db import transaction
from django.utils import timezone

from . import module_catalog
from .audit import services as audit
from .models import Company, Membership, Role
from .permissions_catalog import ADMIN_ROLE_NAME, SOLO_ROLE_NAME
from .tenancy import tenant_context

PROFILE_MODULES = {p["code"]: list(p["modules"]) for p in module_catalog.PROFILES}
# Модули, по которым различаются типы. Остальные (документы, почта и т. п.) тип не трогает.
KEY_MODULES = ("forwarding", "fleet", "drivers")
OWN_FLEET_MODULES = ("fleet", "drivers", "driver_app", "gps")
# Полезные дополнения: включаются, если есть в тарифе и владелец не отключил их сам.
EXTRAS = ("ocr", "notifications", "messenger")
OWN_FLEET_EXTRAS = ("driver_app",)


def derive(codes) -> str:
    """Тип по включённым модулям."""
    codes = set(codes)
    own = bool(codes & {"fleet", "drivers"})
    if "forwarding" in codes:
        return Company.MIXED if own else Company.FORWARDER
    return Company.CARRIER


def modules_for(activity: str) -> tuple[list[str], list[str]]:
    """(обязательные, дополнительные) модули типа."""
    main = PROFILE_MODULES[activity]
    extras = [*EXTRAS, *(OWN_FLEET_EXTRAS if "drivers" in main else ())]
    return main, extras


def starting_modules(activity: str, plan_modules) -> list[str]:
    """Набор новой компании: модули типа и дополнения, которые есть в тарифе."""
    main, extras = modules_for(activity)
    allowed = set(plan_modules or [])
    return [c for c in [*main, *extras] if c in allowed]


def missing_in_plan(activity: str, plan_modules) -> list[str]:
    """Модули направления, без которых тип не работает, но которых нет в тарифе."""
    main, _ = modules_for(activity)
    need = [c for c in main if c in ("logistics", *KEY_MODULES)]
    return [c for c in need if c not in set(plan_modules or [])]


@transaction.atomic
def set_activity(company: Company, activity: str, user=None) -> Company:
    """Меняет тип: включает его модули, скрывает модули чужого направления. Данные остаются."""
    from . import module_services as ms

    if activity not in PROFILE_MODULES:
        raise ms.ModuleConfigError(
            "activity_unknown", "Выберите: перевозчик, экспедитор или смешанный тип", None, 400
        )
    locked = Company.objects.select_for_update().get(pk=company.pk)
    if locked.activity == activity:
        return locked
    with tenant_context(locked.pk):
        catalog = ms._catalog()
        plan = ms._plan_modules(locked.pk)
        missing = missing_in_plan(activity, plan)
        if missing:
            raise ms.ModuleConfigError(
                "module_not_in_plan",
                f"В тарифе нет модулей: {ms._names(catalog, missing)}",
                missing,
            )
        note = f"Тип компании: {dict(Company.ACTIVITIES)[activity]}"
        now = timezone.now()
        main, extras = modules_for(activity)
        manual_off = ms.manually_disabled_codes(locked.pk)
        # направления включаются всегда (их выбрал человек), остальное - если не отключали вручную
        wanted = [
            c for c in [*main, *extras]
            if c in plan and (c in ("logistics", *KEY_MODULES) or c not in manual_off)
        ]  # fmt: skip
        for code in ms._requires_order(catalog, wanted):
            enabled = set(ms.enabled_module_codes(locked.pk))
            if code in enabled or ms.enable_problem(locked.pk, catalog, enabled, plan, code):
                continue
            ms._write(locked, code, True, user, note, now)
        foreign = [] if "forwarding" in main else ["forwarding"]
        if "fleet" not in main:
            foreign += OWN_FLEET_MODULES
        for code in foreign:
            enabled = set(ms.enabled_module_codes(locked.pk))
            for victim in ms._disable_plan(locked, catalog, enabled, code, cascade=True):
                # пользователь не указывается: это не ручной отказ от модуля, а смена типа
                ms._write(locked, victim, False, None, note, now)
        if locked.activity == Company.SOLO:
            _promote_solo_owner(locked)
        Company.objects.filter(pk=locked.pk).update(activity=activity)
        locked.activity = activity
        ms.sync_projection(locked)
        audit.log("update", locked, user, {"activity": [company.activity, activity]})
    return locked


def _promote_solo_owner(company: Company) -> None:
    """Одиночка вырос в компанию: владелец получает роль администратора вместо роли водителя."""
    admin = Role.objects.filter(name=ADMIN_ROLE_NAME).first()
    if admin is not None:
        Membership.objects.filter(
            company=company, role__name=SOLO_ROLE_NAME, role__is_system=True
        ).update(role=admin)
