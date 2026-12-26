"""Деньги рейса, когда рейс отменяют, удаляют или отдают другому водителю.

Остаток прошлого рейса и деньги «на рейс» принадлежат водителю, а не рейсу: они уходят в его
следующий рейс. Начатый отчёт другому водителю не передаётся - иначе расходы одного человека
попали бы в зарплату и долг другого."""

from rest_framework.exceptions import ValidationError

from . import moves
from .models import DriverAdvance, ReportLine, ReportMove, TripReport


def _started(report: TripReport) -> bool:
    """Водитель уже что-то записал или сдал."""
    return (
        report.status != TripReport.DRAFT
        or report.returns_count > 0
        or bool(report.values or report.trip_data)
        or report.lines.exclude(source=ReportLine.PERDIEM).exists()
        or report.moves.exclude(kind=ReportMove.CARRY).exists()
        or report.documents.filter(removed_from_report_at__isnull=True).exists()
    )


def has_started_report(trip) -> bool:
    report = TripReport.objects.filter(trip_id=trip.pk).first()
    return report is not None and _started(report)


def _release(trip, report: TripReport | None, driver_id: int | None) -> None:
    if report is not None:
        report.moves.filter(kind=ReportMove.CARRY).delete()
    DriverAdvance.objects.filter(
        trip=trip, driver_id=driver_id, purpose=DriverAdvance.TRIP
    ).update(trip=None)


def check_driver_change(trip, driver) -> None:
    """Вызывается до смены водителя; отчёт прежнего водителя уже начат - отказ."""
    if (driver.pk if driver else None) == trip.driver_id:
        return
    report = TripReport.objects.filter(trip_id=trip.pk).select_related("driver").first()
    if report is not None and _started(report):
        name = report.driver.full_name if report.driver_id else "Прежний водитель"
        raise ValidationError({
            "driver": f"{name} уже ведёт отчёт по этому рейсу: заменить водителя нельзя. "
                      "Завершите рейс и создайте новый для другого водителя"
        })  # fmt: skip


def driver_changed(trip, old_driver_id: int | None) -> None:
    from apps.drivers.mobile import ACTIVE_CODES

    if trip.driver_id == old_driver_id:
        return
    report = TripReport.objects.filter(trip_id=trip.pk).first()
    _release(trip, report, old_driver_id)
    if report is not None:
        report.driver = trip.driver
        report.save(update_fields=["driver", "updated_at"])
    moves.claim_carry(old_driver_id)
    if trip.status.code in ACTIVE_CODES:
        moves.claim_carry(trip.driver_id)


def trip_dropped(trip) -> None:
    """Рейс отменён или удалён: неначатый отчёт отдаёт деньги следующему рейсу. Начатый остаётся
    водителю: его расходы надо сдать, остаток перейдёт дальше при приёмке."""
    report = TripReport.objects.filter(trip_id=trip.pk).first()
    if report is not None and _started(report):
        return
    _release(trip, report, trip.driver_id)
    moves.claim_carry(trip.driver_id)
