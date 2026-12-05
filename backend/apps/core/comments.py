"""Комментарии карточек: какие объекты комментируются и как читаются/создаются."""

from django.apps import apps
from rest_framework.exceptions import ValidationError

from .models import Comment

# короткое имя в адресе -> (метка модели, раздел прав объекта)
SUBJECTS = {
    "order": ("forwarding.order", "orders"),
    "consignment": ("forwarding.consignment", "consignments"),
    "trip": ("forwarding.trip", "trips"),
    "client": ("forwarding.client", "clients"),
    "carrier": ("forwarding.carrier", "carriers"),
}


def subject_for(kind: str, pk: int):
    """(метка модели, раздел прав, объект) по короткому имени; объект - только своей компании."""
    if kind not in SUBJECTS:
        return None
    model_label, section = SUBJECTS[kind]
    obj = apps.get_model(model_label).objects.filter(pk=pk).first()
    return model_label, section, obj


def clean_text(value) -> str:
    text = (value or "").strip() if isinstance(value, str) else ""
    if not text:
        raise ValidationError({"text": "Напишите комментарий"})
    if len(text) > Comment.MAX_LENGTH:
        raise ValidationError({"text": f"Не длиннее {Comment.MAX_LENGTH} символов"})
    return text
