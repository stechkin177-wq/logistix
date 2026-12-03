"""Фото к осмотрам и ремонтам: внешнее хранилище, а без него - копия в базе."""

import logging

from django.http import HttpResponse
from rest_framework.exceptions import NotFound, ValidationError

from apps.ocr import storage
from apps.ocr.services import sniff

from .models import Photo, PhotoBlob

logger = logging.getLogger(__name__)
MAX_BYTES = 4_000_000  # Vercel не пропускает тела запросов больше 4,5 МБ
MAX_PER_TARGET = 10


def photo_json(photo: Photo) -> dict:
    return {
        "id": photo.pk, "name": photo.original_name, "size": photo.size,
        "content_type": photo.content_type, "created_at": photo.created_at,
        "inspection": photo.inspection_id, "repair": photo.repair_id,
    }  # fmt: skip


def add(*, upload, user, inspection=None, repair=None) -> Photo:
    """Проверяет файл (тип по первым байтам, размер, число фото) и сохраняет."""
    if upload is None:
        raise ValidationError({"file": "Выберите файл"})
    if upload.size > MAX_BYTES:
        raise ValidationError({"file": "Файл больше 4 МБ: сожмите фото"})
    data = upload.read()
    content_type = sniff(data)
    if content_type is None:
        raise ValidationError({"file": "Нужна картинка JPEG или PNG"})
    target = {"inspection": inspection} if inspection else {"repair": repair}
    if Photo.objects.filter(**target).count() >= MAX_PER_TARGET:
        raise ValidationError({"file": f"Не больше {MAX_PER_TARGET} фото"})
    photo = Photo(
        content_type=content_type, size=len(data), original_name=(upload.name or "")[:255],
        uploaded_by=user, **target,
    )  # fmt: skip
    photo.save()
    if storage.configured():
        try:
            key = storage.new_key(photo.company_id, content_type, prefix="fleet")
            storage.put(key, data, content_type)
            photo.file_key = key
            photo.save(update_fields=["file_key"])
            return photo
        except storage.StorageError as exc:
            logger.warning("Фото %s не ушло во внешнее хранилище: %s", photo.pk, exc)
    PhotoBlob.objects.create(photo=photo, data=data)
    return photo


def remove(photo: Photo) -> None:
    photo.delete()  # внешний файл удаляет сигнал post_delete


def forget_file(photo: Photo) -> None:
    if photo.file_key and storage.configured():
        storage.delete(photo.file_key)


def response(photo: Photo) -> HttpResponse:
    """Отдаёт фото: копия из базы либо перенаправление не нужно - читаем из хранилища
    короткой подписанной ссылкой (фронтенд получает url отдельно)."""
    blob = PhotoBlob.objects.filter(photo=photo).first()
    if blob is None:
        raise NotFound("Фото не сохранено")
    out = HttpResponse(bytes(blob.data), content_type=photo.content_type)
    out["Cache-Control"] = "private, max-age=300"
    out["X-Content-Type-Options"] = "nosniff"
    return out


def link(photo: Photo) -> str | None:
    """Подписанная ссылка на внешний файл (5 минут) или None, если копия в базе."""
    if not photo.file_key:
        return None
    try:
        return storage.signed_url(photo.file_key)
    except storage.StorageError as exc:
        raise NotFound(str(exc)) from None
