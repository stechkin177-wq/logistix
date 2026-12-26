"""Отчёт водителя по рейсу: форма-конструктор компании, значения, строки расходов и заправок.

Форму (набор полей) настраивает компания. В поданном отчёте хранится СНИМОК формы на момент подачи,
поэтому правка формы позже не ломает старые отчёты. Деньги в учёт попадают только после проверки
офисом и явного переноса (apps.finance.expenses), вторая бухгалтерия не создаётся."""

import datetime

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
    # принятый отчёт убран из рабочего списка; на расчёты не влияет
    archived_at = models.DateTimeField(null=True, blank=True)
    returns_count = models.PositiveSmallIntegerField(default=0)  # сколько раз возвращался водителю
    review_note = models.CharField(max_length=500, blank=True)
    # шапка отчётного листа (одометр, топливо, моточасы, наличные) и итог автосверок
    sheet_header = models.JSONField(default=dict, blank=True)
    checks = models.JSONField(default=list, blank=True)
    resolved = models.JSONField(default=list, blank=True)  # ключи замечаний, принятых офисом «как есть»
    # что водитель ввёл с телефона (даты, страны, топливо в баке, остаток денег) - trip_data.clean;
    # отдельно от sheet_header: шапка листа пересобирается при каждом новом фото
    trip_data = models.JSONField(default=dict, blank=True)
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

    def __str__(self):
        return f"Отчёт по рейсу {self.trip.number}"


class ReportLine(TenantModel):
    """Строка отчёта: расход (категория из справочника) или заправка (литры)."""

    EXPENSE, FUEL = "expense", "fuel"
    KINDS = [(EXPENSE, "Расход"), (FUEL, "Заправка")]
    MANUAL, SHEET = "manual", "sheet"
    PERDIEM = "perdiem"  # суточные по норме компании: считает система, водитель их не видит
    SOURCES = [(MANUAL, "Вручную"), (SHEET, "Из отчётного листа"), (PERDIEM, "Командировочные по норме")]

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
    # страна и валюта независимы: в Китае можно платить картой в тенге
    country = models.CharField(max_length=2, blank=True)
    city = models.CharField(max_length=80, blank=True)
    fuel_card = models.BooleanField(default=False)  # платила топливная карта компании: только литры
    reefer = models.BooleanField(default=False)  # заправлен рефрижератор, а не тягач
    expense = models.ForeignKey(
        "finance.Expense", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )  # создаётся при переносе в учёт
    position = models.PositiveSmallIntegerField(default=0)
    # строка из листа: откуда (документ и путь в прочитанном JSON), что прочитал Gemini (не
    # меняется правкой водителя), причины сомнения, правил ли водитель
    source = models.CharField(max_length=8, choices=SOURCES, default=MANUAL)
    source_doc = models.ForeignKey(
        "ocr.ScannedDocument", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    source_path = models.CharField(max_length=120, blank=True)
    read_value = models.JSONField(default=dict, blank=True)
    flags = models.JSONField(default=list, blank=True)
    driver_edited = models.BooleanField(default=False)
    driver_confirmed = models.BooleanField(default=False)  # водитель сверил с листом: «Верно»

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(source__in=["manual", "sheet", "perdiem"]),
                name="reportline_source_valid",
            ),
            models.CheckConstraint(condition=Q(amount__gte=0), name="reportline_amount_gte_0"),
            models.CheckConstraint(
                condition=Q(kind__in=["expense", "fuel"]), name="reportline_kind_valid"
            ),
        ]


class ReportCashEntry(TenantModel):
    """Решение по деньгам отчёта: чем объяснена разница (офис или найденный системой обмен) и куда
    ушёл остаток при приёмке - в следующий рейс (carry) или в кассу (desk)."""

    EXPENSE, EXCHANGE, HANDOVER = "expense", "exchange", "handover"
    SHORTAGE, OWN, TRANSFER = "shortage", "own", "transfer"
    CARRY, DESK = "carry", "desk"
    KINDS = [
        (EXPENSE, "Расход без чека"), (EXCHANGE, "Обмен валюты"), (HANDOVER, "Сдано в кассу"),
        (SHORTAGE, "Недостача водителя"), (OWN, "Водитель доплатил своими"),
        (TRANSFER, "Перевод водителю"), (CARRY, "На следующий рейс"), (DESK, "Остаток в кассу"),
    ]  # fmt: skip

    report = models.ForeignKey(TripReport, on_delete=models.CASCADE, related_name="cash_entries")
    kind = models.CharField(max_length=8, choices=KINDS)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.ForeignKey("core.HandbookValue", on_delete=models.PROTECT, related_name="+")
    # только у обмена: сколько и какой валюты водитель получил взамен
    to_amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    to_currency = models.ForeignKey(
        "core.HandbookValue", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # только у «расхода без чека»: созданная строка отчёта
    line = models.OneToOneField(
        ReportLine, null=True, blank=True, on_delete=models.CASCADE, related_name="cash_entry"
    )
    auto = models.BooleanField(default=False)  # нашла система при сдаче отчёта
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="reportcash_amount_gt_0"),
            models.CheckConstraint(
                condition=(
                    Q(kind="exchange", to_amount__gt=0, to_currency__isnull=False)
                    | (~Q(kind="exchange") & Q(to_amount__isnull=True, to_currency__isnull=True))
                ),
                name="reportcash_exchange_pair",
            ),
            models.UniqueConstraint(
                fields=["company", "report", "currency", "kind"],
                condition=Q(kind__in=["carry", "desk"]), name="reportcash_left_once",
            ),
        ]


class ReportMove(TenantModel):
    """Деньги рейса, кроме расходов: выдали наличными, перевели на карту водителя, обмен, остаток
    прошлого рейса. Карта - личная карта водителя: перевод на неё - такой же приход, как наличные."""

    CASH, TRANSFER, EXCHANGE, CARRY = "cash", "transfer", "exchange", "carry"
    KINDS = [
        (CASH, "Наличные"), (TRANSFER, "Перевод на карту"), (EXCHANGE, "Обмен валюты"),
        (CARRY, "С прошлого рейса"),
    ]  # fmt: skip
    MANUAL, SHEET, SYSTEM = "manual", "sheet", "system"
    SOURCES = [(MANUAL, "Вручную"), (SHEET, "Из отчётного листа"), (SYSTEM, "Система")]

    report = models.ForeignKey(TripReport, on_delete=models.CASCADE, related_name="moves")
    kind = models.CharField(max_length=8, choices=KINDS)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.ForeignKey("core.HandbookValue", on_delete=models.PROTECT, related_name="+")
    # только у обмена: сколько и какой валюты водитель получил взамен
    to_amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    to_currency = models.ForeignKey(
        "core.HandbookValue", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    on = models.DateField()
    note = models.CharField(max_length=255, blank=True)
    source = models.CharField(max_length=8, choices=SOURCES, default=MANUAL)
    source_doc = models.ForeignKey(
        "ocr.ScannedDocument", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    source_path = models.CharField(max_length=120, blank=True)
    unsure = models.BooleanField(default=False)  # валюта на листе не указана, взята по умолчанию
    # только у остатка прошлого рейса: решение офиса, из которого он пришёл
    entry = models.OneToOneField(
        ReportCashEntry, null=True, blank=True, on_delete=models.CASCADE, related_name="move"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["on", "id"]
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="reportmove_amount_gt_0"),
            models.CheckConstraint(
                condition=(
                    Q(kind="exchange", to_amount__gt=0, to_currency__isnull=False)
                    | (~Q(kind="exchange") & Q(to_amount__isnull=True, to_currency__isnull=True))
                ),
                name="reportmove_exchange_pair",
            ),
        ]


def default_countries() -> list[dict]:
    """Страны рейсов и суточные в них: {code, name, amount, currency}; 0 - суточных нет."""
    return [
        {"code": code, "name": name, "amount": "0", "currency": currency}
        for code, name, currency in (
            ("KZ", "Казахстан", "KZT"), ("RU", "Россия", "RUB"), ("BY", "Беларусь", "BYN"),
            ("CN", "Китай", "CNY"), ("EU", "Европа", "EUR"),
        )
    ]  # fmt: skip


def default_main_expenses() -> list[str]:
    return [
        "Стоянка", "Платная дорога", "Душ, стирка", "Штраф, ГАИ", "Транспортная инспекция",
        "Гостиница",
    ]  # fmt: skip


class ReportingSettings(TenantModel):
    """Настройки отчётности компании (одна запись): срок сдачи отчёта и веса рейтинга водителей."""

    report_due_days = models.PositiveSmallIntegerField(default=3, help_text="Дней после рейса")
    weight_on_time = models.PositiveSmallIntegerField(default=50)
    weight_clean = models.PositiveSmallIntegerField(default=50)
    # отчёт без замечаний сверки принимается и переносится в учёт сам
    auto_accept = models.BooleanField(default=False)
    # напоминания: водителю (на следующий день и за день до срока), офису - когда срок вышел
    remind_driver = models.BooleanField(default=True)
    notify_office_overdue = models.BooleanField(default=True)
    # просроченный отчёт запрещает «Выехал» в новый рейс (иначе - только предупреждение)
    block_departure = models.BooleanField(default=False)
    # начисленная зарплата водителя входит в расходы и прибыль рейса
    salary_in_trip = models.BooleanField(default=True)
    # страны рейсов с нормой суточных и основные расходы (кнопки быстрого ввода у водителя)
    countries = models.JSONField(default=default_countries, blank=True)
    main_expenses = models.JSONField(default=default_main_expenses, blank=True)
    # набор полей формы по умолчанию создан (после этого форму можно очистить полностью)
    form_seeded = models.BooleanField(default=False)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["company"], name="reportingsettings_one")]


class DriverRate(TenantModel):
    """Ставки водителя для расчёта зарплаты за закрытые рейсы: за километр, за день, за рейс.
    Действуют с месяца since до следующей записи: новая ставка прошлые месяцы не пересчитывает."""

    ALWAYS = datetime.date(2000, 1, 1)  # первая ставка водителя: действует на все прошлые месяцы

    driver = models.ForeignKey("drivers.Driver", on_delete=models.CASCADE, related_name="+")
    per_km = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    per_day = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    per_trip = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    currency = models.ForeignKey("core.HandbookValue", on_delete=models.PROTECT, related_name="+")
    since = models.DateField(default=ALWAYS)  # первое число месяца

    class Meta:
        ordering = ["driver_id", "since"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "driver", "since"], name="driverrate_driver_since"
            ),
            models.CheckConstraint(condition=Q(since__day=1), name="driverrate_since_month"),
            models.CheckConstraint(
                condition=Q(per_km__gte=0, per_day__gte=0, per_trip__gte=0),
                name="driverrate_gte_0",
            ),
        ]

    def __str__(self):
        return f"Ставка: {self.driver.full_name}"


class DriverAdvance(TenantModel):
    """Деньги, выданные водителю. В счёт зарплаты - вычитаются из начисленного за месяц. На рейс -
    приход его отчёта вместе с наличными: из зарплаты не вычитаются, остаток сдаётся с отчётом.
    Это расчёты с водителем, а не расход: в расходы деньги попадают отдельно."""

    SALARY, TRIP = "salary", "trip"
    PURPOSES = [(SALARY, "В счёт зарплаты"), (TRIP, "На рейс")]

    purpose = models.CharField(max_length=6, choices=PURPOSES, default=SALARY)
    driver = models.ForeignKey("drivers.Driver", on_delete=models.PROTECT, related_name="+")
    trip = models.ForeignKey(
        "forwarding.Trip", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.ForeignKey("core.HandbookValue", on_delete=models.PROTECT, related_name="+")
    given_on = models.DateField()
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-given_on", "-id"]
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="driveradvance_amount_gt_0"),
            models.CheckConstraint(
                condition=Q(purpose__in=["salary", "trip"]), name="driveradvance_purpose_valid"
            ),
        ]

    def __str__(self):
        return f"{self.get_purpose_display()}: {self.driver.full_name}, {self.amount} {self.currency.code}"


class DriverPayout(TenantModel):
    """Выплата зарплаты за месяц: одна на водителя и месяц, со снимком ставки, по которой
    считали. Что не выплачено или выплачено сверх, переходит в следующий месяц."""

    driver = models.ForeignKey("drivers.Driver", on_delete=models.PROTECT, related_name="+")
    month = models.DateField()  # первое число месяца
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    calculated = models.DecimalField(max_digits=14, decimal_places=2)  # «к выплате» в тот момент
    per_km = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    per_day = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    per_trip = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    currency = models.ForeignKey("core.HandbookValue", on_delete=models.PROTECT, related_name="+")
    paid_on = models.DateField()
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-month", "-id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "driver", "month"], name="driverpayout_driver_month"
            ),
            models.CheckConstraint(
                condition=Q(amount__gt=0, month__day=1), name="driverpayout_valid"
            ),
        ]
