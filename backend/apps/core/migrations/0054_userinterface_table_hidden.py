"""Личные скрытые колонки списков («Настроить интерфейс»)."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0053_order_status_auto_codes")]
    operations = [
        migrations.AddField(
            model_name="userinterface",
            name="table_hidden",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
