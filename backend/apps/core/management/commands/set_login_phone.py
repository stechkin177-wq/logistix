"""Разово: телефон для входа у существующей учётки. Номер берётся из окружения и не печатается."""

import os

from django.core.management.base import BaseCommand, CommandError

from apps.core.models import User
from apps.core.phone import normalize_phone


class Command(BaseCommand):
    help = "Назначает телефон (LOGIN_PHONE) учётке с почтой LOGIN_EMAIL; почта и пароль остаются."

    def handle(self, *args, **options):
        email = os.environ.get("LOGIN_EMAIL", "").strip().lower()
        phone = normalize_phone(os.environ.get("LOGIN_PHONE", ""))
        user = User.objects.filter(email=email).first() if email else None
        if user is None:
            raise CommandError("Учётка с такой почтой не найдена")
        other = User.objects.filter(phone=phone).exclude(pk=user.pk).first()
        if other is not None:
            raise CommandError(f"Номер уже занят учёткой id {other.pk}, ничего не изменено")
        user.phone = phone
        user.save(update_fields=["phone"])
        self.stdout.write(f"Телефон для входа назначен учётке id {user.pk}")
