"""Назначение водителя на рейс: уведомление водителю (создание рейса и смена водителя)."""

from django.db.models.signals import post_save, pre_save
from django.dispatch import receiver

from apps.forwarding.models import Trip


@receiver(pre_save, sender=Trip)
def remember_driver(sender, instance, **kwargs):
    old = None
    if instance.pk:
        old = Trip.objects.filter(pk=instance.pk).values_list("driver_id", flat=True).first()
    instance._notif_old_driver_id = old


@receiver(post_save, sender=Trip)
def driver_assigned(sender, instance, created, **kwargs):
    if instance.driver_id and instance.driver_id != getattr(instance, "_notif_old_driver_id", None):
        from . import services

        services.trip_assigned(instance)
