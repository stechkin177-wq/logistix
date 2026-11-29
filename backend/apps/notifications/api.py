from rest_framework import serializers, status
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired
from apps.core.api_permissions import permission_required
from apps.core.pagination import StandardPagination

from . import events, services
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
