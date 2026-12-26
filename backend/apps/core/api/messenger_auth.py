"""Вход через мессенджер, приём WhatsApp и база номеров платформы."""

import hmac
import logging
import re
import secrets

from django.contrib.auth import get_user_model
from django.db.models import Exists, OuterRef, Q
from django.http import HttpResponse
from openpyxl import Workbook
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing import events
from apps.billing.models import BillingEvent
from apps.core import audit, messenger_auth, platform, removal, signup
from apps.core.branding import branding_for_host
from apps.core.models import Membership, SignupContact
from apps.core.pagination import StandardPagination

from .auth import company_login

logger = logging.getLogger(__name__)


class MessengerStartView(APIView):
    """POST {channel, host} -> {secret, link}: секрет остаётся в браузере, ссылка ведёт в мессенджер."""

    authentication_classes: list = []
    permission_classes = [AllowAny]
    throttle_classes: list = []

    def post(self, request):
        app_name = branding_for_host(str(request.data.get("host") or ""), request)["app_name"]
        secret, link, row = messenger_auth.start(
            str(request.data.get("channel") or ""),
            audit.client_ip(request) or "",
            request.headers.get("User-Agent", ""),
            app_name,
        )
        return Response({"secret": secret, "link": link, "expires_at": row.expires_at}, status=201)


class MessengerCheckView(APIView):
    """POST {secret}: waiting | expired | failed | password | new (анкета) | токены входа."""

    authentication_classes: list = []
    permission_classes = [AllowAny]
    throttle_classes: list = []

    def post(self, request):
        row = messenger_auth.find(request.data.get("secret"))
        if row is None:
            return Response({"status": "expired"})
        if row.failure:
            return Response({"status": "failed", "reason": row.failure})
        if not row.phone:
            return Response({"status": "waiting"})
        user = get_user_model().objects.filter(phone=row.phone).first()
        if user is None:
            return Response({"status": "new", "phone": row.phone, "channel": row.channel})
        messenger_auth.finish(row)
        if user.is_platform_admin:  # Центр управления открывается только паролем и кодом
            return Response({"status": "password"})
        return company_login(request, user)


class TermsView(APIView):
    """Условия и обработка персональных данных (текст задаёт платформа)."""

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"text": signup.get_settings().terms_text})


class WhatsAppWebhookView(APIView):
    """Вебхук Meta: GET - проверка адреса, POST - входящие сообщения с подписью приложения."""

    authentication_classes: list = []
    permission_classes: list = []
    throttle_classes: list = []

    def get(self, request):
        row = messenger_auth.whatsapp()
        given = request.query_params.get("hub.verify_token", "")
        if not row.verify_token or not hmac.compare_digest(
            given.encode(), row.verify_token.encode()
        ):
            return Response(status=403)
        row.webhook_ok = True
        row.save(update_fields=["webhook_ok", "updated_at"])
        challenge = re.sub(r"[^0-9A-Za-z_-]", "", request.query_params.get("hub.challenge", ""))
        return HttpResponse(challenge, content_type="text/plain")

    def post(self, request):
        signature = request.headers.get("X-Hub-Signature-256", "")
        if not messenger_auth.whatsapp_signed(request.body, signature):
            return Response(status=403)
        try:
            messenger_auth.whatsapp_update(request.data if isinstance(request.data, dict) else {})
        except Exception:  # noqa: BLE001 - сбой не должен вызывать повтор доставки
            logger.exception("Ошибка обработки входящего WhatsApp")
        return Response({"ok": True})


class PlatformWhatsAppView(APIView):
    """Подключение WhatsApp (владелец платформы): секрет пишется, но не читается."""

    permission_classes = [IsAuthenticated, platform.PlatformAccess]
    platform_write = platform.TELEGRAM

    @staticmethod
    def _state(request):
        from django.conf import settings

        row = messenger_auth.whatsapp()
        base = (settings.PUBLIC_API_URL or request.build_absolute_uri("/")).rstrip("/")
        manage = platform.has_platform_permission(request, platform.TELEGRAM)
        return {
            "configured": bool(row.phone and row.app_secret_enc),
            "phone": f"+{row.phone}" if row.phone else "",
            "webhook_ok": row.webhook_ok,
            "webhook_url": f"{base}/api/whatsapp/webhook/",
            "verify_token": row.verify_token if manage else "",
        }

    def get(self, request):
        return Response(self._state(request))

    def put(self, request):
        from apps.ocr import crypto

        row = messenger_auth.whatsapp()
        phone = re.sub(r"[^0-9]", "", str(request.data.get("phone") or ""))
        secret = str(request.data.get("app_secret") or "").strip()
        if not 10 <= len(phone) <= 15:
            raise ValidationError({"phone": "Введите номер WhatsApp полностью, с кодом страны"})
        if not secret and not row.app_secret_enc:
            raise ValidationError({"app_secret": "Введите секрет приложения Meta"})
        row.phone = phone
        if secret:
            row.app_secret_enc = crypto.encrypt(secret)
        row.verify_token = row.verify_token or secrets.token_urlsafe(24)
        row.save()
        return Response(self._state(request))

    def delete(self, request):
        row = messenger_auth.whatsapp()
        row.phone = row.app_secret_enc = row.verify_token = ""
        row.webhook_ok = False
        row.save()
        return Response(self._state(request))


# --- база номеров ----------------------------------------------------------------------------

EXPORT_LIMIT = 10_000


def contacts(request):
    others = Membership.objects.filter(company=OuterRef("company"), is_active=True).exclude(
        user=OuterRef("user")
    )
    qs = (
        SignupContact.objects.select_related("user", "company")
        .annotate(has_colleagues=Exists(others))
        .order_by("-created_at", "-id")
    )
    if text := request.query_params.get("search", "").strip():
        digits = re.sub(r"[^0-9]", "", text)
        where = Q(user__full_name__icontains=text) | Q(company__name__icontains=text)
        if len(digits) >= 3:
            tail = digits[1:] if len(digits) == 11 else digits  # 8 700... и +7 700... - одно
            where |= Q(user__phone__contains=tail) | Q(company__bin__contains=digits)
        qs = qs.filter(where)
    via = request.query_params.get("via", "")
    if via == "none":
        qs = qs.filter(verified_via="")
    elif via:
        if via not in dict(SignupContact.VIA):
            raise ValidationError({"via": "Неизвестный способ подтверждения"})
        qs = qs.filter(verified_via=via)
    if request.query_params.get("marketing") == "true":
        qs = qs.exclude(marketing_at=None)
    return qs


class PlatformContactsView(APIView):
    """Кто зарегистрировался сам: имя, номер, компания, чем подтверждён номер."""

    permission_classes = [IsAuthenticated, platform.PlatformAccess]

    def get(self, request):
        paginator = StandardPagination()
        page = paginator.paginate_queryset(contacts(request), request)
        return paginator.get_paginated_response([
            {
                "id": c.pk, "full_name": c.user.full_name, "phone": c.user.phone,
                "company_id": c.company_id,
                "company": c.company.name if c.company else "",
                "bin": c.company.bin if c.company else "",
                "activity": c.company.activity if c.company else None,
                "review": c.company.review if c.company else None,
                "verified_via": c.verified_via, "verified_at": c.verified_at,
                "marketing": c.marketing_at is not None, "person": c.person,
                "ecp": c.ecp_role, "created_at": c.created_at,
                "has_colleagues": c.has_colleagues,
            }
            for c in page
        ])  # fmt: skip


class PlatformContactView(APIView):
    """DELETE: убирает номер и вход человека; компания без других сотрудников уходит вместе с ним."""

    permission_classes = [IsAuthenticated, platform.PlatformAccess]
    platform_write = platform.COMPANIES

    def delete(self, request, pk):
        contact = SignupContact.objects.select_related("user", "company").filter(pk=pk).first()
        if contact is None:
            raise NotFound()
        removal.remove_contact(contact, request.user)
        return Response(status=204)


class PlatformContactsExportView(APIView):
    """База номеров в Excel с теми же фильтрами."""

    permission_classes = [IsAuthenticated, platform.PlatformAccess]

    def get(self, request):
        from apps.forwarding.orders.export import CONTENT_TYPE, safe_text

        rows = contacts(request)
        if rows.count() > EXPORT_LIMIT:
            raise ValidationError(f"Больше {EXPORT_LIMIT} строк: сузьте фильтр")
        book = Workbook(write_only=True)
        sheet = book.create_sheet("Номера")
        sheet.append([
            "Имя", "Телефон", "Компания", "БИН/ИИН", "Тип", "Доступ", "Чем подтверждён номер",
            "ЭЦП", "Согласен на рассылку", "Дата",
        ])  # fmt: skip
        for c in rows:
            firm = c.company
            phone = (c.user.phone or "").removeprefix("+")
            sheet.append([
                safe_text(c.user.full_name), phone, safe_text(firm.name) if firm else "",
                firm.bin if firm else "", firm.get_activity_display() if firm else "",
                firm.get_review_display() if firm else "",
                c.get_verified_via_display() or "Не подтверждён",
                c.get_ecp_role_display() if c.ecp_role else "",
                "Да" if c.marketing_at else "Нет", c.created_at.strftime("%d.%m.%Y"),
            ])  # fmt: skip
        response = HttpResponse(content_type=CONTENT_TYPE)
        response["Content-Disposition"] = 'attachment; filename="contacts.xlsx"'
        events.record(
            BillingEvent.SETTINGS, "contacts", "export", {"rows": rows.count()}, request.user
        )
        book.save(response)
        return response
