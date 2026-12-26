from django.apps import AppConfig


class MessengerConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.messenger"
    label = "messenger"

    def ready(self):
        from django.db.models.signals import post_save

        from apps.core.models import Membership

        def _left(sender, instance, created, **kwargs):
            if not created and not instance.is_active:
                from .services import employee_left

                employee_left(instance.company_id, instance.user_id)

        post_save.connect(
            _left, sender=Membership, dispatch_uid="messenger_employee_left", weak=False
        )
