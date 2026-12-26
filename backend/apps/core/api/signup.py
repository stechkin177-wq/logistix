import hashlib

from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from apps.billing import events
from apps.billing.models import BillingEvent, Plan
from apps.core import audit, messenger_auth, platform, signup
from apps.core.models import Company
from apps.core.phone import normalize_phone

from .auth import company_login


class SignupThrottle(SimpleRateThrottle):
    """Лимит попыток регистрации на один номер телефона (до проверки остальных лимитов)."""

    scope = "signup"

    def get_cache_key(self, request, view):
        data = request.data if hasattr(request.data, "get") else {}
        raw = data.get("phone") or data.get("secret")  # подтверждённому номеру поле не нужно
        try:
            value = normalize_phone(raw) if isinstance(raw, str) else "-"
        except ValueError:
            value = str(raw)[:40]
        ident = hashlib.sha256(value.encode()).hexdigest()
        return self.cache_format % {"scope": self.scope, "ident": ident}


class SignupView(APIView):
    """GET - кому открыта регистрация; POST - зарегистрировать (войти клиент сам)."""

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get_throttles(self):
        return [SignupThrottle()] if self.request.method == "POST" else []

    def get(self, request):
        types = signup.open_activities()
        return Response(
            {
                "open": bool(types),
                "activities": types,
                "channels": messenger_auth.channels(),
                "egov": signup.get_settings().egov_enabled,
                "terms": bool(signup.get_settings().terms_text.strip()),
            }
        )

    def post(self, request):
        user, company = signup.register(request.data, audit.client_ip(request) or "")
        done = {"phone": user.phone, "company": company.name, "review": company.review}
        proven = request.data.get("secret") or request.data.get("egov")
        if proven and company.review == Company.APPROVED:
            done.update(company_login(request, user).data)  # подтверждён: сразу внутри
        return Response(done, status=201)


class PlatformSignupView(APIView):
    """Настройки регистрации одиночек и компаний (владелец платформы)."""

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
            "company_enabled": row.company_enabled,
            "company_approval": row.company_approval,
            "company_plan_code": row.company_plan_code,
            "egov_enabled": row.egov_enabled,
            "activities": signup.open_activities(),
            "terms_text": row.terms_text,
            "per_ip_per_day": row.per_ip_per_day,
            "per_day_total": row.per_day_total,
            "plan_found": plans.filter(code=row.plan_code).exists(),
            # без кабинета водителя одиночка зарегистрируется и увидит пустой экран
            "driver_cabinet": plans.filter(
                code=row.plan_code, modules__contains=["driver_app"]
            ).exists(),
            "plans": [{"code": p.code, "name": p.name} for p in plans],
        }

    def get(self, request):
        return Response(self._state())

    def patch(self, request):
        row = signup.get_settings()
        before = signup.settings_state(row)
        data = request.data
        for key in ("enabled", "company_enabled", "company_approval", "egov_enabled"):
            if key in data:
                if not isinstance(data[key], bool):
                    raise ValidationError({key: "Ожидается да или нет"})
                setattr(row, key, data[key])
        for key in ("plan_code", "company_plan_code"):
            if key not in data:
                continue
            code = str(data[key] or "").strip()
            blank_ok = key == "company_plan_code" and not code  # пусто - тариф по умолчанию
            if (
                not blank_ok
                and not Plan.objects.filter(
                    code=code, is_active=True, archived_at__isnull=True
                ).exists()
            ):
                raise ValidationError({key: "Нет опубликованного тарифа с таким кодом"})
            setattr(row, key, code)
        for key, low, high in (("per_ip_per_day", 1, 100), ("per_day_total", 1, 10000)):
            if key in data:
                try:
                    value = int(data[key])
                except (TypeError, ValueError):
                    raise ValidationError({key: "Введите целое число"}) from None
                if not low <= value <= high:
                    raise ValidationError({key: f"От {low} до {high}"})
                setattr(row, key, value)
        if "terms_text" in data:
            text = str(data["terms_text"] or "").strip()
            if len(text) > 50_000:
                raise ValidationError({"terms_text": "Слишком длинный текст"})
            row.terms_text = text
        row.save()
        if changes := events.diff(before, signup.settings_state(row)):
            events.record(BillingEvent.SETTINGS, "signup", "update", changes, request.user)
        return Response(self._state())
