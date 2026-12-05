"""Изображения юрлица для документов: печать, подпись, логотип.

Тип по сигнатуре файла (PNG, JPEG, WebP), размер ограничен `LegalEntityImage.MAX_BYTES`: картинка
целиком попадает в снимок выданного документа. В контекст документов уходит data-URI.
"""

import base64
import hashlib

from rest_framework.exceptions import ValidationError

from .models import LegalEntity, LegalEntityImage

KINDS = [kind for kind, _ in LegalEntityImage.KINDS]
_SIGNATURES = [
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
]
KIND_LABELS = dict(LegalEntityImage.KINDS)


def sniff(data: bytes) -> str | None:
    for magic, content_type in _SIGNATURES:
        if data.startswith(magic):
            return content_type
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def save_image(entity: LegalEntity, kind: str, data: bytes) -> LegalEntityImage:
    label = KIND_LABELS[kind].lower()
    if not data:
        raise ValidationError({"file": "Файл пустой"})
    if len(data) > LegalEntityImage.MAX_BYTES:
        limit = LegalEntityImage.MAX_BYTES // 1024
        raise ValidationError({"file": f"Картинка больше {limit} КБ: сожмите её и загрузите снова"})
    content_type = sniff(data)
    if content_type is None:
        raise ValidationError({"file": f"Для поля «{label}» нужен файл PNG, JPEG или WebP"})
    image, _ = LegalEntityImage.objects.update_or_create(
        legal_entity=entity,
        kind=kind,
        defaults={
            "image": data,
            "content_type": content_type,
            "sha256": hashlib.sha256(data).hexdigest(),
        },
    )
    return image


def data_uri(image: LegalEntityImage) -> str:
    encoded = base64.b64encode(bytes(image.image)).decode("ascii")
    return f"data:{image.content_type};base64,{encoded}"


def context_values(entity: LegalEntity | None) -> dict[str, str]:
    """{'stamp_image': data-URI или '', ...} для блока company контекста документов."""
    values = {f"{kind}_image": "" for kind in KINDS}
    if entity is None:
        return values
    for image in LegalEntityImage.objects.filter(legal_entity=entity):
        values[f"{image.kind}_image"] = data_uri(image)
    return values


def kinds_present(entity: LegalEntity) -> list[str]:
    return list(
        LegalEntityImage.objects.filter(legal_entity=entity)
        .order_by("kind")
        .values_list("kind", flat=True)
    )
