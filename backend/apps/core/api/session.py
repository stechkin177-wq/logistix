"""GET /api/session/: всё, что нужно интерфейсу после входа, одним запросом.

Проходит шлюз подписки как любой эндпоинт компании: readonly/grace - 200 (фронтенд показывает
баннер), blocked - 403 subscription_blocked. Подписка и статус берутся из billing.services.
"""

from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.features import available_features
from apps.billing.permissions import subscription_state
from apps.billing.services import days_left, grace_days_left
from apps.core import branding as branding_rules
from apps.core import platform
from apps.core.models import CompanyBranding
from apps.core.module_services import effective_module_codes

from .auth import companies_payload, memberships_of
from .profile import interface_payload, profile_payload


def effective_modules(company, plan) -> list[str]:
    """Эффективные модули: включены в CompanyModule И разрешены тарифом (порядок как в компании)."""
    return effective_module_codes(company.pk, plan.modules)


class SessionView(APIView):
    def get(self, request):
        membership = request.membership
        user, company, role = request.user, membership.company, membership.role
        sub, state = subscription_state(request)
        now = timezone.now()
        # оформление без права company.view (его нет у большинства ролей); строку не создаём
        branding = CompanyBranding.objects.filter(company_id=company.pk).first()
        modules = effective_modules(company, sub.plan)
        return Response(
            {
                "user": {
                    "id": user.pk,
                    "email": user.email,
                    "phone": user.phone,
                    "full_name": user.full_name,
                    # вошедший через мессенджер мог не задавать пароль: форма не спросит текущий
                    "has_password": user.has_usable_password(),
                    "platform_role": user.platform_role,  # только для переключателя контекста
                    "platform_totp": platform.requires_totp(user),  # при переходе нужен код TOTP
                },
                "company": {
                    "id": company.pk,
                    "name": company.name,
                    "timezone": company.timezone,
                    "language": company.language,
                    "activity": company.activity,
                },
                "companies": companies_payload(memberships_of(user).order_by("id")),
                "role": {"id": role.pk, "name": role.name} if role else None,
                "profile": profile_payload(membership),
                "interface": interface_payload(user, company.pk),
                "modules": modules,
                "features": available_features(sub.plan, modules),  # функции тарифа и модулей
                "permissions": list(role.permissions) if role else [],
                "branding": branding_rules.branding_payload(branding or CompanyBranding(), request),
                "subscription": {
                    "status": state,
                    "plan_code": sub.plan.code,
                    "days_left": days_left(sub, now),
                    "grace_days_left": grace_days_left(sub, now),
                    "is_free_period": sub.is_free_period,
                },
            }
        )
