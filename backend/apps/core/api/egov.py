"""Подтверждение регистрации подписью ЭЦП (eGov Mobile, eGov Business)."""

from django.db import transaction
from django.utils.decorators import method_decorator
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import audit, egov, signup
from apps.core.branding import branding_for_host


class _Entry(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]
    throttle_classes: list = []


class EgovStartView(_Entry):
    """POST {host} -> {secret, qr, mobile, business}: секрет остаётся в браузере."""

    def post(self, request):
        if not signup.get_settings().egov_enabled:
            raise signup.SignupClosed()
        app_name = branding_for_host(str(request.data.get("host") or ""), request)["app_name"]
        secret, links, row = egov.start(audit.client_ip(request) or "", app_name)
        return Response({"secret": secret, **links, "expires_at": row.expires_at}, status=201)


class EgovCheckView(_Entry):
    """POST {secret}: waiting | expired | failed | signed (данные из сертификата)."""

    def post(self, request):
        return Response(egov.state(egov.find(request.data.get("secret"))))


@method_decorator(transaction.non_atomic_requests, name="dispatch")
class EgovRunView(_Entry):
    """POST {secret}: сервер ждёт подпись до нескольких минут, результат отдаёт check."""

    def post(self, request):
        row = egov.find(request.data.get("secret"))
        if row is not None:
            egov.run(row)
        return Response({"ok": True})
