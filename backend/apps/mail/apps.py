from django.apps import AppConfig


class MailConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.mail"
    label = "mail"

    def ready(self):
        from apps.core.signals import company_created

        from .signals import on_company_created

        company_created.connect(on_company_created, dispatch_uid="mail_company_default_templates")
