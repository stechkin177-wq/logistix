from django.utils import timezone
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import SAFE_METHODS, BasePermission

from apps.core.module_services import VALID_MODULES, enabled_module_codes

from .models import Subscription
from .services import effective_status, get_subscription


class SubscriptionBlocked(PermissionDenied):
    default_detail = "Подписка компании заблокирована"
    default_code = "subscription_blocked"


class CompanyPending(PermissionDenied):
    default_detail = "Заявка на рассмотрении: доступ откроется после подтверждения"
    default_code = "company_pending"


class CompanyRejected(PermissionDenied):
    default_detail = "Заявка на регистрацию отклонена"
    default_code = "company_rejected"


def enforce_review(company):
    """Компания с сайта работает только после подтверждения платформой."""
    if company.review == company.PENDING:
        raise CompanyPending()
    if company.review in (company.REJECTED, company.DELETED):
        raise CompanyRejected()


class SubscriptionReadonly(PermissionDenied):
    default_detail = "Подписка истекла: доступно только чтение"
    default_code = "subscription_readonly"


class ModuleDisabled(PermissionDenied):
    default_detail = "Модуль не подключён"
    default_code = "module_disabled"


def _company_id(request):
    membership = getattr(request, "membership", None)
    return membership.company_id if membership is not None else None


def subscription_state(request):
    """(subscription, effective_status) компании запроса; кэшируется на запросе."""
    raw = getattr(request, "_request", request)
    cached = getattr(raw, "_billing_state", None)
    if cached is None:
        sub = get_subscription(_company_id(request))
        state = Subscription.BLOCKED if sub is None else effective_status(sub, timezone.now())
        cached = (sub, state)
        raw._billing_state = cached
    return cached


def company_enabled_modules(request) -> set[str]:
    """Включённые модули компании запроса из CompanyModule; кэшируется на запросе."""
    raw = getattr(request, "_request", request)
    cached = getattr(raw, "_company_enabled_modules", None)
    if cached is None:
        membership = getattr(request, "membership", None)
        codes = getattr(membership, "enabled_module_codes", None)  # аннотация из аутентификации
        if codes is None:
            company_id = _company_id(request)
            codes = enabled_module_codes(company_id) if company_id is not None else []
        cached = set(codes)
        raw._company_enabled_modules = cached
    return cached


def effective_modules(request) -> set[str]:
    """Модули запроса: включены у компании И входят в тариф подписки (как в /api/session/)."""
    sub, _ = subscription_state(request)
    if sub is None:
        return set()
    return company_enabled_modules(request) & set(sub.plan.modules or [])


def enforce_subscription(request):
    """Бросает отказ по подписке. Неаутентифицированные запросы не трогает.

    Аутентифицированный запрос без членства (контекста компании) - отказ (fail closed):
    у него нет подписки, по которой можно решить. Эндпоинты без компании намеренно
    не используют шлюз (вход, обновление токена, health - AllowAny; switch-company).
    """
    user = request.user
    if not (user and user.is_authenticated):
        return
    if getattr(request, "platform_role", None) is not None:
        from apps.core.platform import CompanyContextRequired

        raise CompanyContextRequired()  # платформенный токен не открывает данные компаний
    if _company_id(request) is None:
        raise SubscriptionBlocked()
    enforce_review(request.membership.company)
    _, state = subscription_state(request)
    if state == Subscription.BLOCKED:
        raise SubscriptionBlocked()
    if state == Subscription.READONLY and request.method not in SAFE_METHODS:
        raise SubscriptionReadonly()


class SubscriptionGate(BasePermission):
    """Глобальный шлюз подписки (в DEFAULT_PERMISSION_CLASSES и в permission_required).

    readonly: только безопасные методы; blocked: всё запрещено. Платформенные
    администраторы не освобождены. Нет подписки = blocked.
    """

    def has_permission(self, request, view):
        enforce_subscription(request)
        return True


def ModuleRequired(module: str) -> type[BasePermission]:  # noqa: N802 - фабрика, стиль permission_required
    """Фабрика DRF-права: модуль в тарифе подписки И включён в CompanyModule компании."""
    if module not in VALID_MODULES:
        raise ValueError(f"Неизвестный модуль: {module!r}")

    class _ModuleRequired(BasePermission):
        required_module = module

        def has_permission(self, request, view):
            user = request.user
            if not (user and user.is_authenticated):
                return False
            enforce_subscription(request)
            membership = getattr(request, "membership", None)
            sub, _ = subscription_state(request)
            if membership is None or sub is None:
                return False
            if module not in company_enabled_modules(request):
                raise ModuleDisabled()
            if module not in (sub.plan.modules or []):
                raise ModuleDisabled()
            return True

    _ModuleRequired.__name__ = f"ModuleRequired[{module}]"
    return _ModuleRequired
