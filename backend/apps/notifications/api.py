import hmac

from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core import platform
from apps.core.api_permissions import permission_required
from apps.core.pagination import StandardPagination

from . import bot, events, services, telegram
from .models import Notification, NotificationPreference


class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = ["id", "event", "title", "body", "params", "link", "created_at", "read_at"]
        read_only_fields = fields


class _OwnView(APIView):
    def get_permissions(self):
        return [ModuleRequired("notifications")()]


class NotificationListView(_OwnView):
    """Мои уведомления (?unread=true - только непрочитанные), новые первыми."""

    def get(self, request):
        qs = Notification.objects.filter(user=request.user)
        if request.query_params.get("unread") == "true":
            qs = qs.filter(read_at__isnull=True)
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs, request)
        return paginator.get_paginated_response(NotificationSerializer(page, many=True).data)


class UnreadCountView(_OwnView):
    def get(self, request):
        count = Notification.objects.filter(user=request.user, read_at__isnull=True).count()
        return Response({"count": count})


class ReadView(_OwnView):
    """POST /<id>/read/ - прочитано; POST /read-all/ - все мои прочитаны."""

    def post(self, request, pk=None):
        if pk is None:
            return Response({"updated": services.mark_read(request.user)})
        if not Notification.objects.filter(user=request.user, pk=pk).exists():
            raise NotFound()
        return Response({"updated": services.mark_read(request.user, [pk])})


class PreferenceSerializer(serializers.Serializer):
    channel_app = serializers.BooleanField()
    channel_telegram = serializers.BooleanField()


class PreferenceView(_OwnView):
    """Личные настройки каналов текущего пользователя."""

    def get(self, request):
        pref = NotificationPreference.objects.filter(user=request.user).first()
        return Response(
            {
                "channel_app": pref.channel_app if pref else True,
                "channel_telegram": pref.channel_telegram if pref else True,
            }
        )

    def put(self, request):
        ser = PreferenceSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        NotificationPreference.objects.update_or_create(
            user=request.user, defaults=ser.validated_data
        )
        return Response(ser.validated_data)


class RuleSerializer(serializers.Serializer):
    event = serializers.CharField(read_only=True)
    name = serializers.CharField(read_only=True)
    audience = serializers.CharField(read_only=True)
    enabled = serializers.BooleanField()
    channel_app = serializers.BooleanField()
    channel_telegram = serializers.BooleanField()


class RulesView(APIView):
    """Правила компании по событиям: чтение и изменение - право notifications.manage."""

    def get_permissions(self):
        return [ModuleRequired("notifications")(), permission_required("notifications.manage")()]

    @staticmethod
    def _payload(rules):
        return [
            {
                "event": code,
                "name": event.name,
                "audience": event.audience,
                "enabled": rules[code].enabled,
                "channel_app": rules[code].channel_app,
                "channel_telegram": rules[code].channel_telegram,
            }
            for code, event in events.EVENTS.items()
        ]

    def get(self, request):
        return Response({"results": self._payload(services.ensure_rules())})

    def patch(self, request):
        """Тело: {"event": код, "enabled"?, "channel_app"?, "channel_telegram"?}."""
        code = request.data.get("event")
        rules = services.ensure_rules()
        if code not in rules:
            return Response({"event": ["Неизвестное событие"]}, status=status.HTTP_400_BAD_REQUEST)
        rule = rules[code]
        changed = []
        for field in ("enabled", "channel_app", "channel_telegram"):
            if field in request.data:
                value = request.data[field]
                if not isinstance(value, bool):
                    return Response({field: ["Нужно true или false"]}, status=400)
                setattr(rule, field, value)
                changed.append(field)
        if changed:
            rule.save(update_fields=changed)
        return Response({"results": self._payload(rules)})


# --- Telegram -------------------------------------------------------------------------------


class PlatformTelegramView(APIView):
    """Общий бот платформы (владелец платформы): токен пишется, но не читается."""

    permission_classes = [IsAuthenticated, platform.PlatformAccess]
    platform_write = platform.TELEGRAM

    @staticmethod
    def _state():
        row = bot.get_bot()
        return {
            "configured": bool(row.token_enc),
            "bot_username": row.bot_username,
            "webhook_ok": row.webhook_ok,
            "last_error": row.last_error,
        }

    def get(self, request):
        return Response(self._state())

    def put(self, request):
        value = request.data.get("token")
        if not isinstance(value, str) or not value.strip():
            raise ValidationError({"token": "Введите токен бота"})
        try:
            bot.connect(value, request.build_absolute_uri("/"))
        except telegram.TelegramError as exc:
            raise ValidationError({"token": str(exc)}) from None
        return Response(self._state())

    def delete(self, request):
        bot.disconnect()
        return Response(self._state())


class TelegramLinkView(_OwnView):
    """Привязка Telegram текущего пользователя: статус, новый код, отвязка."""

    @staticmethod
    def _state(user):
        row = bot.get_bot()
        try:
            chat = user.telegram_chat
        except Exception:  # noqa: BLE001 - нет связанной записи
            chat = None
        return {
            "available": bot.configured(),
            "bot_username": row.bot_username,
            "linked": chat is not None,
            "linked_at": chat.linked_at if chat else None,
        }

    def get(self, request):
        return Response(self._state(request.user))

    def post(self, request):
        if not bot.configured():
            raise ValidationError({"detail": "Telegram-бот ещё не подключён платформой"})
        code, row = bot.create_link_code(request.user, request.membership.company)
        username = bot.get_bot().bot_username
        return Response(
            {
                "code": code,
                "expires_at": row.expires_at,
                "bot_username": username,
                "link": f"https://t.me/{username}?start={code}" if username else "",
            },
            status=status.HTTP_201_CREATED,
        )

    def delete(self, request):
        bot.unlink(request.user)
        return Response(self._state(request.user))


class TelegramWebhookView(APIView):
    """Вебхук Telegram: секрет в адресе и заголовке X-Telegram-Bot-Api-Secret-Token. Валидный
    запрос всегда получает 200 (иначе Telegram повторяет доставку)."""

    authentication_classes: list = []
    permission_classes: list = []
    throttle_classes: list = []

    def post(self, request, secret):
        row = bot.get_bot()
        header = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
        if (
            not row.webhook_path
            or not hmac.compare_digest(secret.encode(), row.webhook_path.encode())
            or not hmac.compare_digest(header.encode(), row.webhook_secret.encode())
        ):
            return Response(status=status.HTTP_403_FORBIDDEN)
        try:
            bot.handle_update(request.data if isinstance(request.data, dict) else {})
        except Exception:  # noqa: BLE001 - сбой обработки не должен вызывать повтор доставки
            import logging

            logging.getLogger(__name__).exception("Ошибка обработки обновления Telegram")
        return Response({"ok": True})


class CronRemindersView(APIView):
    """Ежедневный запуск напоминаний водителям об отчёте. Планировщик Vercel присылает
    Authorization: Bearer <CRON_SECRET>; без секрета адрес закрыт."""

    authentication_classes: list = []
    permission_classes: list = []

    def get(self, request):
        from django.conf import settings

        secret = getattr(settings, "CRON_SECRET", "")
        given = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        if not secret or not hmac.compare_digest(given.encode(), secret.encode()):
            return Response({"detail": "Нет доступа"}, status=status.HTTP_403_FORBIDDEN)
        from apps.board.reminders import send_still_free_reminders

        from .deadlines import send_deadline_reminders

        return Response(
            {
                "sent": services.send_report_reminders(),
                "board_sent": send_still_free_reminders(),
                "deadlines_sent": send_deadline_reminders(),
            }
        )
