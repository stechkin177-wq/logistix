import hashlib

from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from apps.billing.models import Plan
from apps.core import audit, platform, signup
from apps.core.phone import normalize_phone


class SignupThrottle(SimpleRateThrottle):
    """Лимит попыток регистрации на один номер телефона (до проверки остальных лимитов)."""

    scope = "signup"

    def get_cache_key(self, request, view):
        raw = request.data.get("phone") if hasattr(request.data, "get") else None
        try:
            value = normalize_phone(raw) if isinstance(raw, str) else "-"
        except ValueError:
            value = str(raw)[:40]
        ident = hashlib.sha256(value.encode()).hexdigest()
        return self.cache_format % {"scope": self.scope, "ident": ident}


class SignupView(APIView):
    """GET - открыта ли регистрация; POST - зарегистрировать одиночку (войти клиент сам)."""

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get_throttles(self):
        return [SignupThrottle()] if self.request.method == "POST" else []

    def get(self, request):
        return Response({"open": signup.is_open()})

    def post(self, request):
        user, company = signup.register_solo(request.data, audit.client_ip(request) or "")
        return Response({"phone": user.phone, "company": company.name}, status=201)


class PlatformSignupView(APIView):
    """Настройки регистрации одиночек (владелец платформы)."""

    permission_classes = [IsAuthenticated, platform.PlatformAccess]
    platform_write = platform.SIGNUP

    @staticmethod
    def _state():
        row = signup.get_settings()
        plans = Plan.objects.filter(is_active=True, archived_at__isnull=True).order_by(
            "sort_order", "id"
        )
        return {
            "enabled": row.enabled,
            "plan_code": row.plan_code,
            "per_ip_per_day": row.per_ip_per_day,
            "per_day_total": row.per_day_total,
            "plan_found": plans.filter(code=row.plan_code).exists(),
            "plans": [{"code": p.code, "name": p.name} for p in plans],
        }

    def get(self, request):
        return Response(self._state())

    def patch(self, request):
        row = signup.get_settings()
        data = request.data
        if "enabled" in data:
            if not isinstance(data["enabled"], bool):
                raise ValidationError({"enabled": "Ожидается да или нет"})
            row.enabled = data["enabled"]
        if "plan_code" in data:
            code = str(data["plan_code"]).strip()
            if not Plan.objects.filter(
                code=code, is_active=True, archived_at__isnull=True
            ).exists():
                raise ValidationError({"plan_code": "Нет опубликованного тарифа с таким кодом"})
            row.plan_code = code
        for key, low, high in (("per_ip_per_day", 1, 100), ("per_day_total", 1, 10000)):
            if key in data:
                try:
                    value = int(data[key])
                except (TypeError, ValueError):
                    raise ValidationError({key: "Введите целое число"}) from None
                if not low <= value <= high:
                    raise ValidationError({key: f"От {low} до {high}"})
                setattr(row, key, value)
        row.save()
        return Response(self._state())
