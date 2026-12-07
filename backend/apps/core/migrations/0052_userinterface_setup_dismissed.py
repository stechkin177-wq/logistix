"""Личный флаг мастера «Настройка компании»: сотрудник завершил первый запуск."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0051_orders_terminology")]
    operations = [
        migrations.AddField(
            model_name="userinterface",
            name="setup_dismissed",
            field=models.BooleanField(default=False),
        ),
    ]
