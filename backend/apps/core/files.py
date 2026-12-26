"""Файлы компании (договоры, вложения писем): байты лежат в базе либо во внешнем хранилище, если
оно подключено (как фото документов). Локальный диск сервера временный, на нём файл пропадает.

Прежние файлы на диске по-прежнему читаются, если они там сохранились."""

import logging

from django.core.files.base import ContentFile
from django.core.files.storage import Storage, default_storage
from django.db import transaction
from django.utils.deconstruct import deconstructible
from rest_framework.exceptions import NotFound

logger = logging.getLogger(__name__)


@deconstructible
class CompanyFileStorage(Storage):
    """Работает в контексте компании: чужой файл по имени не открыть (RLS)."""

    def _row(self, name):
        from .models import StoredFile

        return StoredFile.objects.filter(name=name).first()

    def _save(self, name, content):
        from apps.ocr import storage as external

        from .models import StoredFile

        content.seek(0)
        data = content.read()
        row = StoredFile(name=name, size=len(data))
        if external.configured():
            key = f"files/{name}"  # имя уже случайное и лежит в каталоге компании
            try:
                external.put(key, data, "application/octet-stream")
                row.key = key
            except external.StorageError as error:  # хранилище недоступно - файл остаётся в базе
                logger.warning("Файл сохранён в базе: %s", error)
        if not row.key:
            row.data = data
        row.save()
        return name

    def _open(self, name, mode="rb"):
        from apps.ocr import storage as external

        row = self._row(name)
        if row is None:
            return default_storage.open(name, mode)
        if row.key:
            try:
                data = external.get(row.key)
            except external.StorageError as error:
                raise FileNotFoundError(str(error)) from None
        else:
            data = bytes(row.data)
        return ContentFile(data, name=name)

    def delete(self, name):
        """Строка удаляется в текущей транзакции, байты вне базы - после её фиксации."""
        from apps.ocr import storage as external

        row = self._row(name) if name else None
        if row is None:
            if name:
                transaction.on_commit(lambda: default_storage.delete(name))
            return
        key = row.key
        row.delete()
        if key:
            transaction.on_commit(lambda: external.delete(key))

    def exists(self, name):
        return self._row(name) is not None

    def size(self, name):
        row = self._row(name)
        return row.size if row else default_storage.size(name)

    def url(self, name):
        raise ValueError("Файл выдаётся только через API с проверкой прав")


company_files = CompanyFileStorage()


def open_or_404(field):
    """Открыть файл записи; потерянный файл - понятный ответ 404, а не ошибка сервера."""
    try:
        return field.open("rb")
    except OSError:
        raise NotFound("Файл не найден в хранилище. Загрузите его заново") from None
