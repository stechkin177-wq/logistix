from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("reports", "0004_form_seeded"),
    ]

    operations = [
        migrations.AddField(
            model_name="tripreport",
            name="resolved",
            field=models.JSONField(blank=True, default=list),
        ),
    ]
