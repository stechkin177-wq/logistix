"""Отчёт водителя по рейсу: форма-конструктор компании, значения, строки расходов и заправок.

Форму (набор полей) настраивает компания. В поданном отчёте хранится СНИМОК формы на момент подачи,
поэтому правка формы позже не ломает старые отчёты. Деньги в учёт попадают только после проверки
офисом и явного переноса (apps.finance.expenses), вторая бухгалтерия не создаётся."""

from django.conf import settings
from django.db import models
from django.db.models import Q

from apps.core.models import TenantModel


class ReportField(TenantModel):
    """Поле формы отчёта (одна форма на компанию)."""

    TEXT, NUMBER, YESNO, DATE, CHOICE = "text", "number", "yesno", "date", "choice"
    KINDS = [
        (TEXT, "Текст"), (NUMBER, "Число"), (YESNO, "Да/нет"), (DATE, "Дата"), (CHOICE, "Выбор"),
    ]  # fmt: skip

    code = models.SlugField(max_length=40)
    label = models.CharField(max_length=120)
    kind = models.CharField(max_length=8, choices=KINDS, default=TEXT)
    required = models.BooleanField(default=False)
    options = models.JSONField(default=list, blank=True, help_text="Варианты для типа «Выбор»")
    position = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    is_system = models.BooleanField(default=False, help_text="Из набора по умолчанию")

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "code"], name="reportfield_company_code_uniq"
            ),
            models.CheckConstraint(
                condition=Q(kind__in=["text", "number", "yesno", "date", "choice"]),
                name="reportfield_kind_valid",
            ),
        ]

    def as_schema(self) -> dict:
        return {
            "code": self.code, "label": self.label, "kind": self.kind,
            "required": self.required, "options": self.options or [],
        }  # fmt: skip


class TripReport(TenantModel):
    """Отчёт водителя по рейсу: один на рейс; после возврата водитель правит и подаёт снова."""

    DRAFT, SUBMITTED, ACCEPTED, REJECTED = "draft", "submitted", "accepted", "rejected"
    STATUSES = [
        (DRAFT, "Черновик"), (SUBMITTED, "На проверке"), (ACCEPTED, "Принят"),
        (REJECTED, "Возвращён"),
    ]  # fmt: skip

    trip = models.ForeignKey("forwarding.Trip", on_delete=models.PROTECT, related_name="reports")
    driver = models.ForeignKey(
        "drivers.Driver", null=True, on_delete=models.SET_NULL, related_name="trip_reports"
    )
    status = models.CharField(max_length=10, choices=STATUSES, default=DRAFT)
    values = models.JSONField(default=dict, blank=True)  # {код поля: значение}
    schema = models.JSONField(default=list, blank=True)  # снимок формы на момент подачи
    submitted_at = models.DateTimeField(null=True, blank=True)
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_note = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "trip"], name="tripreport_company_trip_uniq"
            ),
            models.CheckConstraint(
                condition=Q(status__in=["draft", "submitted", "accepted", "rejected"]),
                name="tripreport_status_valid",
            ),
        ]


class ReportLine(TenantModel):
    """Строка отчёта: расход (категория из справочника) или заправка (литры)."""

    EXPENSE, FUEL = "expense", "fuel"
    KINDS = [(EXPENSE, "Расход"), (FUEL, "Заправка")]

    report = models.ForeignKey(TripReport, on_delete=models.CASCADE, related_name="lines")
    kind = models.CharField(max_length=8, choices=KINDS, default=EXPENSE)
    category = models.ForeignKey(
        "core.HandbookValue", null=True, blank=True, on_delete=models.PROTECT, related_name="+",
        help_text="Значение справочника expense_category",
    )  # fmt: skip
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.ForeignKey("core.HandbookValue", on_delete=models.PROTECT, related_name="+")
    liters = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    spent_on = models.DateField()
    note = models.CharField(max_length=255, blank=True)
    expense = models.ForeignKey(
        "finance.Expense", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )  # создаётся при переносе в учёт
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.CheckConstraint(condition=Q(amount__gte=0), name="reportline_amount_gte_0"),
            models.CheckConstraint(
                condition=Q(kind__in=["expense", "fuel"]), name="reportline_kind_valid"
            ),
        ]
