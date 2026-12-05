import ipaddress
from copy import deepcopy

from django.conf import settings

from apps.core.tenancy import NoTenantContext, get_current_company_id

ACTIONS = ("create", "update", "delete", "restore", "login", "login_failed")
# события входа: у них свой срок хранения (CompanyAuditSettings.login_audit_retention_days)
LOGIN_ACTIONS = ("login", "login_failed")
SENSITIVE_FIELDS = {"password", "token", "refresh", "access", "secret"}
MASK = "***"
_SKIP_SNAPSHOT = {"id", "company_id", "updated_at"}  # updated_at меняется при любом save: шум


def _mask(changes: dict) -> dict:
    """Копия changes: значения чувствительных ключей -> "***" (и на 1 уровень глубже)."""
    out = {}
    for key, value in changes.items():
        if str(key).lower() in SENSITIVE_FIELDS:
            out[key] = MASK
        elif isinstance(value, dict):
            out[key] = {
                k: (MASK if str(k).lower() in SENSITIVE_FIELDS else deepcopy(v))
                for k, v in value.items()
            }
        else:
            out[key] = deepcopy(value)
    return out


def masked_fields(obj) -> tuple:
    """Поля модели, значения которых нельзя писать в аудит (атрибут класса audit_masked_fields)."""
    return tuple(getattr(obj, "audit_masked_fields", ()))


def diff(before: dict, after: dict, masked=()) -> dict:
    """{поле: [было, стало]} только для изменившихся полей (отсутствующее = None).

    Поля из masked при изменении попадают как "***" (сами значения не выдаются); пустое
    значение ("" и None) для них равно отсутствующему.
    """
    changed = {}
    for key in {*before, *after}:
        old, new = before.get(key), after.get(key)
        if key in masked:
            if (old or None) != (new or None):
                changed[key] = MASK
        elif old != new:
            changed[key] = [old, new]
    return dict(sorted(changed.items()))


def snapshot(obj) -> dict:
    """Значения конкретных полей модели ({attname: значение}) без id и company_id."""
    values = {
        f.attname: getattr(obj, f.attname)
        for f in obj._meta.concrete_fields
        if f.attname not in _SKIP_SNAPSHOT
    }
    # файловые поля - только имя (FieldFile не сериализуется в JSON)
    return {k: (v.name if hasattr(v, "storage") else v) for k, v in values.items()}


def log(action, obj, user, changes=None, *, object_type=None, object_id=None, ip=None):
    """Пишет запись аудита и возвращает её.

    Компания берётся из контекста компании (fail closed) либо, при его отсутствии, из
    obj.company_id. Значения чувствительных полей в changes заменяются на "***".
    """
    from .models import AuditLog

    if action not in ACTIONS:
        raise ValueError(f"Неизвестное действие аудита: {action!r}")
    company_id = get_current_company_id()
    if company_id is None:
        company_id = getattr(obj, "company_id", None)
    if company_id is None:
        raise NoTenantContext("Нет компании для записи аудита")
    if obj is not None:
        object_type = object_type or obj._meta.label_lower
        object_id = obj.pk if object_id is None else object_id
        object_repr = str(obj)[:255]
    else:
        object_repr = ""
    if not object_type or object_id is None:
        raise ValueError("Нужны obj либо object_type и object_id")
    row = AuditLog(
        company_id=company_id,
        user=user if user is not None and getattr(user, "pk", None) else None,
        action=action,
        object_type=object_type,
        object_id=str(object_id),
        object_repr=object_repr,
        changes=_mask(changes or {}),
        ip=ip,
    )
    row.save()
    return row


def client_ip(request) -> str | None:
    """IP клиента: первый адрес X-Forwarded-For при TRUST_PROXY_HEADERS, иначе REMOTE_ADDR."""
    meta = request.META
    candidates = []
    if getattr(settings, "TRUST_PROXY_HEADERS", False):
        forwarded = meta.get("HTTP_X_FORWARDED_FOR", "")
        if forwarded:
            candidates.append(forwarded.split(",")[0].strip())
    candidates.append((meta.get("REMOTE_ADDR") or "").strip())
    for value in candidates:
        try:
            return str(ipaddress.ip_address(value))
        except ValueError:
            continue
    return None


def _user_agent(request) -> str:
    """Строка устройства для журнала входов (усечена; секретов в ней нет)."""
    return (request.META.get("HTTP_USER_AGENT") or "").strip()[:200]


def log_login(request, user, company_id, changes=None, *, action="login"):
    """Запись о входе (`login`) или неудачной попытке (`login_failed`) в контексте компании.

    В changes попадают только способ/причина и устройство; пароли, коды и токены не пишутся.
    Контекст компании после записи сбрасывается."""
    from apps.core.tenancy import tenant_context

    if action not in LOGIN_ACTIONS:
        raise ValueError(f"Не событие входа: {action!r}")
    data = dict(changes or {})
    if agent := _user_agent(request):
        data["user_agent"] = agent
    with tenant_context(company_id):
        return log(action, user, user, data, ip=client_ip(request))
