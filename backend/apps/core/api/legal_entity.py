"""Реквизиты юрлица компании: GET/PATCH /api/company/legal-entity/ (company.view / company.update).

Правится юрлицо по умолчанию (is_default). Банк и IBAN - только чтение: это зеркало счёта по
умолчанию (forwarding.BankAccount), их меняют через банковские счета юрлица. Значения идут в
шапку, реквизиты и подписи документов (company.* в apps/documents/context.py).
"""

import re

from django.db import transaction
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.api_permissions import permission_required
from apps.core.audit import services as audit
from apps.core.models import LegalEntity

EDITABLE = (
    "name", "bin", "address", "city", "phone", "email", "signer_name", "signer_position",
    "payment_code",
)  # fmt: skip
BIN_RE = re.compile(r"\d{12}")
PAYMENT_CODE_RE = re.compile(r"\d{3}")


class LegalEntitySerializer(serializers.ModelSerializer):
    class Meta:
        model = LegalEntity
        fields = ["id", *EDITABLE, "bank", "iban"]
        read_only_fields = ["id", "bank", "iban"]

    def to_internal_value(self, data):
        # строки обрезаются до проверок: «  » в названии - пусто, БИН с пробелами - ошибка формата
        if hasattr(data, "items"):
            data = {k: v.strip() if isinstance(v, str) else v for k, v in data.items()}
        return super().to_internal_value(data)

    def validate_name(self, value):
        if not value:
            raise serializers.ValidationError("Название не может быть пустым")
        return value

    def validate_bin(self, value):
        if value and not BIN_RE.fullmatch(value):
            raise serializers.ValidationError("БИН - 12 цифр")
        return value

    def validate_payment_code(self, value):
        if value and not PAYMENT_CODE_RE.fullmatch(value):
            raise serializers.ValidationError("КНП - 3 цифры, например 859")
        return value


def default_entity(*, lock: bool = False) -> LegalEntity | None:
    """Юрлицо по умолчанию; если флаг не стоит ни у одного - первое по порядку создания."""
    qs = LegalEntity.objects.order_by("-is_default", "id")
    if lock:
        qs = qs.select_for_update()
    return qs.first()


class LegalEntityView(APIView):
    def get_permissions(self):
        code = "company.update" if self.request.method == "PATCH" else "company.view"
        return [permission_required(code)()]

    def get(self, request):
        entity = default_entity()
        if entity is None:  # компания без юрлица: пустая форма, запись создаст его
            entity = LegalEntity(name="", is_default=True)
        return Response(LegalEntitySerializer(entity).data)

    def patch(self, request):
        with transaction.atomic():
            entity = default_entity(lock=True)
            created = entity is None
            serializer = LegalEntitySerializer(entity, data=request.data, partial=not created)
            serializer.is_valid(raise_exception=True)
            before = {} if created else {f: getattr(entity, f) for f in EDITABLE}
            if created:
                entity = serializer.save(is_default=True)
            else:
                entity = serializer.save()
            after = {f: getattr(entity, f) for f in EDITABLE}
            changes = audit.diff(before, after, audit.masked_fields(entity))
            if changes:
                action = "create" if created else "update"
                audit.log(action, entity, request.user, changes, ip=audit.client_ip(request))
        return Response(LegalEntitySerializer(entity).data)
