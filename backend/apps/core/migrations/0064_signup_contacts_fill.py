from django.db import migrations


def fill_contacts(apps, schema_editor):
    """Уже зарегистрировавшиеся сами: первый сотрудник компании из журнала регистраций."""
    SignupLog = apps.get_model("core", "SignupLog")
    Membership = apps.get_model("core", "Membership")
    SignupContact = apps.get_model("core", "SignupContact")
    for log in SignupLog.objects.exclude(company=None).order_by("id"):
        owner = Membership.objects.filter(company_id=log.company_id).order_by("id").first()
        if owner is not None:
            SignupContact.objects.get_or_create(
                user_id=owner.user_id,
                defaults={
                    "company_id": log.company_id,
                    "terms_at": log.created_at,
                    "created_at": log.created_at,
                },
            )


class Migration(migrations.Migration):
    dependencies = [("core", "0063_messenger_login")]

    operations = [migrations.RunPython(fill_contacts, migrations.RunPython.noop)]
