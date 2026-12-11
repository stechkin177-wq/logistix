from django.db import migrations, models


def release_duplicate_owners(apps, schema_editor):
    """Один сотрудник - один ящик: у лишних ящиков сотрудника снимаем (остаётся самый старый)."""
    MailAccount = apps.get_model("mail", "MailAccount")
    seen = set()
    for acc in MailAccount._base_manager.filter(owner__isnull=False).order_by("id"):
        key = (acc.company_id, acc.owner_id)
        if key in seen:
            MailAccount._base_manager.filter(pk=acc.pk).update(owner=None)
        seen.add(key)


class Migration(migrations.Migration):

    dependencies = [
        ("mail", "0004_mailaccount_owner"),
    ]

    operations = [
        migrations.RunPython(release_duplicate_owners, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="mailaccount",
            constraint=models.UniqueConstraint(
                condition=models.Q(("owner__isnull", False)),
                fields=("company", "owner"),
                name="mailaccount_one_per_owner",
            ),
        ),
    ]
