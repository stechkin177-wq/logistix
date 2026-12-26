from django.apps import AppConfig


class FleetConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.fleet"
    label = "fleet"

    def ready(self):
        from apps.core import trash

        from .models import Vehicle

        trash.register(Vehicle, "vehicles", "fleet.view")

        from apps.documents.providers import register_provider

        from .documents import FLEET_PROVIDER

        register_provider(FLEET_PROVIDER)  # документы техники - через общую систему documents

        from django.db.models.signals import post_delete, post_init, post_save

        from .models import ServiceRecord

        def _remember(sender, instance, **kwargs):
            instance.was_status = instance.__dict__.get("status") if instance.pk else None

        def _sync(sender, instance, **kwargs):
            if instance.kind == ServiceRecord.REPAIR and instance.vehicle_id:
                from . import maintenance

                gone = kwargs.get("signal") is post_delete
                was = getattr(instance, "was_status", None)
                maintenance.sync_vehicle_status(
                    instance.vehicle,
                    closed=was == ServiceRecord.IN_PROGRESS and (gone or instance.status != was),
                )
                instance.was_status = instance.status

        post_init.connect(
            _remember, sender=ServiceRecord, dispatch_uid="fleet_repair_remember_status"
        )
        post_save.connect(_sync, sender=ServiceRecord, dispatch_uid="fleet_repair_vehicle_status")
        post_delete.connect(
            _sync, sender=ServiceRecord, dispatch_uid="fleet_repair_vehicle_status_del"
        )

        from .models import Photo
        from .photos import forget_file

        def _forget(sender, instance, **kwargs):
            forget_file(instance)

        post_delete.connect(_forget, sender=Photo, dispatch_uid="fleet_photo_forget_file")
