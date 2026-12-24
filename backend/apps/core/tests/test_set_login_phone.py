import pytest
from django.core.management import CommandError, call_command

from apps.core.models import User

pytestmark = pytest.mark.django_db


def test_phone_is_added_and_never_taken_from_another(monkeypatch, capsys):
    user = User.objects.create_user(email="boss@x.kz", password="s3cret-pass-1")
    monkeypatch.setenv("LOGIN_EMAIL", "boss@x.kz")
    monkeypatch.setenv("LOGIN_PHONE", "8 700 555 01 77")
    call_command("set_login_phone")
    user.refresh_from_db()
    assert (user.phone, user.email) == ("+77005550177", "boss@x.kz")
    assert user.check_password("s3cret-pass-1") and "555" not in capsys.readouterr().out

    User.objects.create_user(phone="+77005550188", password="s3cret-pass-1")
    monkeypatch.setenv("LOGIN_PHONE", "+77005550188")
    with pytest.raises(CommandError, match="Почта есть: False; активна: True"):
        call_command("set_login_phone")
    user.refresh_from_db()
    assert user.phone == "+77005550177"

    other = User.objects.get(phone="+77005550188")
    monkeypatch.setenv("LOGIN_PHONE_TAKE_FROM", str(other.pk))
    call_command("set_login_phone")
    user.refresh_from_db()
    other.refresh_from_db()
    assert user.phone == "+77005550188" and other.phone is None and other.is_active
