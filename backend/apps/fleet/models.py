"""Автопарк (модуль fleet): техника, её документы и страховки.

Модуль независим от forwarding и drivers. Назначение техники на рейс - необязательная ссылка
``Trip.vehicle`` (подзадача 2.3); прежнее текстовое поле ``Trip.vehicle_plate`` сохраняется.
Деньги (стоимость обслуживания, страховые премии) в этой подзадаче не хранятся: затраты по
технике позже идут через Expense/ExpenseAllocation (G1), параллельной финансовой системы нет.
"""

from django.db import models
from django.db.models import Q

from apps.core.models import SoftDeleteModel, TenantModel


class Vehicle(TenantModel, SoftDeleteModel):
    TRACTOR = "tractor"
    TRAILER = "trailer"
    TRUCK = "truck"
    OTHER = "other"
    KINDS = [
        (TRACTOR, "Тягач"),
        (TRAILER, "Полуприцеп/прицеп"),
        (TRUCK, "Грузовик"),
        (OTHER, "Другое"),
    ]
    ACTIVE = "active"
    REPAIR = "repair"
    INACTIVE = "inactive"
    STATUSES = [(ACTIVE, "В работе"), (REPAIR, "В ремонте"), (INACTIVE, "Выведен")]

    audit_masked_fields = ("vin", "notes")

    kind = models.CharField(max_length=16, choices=KINDS, default=TRUCK)
    plate = models.CharField(max_length=32)
    vin = models.CharField(max_length=32, blank=True)
    make = models.CharField(max_length=100, blank=True)
    model = models.CharField(max_length=100, blank=True)
    year = models.PositiveSmallIntegerField(null=True, blank=True)
    body_type = models.CharField(max_length=64, blank=True)
    capacity_kg = models.PositiveIntegerField(null=True, blank=True)
    volume_m3 = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=16, choices=STATUSES, default=ACTIVE)
    # «Сверять пробег по GPS»: только показывает расхождение, официальный пробег не меняет.
    # Независимо от подключения GPS для отслеживания местоположения.
    gps_check = models.BooleanField(default=False)
    # Начальный пробег при подключении техники к системе: отдельное значение, не запись истории.
    # Официальный пробег затем формируется только показаниями рейсов (выезд и завершение).
    initial_odometer_km = models.PositiveIntegerField(null=True, blank=True)
    # холодильная установка (рефрижераторный прицеп или грузовик): по ней ведутся моточасы
    has_refrigerator = models.BooleanField(default=False)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["company", "plate"], name="vehicle_company_plate_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "plate"],
                condition=Q(deleted_at__isnull=True),
                name="vehicle_company_plate_uniq",
            ),
            models.CheckConstraint(
                condition=Q(kind__in=["tractor", "trailer", "truck", "other"]),
                name="vehicle_kind_valid",
            ),
            models.CheckConstraint(
                condition=Q(status__in=["active", "repair", "inactive"]),
                name="vehicle_status_valid",
            ),
        ]

    def __str__(self):
        return self.plate


class _Dated(TenantModel):
    """Общее для документов и страховок техники: срок действия не раньше даты выдачи."""

    class Meta:
        abstract = True

    @staticmethod
    def dates_constraint(name):
        return models.CheckConstraint(
            condition=Q(starts_at__isnull=True)
            | Q(expires_at__isnull=True)
            | Q(expires_at__gte=models.F("starts_at")),
            name=name,
        )


class VehicleDocument(_Dated):
    REGISTRATION = "registration"
    INSPECTION = "inspection"
    PERMIT = "permit"
    OTHER = "other"
    KINDS = [
        (REGISTRATION, "Техпаспорт"),
        (INSPECTION, "Техосмотр"),
        (PERMIT, "Разрешение"),
        (OTHER, "Другое"),
    ]

    audit_masked_fields = ("number", "notes", "issued_by", "extra")

    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="documents")
    # тип настраивает компания (core.DocumentType); kind - прежнее значение старых записей
    doc_type = models.ForeignKey(
        "core.DocumentType", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    issued_by = models.CharField(max_length=255, blank=True)
    extra = models.JSONField(default=dict, blank=True)  # дополнительные текстовые поля типа
    kind = models.CharField(max_length=16, choices=KINDS, default=OTHER)
    number = models.CharField(max_length=64, blank=True)
    starts_at = models.DateField(null=True, blank=True)
    expires_at = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["company", "vehicle"], name="vehdoc_company_vehicle_idx")]
        constraints = [
            _Dated.dates_constraint("vehdoc_expires_after_start"),
            models.CheckConstraint(
                condition=Q(kind__in=["registration", "inspection", "permit", "other"]),
                name="vehdoc_kind_valid",
            ),
        ]


class Insurance(_Dated):
    OSAGO = "osago"
    KASKO = "kasko"
    CARGO = "cargo"
    OTHER = "other"
    KINDS = [
        (OSAGO, "ОСАГО"),
        (KASKO, "КАСКО"),
        (CARGO, "Страхование груза"),
        (OTHER, "Другое"),
    ]

    audit_masked_fields = ("policy_number", "notes")

    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="insurances")
    kind = models.CharField(max_length=16, choices=KINDS, default=OSAGO)
    policy_number = models.CharField(max_length=64, blank=True)
    insurer = models.CharField(max_length=255, blank=True)
    starts_at = models.DateField(null=True, blank=True)
    expires_at = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)
    # стоимость полиса - расход Finance (fleet.costs): вычитается целиком в месяц оплаты
    expense = models.ForeignKey(
        "finance.Expense", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["company", "vehicle"], name="insur_company_vehicle_idx")]
        constraints = [
            _Dated.dates_constraint("insur_expires_after_start"),
            models.CheckConstraint(
                condition=Q(kind__in=["osago", "kasko", "cargo", "other"]),
                name="insur_kind_valid",
            ),
        ]


class MileageReading(TenantModel):
    """ОФИЦИАЛЬНЫЙ пробег единицы техники (тягач и полуприцеп учитываются раздельно).

    Фиксируется только при выезде в рейс (``trip_start``) и после его завершения по отчёту
    водителя (``trip_end``). Пробег, указанный в заправках, обслуживании, страховках и других
    записях, - справочная информация и сюда не попадает. GPS показания не создаёт и не меняет.
    Произвольных ручных записей нет; начальный пробег - ``Vehicle.initial_odometer_km``.
    Показания не убывают во времени.
    """

    TRIP_START = "trip_start"
    TRIP_END = "trip_end"
    SOURCES = [(TRIP_START, "Выезд в рейс"), (TRIP_END, "Завершение рейса")]

    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="mileage")
    # рейс-источник; рейс не удаляется физически (корзина), SET_NULL - на случай жёсткой очистки
    trip = models.ForeignKey(
        "forwarding.Trip", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    recorded_at = models.DateTimeField()
    odometer_km = models.PositiveIntegerField()
    source = models.CharField(max_length=10, choices=SOURCES, default=TRIP_START)
    note = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["recorded_at", "id"]
        indexes = [
            models.Index(fields=["company", "vehicle", "recorded_at"], name="mileage_veh_time_idx")
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(source__in=["trip_start", "trip_end"]),
                name="mileage_source_valid",
            ),
            models.UniqueConstraint(
                fields=["trip", "vehicle", "source"],
                condition=Q(trip__isnull=False),
                name="mileage_one_per_trip_vehicle_phase",
            ),
        ]


class EngineHourReading(TenantModel):
    """Показание моточасов холодильной установки единицы техники.

    Как и официальный пробег: фиксируется при выезде в рейс и после его завершения, значения не
    убывают во времени, на (рейс, техника, фаза) одно показание. Часы рейса - разница показаний.
    """

    TRIP_START = "trip_start"
    TRIP_END = "trip_end"
    SOURCES = [(TRIP_START, "Выезд в рейс"), (TRIP_END, "Завершение рейса")]

    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="engine_hours")
    trip = models.ForeignKey(
        "forwarding.Trip", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    recorded_at = models.DateTimeField()
    hours = models.DecimalField(max_digits=9, decimal_places=1)
    source = models.CharField(max_length=10, choices=SOURCES, default=TRIP_START)

    class Meta:
        ordering = ["recorded_at", "id"]
        indexes = [
            models.Index(fields=["company", "vehicle", "recorded_at"], name="eh_veh_time_idx")
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(source__in=["trip_start", "trip_end"]), name="eh_source_valid"
            ),
            models.CheckConstraint(condition=Q(hours__gte=0), name="eh_hours_gte_0"),
            models.UniqueConstraint(
                fields=["trip", "vehicle", "source"],
                condition=Q(trip__isnull=False),
                name="eh_one_per_trip_vehicle_phase",
            ),
        ]


class FleetSettings(TenantModel):
    """Настройки автопарка компании (одна запись на компанию)."""

    # допустимое расхождение официального пробега и GPS, км; больше - предупреждение
    gps_mismatch_km = models.PositiveIntegerField(default=100)
    # критичная неисправность из осмотра не даёт водителю выехать, пока заявка на ремонт не закрыта
    block_on_critical = models.BooleanField(default=False)
    # шины: ресурс по умолчанию для новой шины (км) и доля ресурса (%), с которой предупреждаем
    tire_default_resource_km = models.PositiveIntegerField(default=200000)
    tire_warn_percent = models.PositiveSmallIntegerField(default=90)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["company"], name="fleetsettings_company_uniq"),
        ]


class ServiceRecord(TenantModel):
    """Обслуживание и ремонт: плановое ТО, выполненные работы, замена расходников.

    Деньги здесь НЕ хранятся: стоимость работ и запчастей учитывается только в Finance G1,
    запись лишь ссылается на расход (``expense``). Несколько записей могут ссылаться на один
    расход (например, акт на несколько работ) - сумма живёт в одном месте, двойного учёта нет.
    """

    MAINTENANCE = "maintenance"
    REPAIR = "repair"
    TIRES = "tires"
    OIL = "oil"
    FILTERS = "filters"
    INSPECTION = "inspection"
    OTHER = "other"
    KINDS = [
        (MAINTENANCE, "Плановое ТО"),
        (REPAIR, "Ремонт"),
        (TIRES, "Шины"),
        (OIL, "Масло"),
        (FILTERS, "Фильтры"),
        (INSPECTION, "Осмотр"),
        (OTHER, "Другое"),
    ]
    PLANNED = "planned"
    IN_PROGRESS = "in_progress"
    DONE = "done"
    CANCELLED = "cancelled"
    STATUSES = [
        (PLANNED, "Запланировано"),
        (IN_PROGRESS, "В работе"),
        (DONE, "Выполнено"),
        (CANCELLED, "Отменено"),
    ]

    audit_masked_fields = ("description",)

    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="services")
    kind = models.CharField(max_length=16, choices=KINDS, default=MAINTENANCE)
    status = models.CharField(max_length=16, choices=STATUSES, default=PLANNED)
    title = models.CharField(max_length=255)
    planned_date = models.DateField(null=True, blank=True)
    done_date = models.DateField(null=True, blank=True)
    odometer_km = models.PositiveIntegerField(null=True, blank=True)
    description = models.TextField(blank=True)  # выполненные работы, замененные детали
    # напоминание о следующем таком же обслуживании
    next_due_date = models.DateField(null=True, blank=True)
    next_due_km = models.PositiveIntegerField(null=True, blank=True)
    expense = models.ForeignKey(
        "finance.Expense", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # раздел «Техобслуживание»: регламент, по которому выполнено ТО; категория и исполнитель ремонта
    rule = models.ForeignKey(
        "fleet.MaintenanceRule", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    repair_category = models.ForeignKey(
        "core.HandbookValue", null=True, blank=True, on_delete=models.PROTECT, related_name="+",
        help_text="Значение справочника repair_category",
    )  # fmt: skip
    supplier = models.ForeignKey(
        "fleet.Supplier", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    warranty_until = models.DateField(null=True, blank=True)
    reported_by = models.ForeignKey(
        "drivers.Driver", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )  # водитель, сообщивший о поломке
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["company", "vehicle", "status"], name="service_veh_st_idx")]
        constraints = [
            models.CheckConstraint(
                condition=Q(
                    kind__in=[
                        "maintenance",
                        "repair",
                        "tires",
                        "oil",
                        "filters",
                        "inspection",
                        "other",
                    ]
                ),
                name="service_kind_valid",
            ),
            models.CheckConstraint(
                condition=Q(status__in=["planned", "in_progress", "done", "cancelled"]),
                name="service_status_valid",
            ),
            models.CheckConstraint(
                condition=~Q(status="done") | Q(done_date__isnull=False),
                name="service_done_has_date",
            ),
        ]


class FuelFill(TenantModel):
    """Заправка: литры, дата, пробег. Стоимость - только в Finance G1 (ссылка ``expense``)."""

    DIESEL = "diesel"
    PETROL = "petrol"
    GAS = "gas"
    OTHER = "other"
    FUELS = [(DIESEL, "Дизель"), (PETROL, "Бензин"), (GAS, "Газ"), (OTHER, "Другое")]

    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="fuel_fills")
    filled_at = models.DateTimeField()
    liters = models.DecimalField(max_digits=8, decimal_places=2)
    odometer_km = models.PositiveIntegerField(null=True, blank=True)
    full_tank = models.BooleanField(default=True)
    fuel_type = models.CharField(max_length=8, choices=FUELS, default=DIESEL)
    station = models.CharField(max_length=255, blank=True)
    note = models.CharField(max_length=255, blank=True)
    expense = models.ForeignKey(
        "finance.Expense", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["filled_at", "id"]
        indexes = [
            models.Index(fields=["company", "vehicle", "filled_at"], name="fuel_veh_time_idx")
        ]
        constraints = [
            models.CheckConstraint(condition=Q(liters__gt=0), name="fuel_liters_gt_0"),
            models.CheckConstraint(
                condition=Q(fuel_type__in=["diesel", "petrol", "gas", "other"]),
                name="fuel_type_valid",
            ),
        ]


class Supplier(TenantModel):
    """СТО и поставщики запчастей."""

    STO, PARTS, BOTH = "sto", "parts", "both"
    KINDS = [(STO, "СТО"), (PARTS, "Поставщик запчастей"), (BOTH, "СТО и запчасти")]

    name = models.CharField(max_length=255)
    kind = models.CharField(max_length=8, choices=KINDS, default=STO)
    phone = models.CharField(max_length=64, blank=True)
    address = models.CharField(max_length=255, blank=True)
    note = models.CharField(max_length=255, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["company", "name"], name="supplier_company_name_uniq"),
            models.CheckConstraint(
                condition=Q(kind__in=["sto", "parts", "both"]), name="supplier_kind_valid"
            ),
        ]


class MaintenanceRule(TenantModel):
    """Регламент ТО: «замена масла каждые 20 000 км или 12 месяцев». Для всей техники указанного
    вида (пусто - любая) или для одной машины. Срок считается от последнего выполнения."""

    title = models.CharField(max_length=255)
    vehicle = models.ForeignKey(
        Vehicle, null=True, blank=True, on_delete=models.CASCADE, related_name="+"
    )
    vehicle_kind = models.CharField(
        max_length=16, blank=True, help_text="Вид техники; пусто - любая"
    )
    interval_km = models.PositiveIntegerField(null=True, blank=True)
    interval_days = models.PositiveIntegerField(null=True, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["title", "id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(interval_km__isnull=False) | Q(interval_days__isnull=False),
                name="rule_has_interval",
            ),
        ]


class Part(TenantModel):
    """Номенклатура склада запчастей. Остаток - сумма движений (StockMovement)."""

    name = models.CharField(max_length=255)
    sku = models.CharField(max_length=64, blank=True)
    unit = models.CharField(max_length=16, default="шт")
    min_stock = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    supplier = models.ForeignKey(
        Supplier, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["company", "name"], name="part_company_name_uniq"),
            models.CheckConstraint(condition=Q(min_stock__gte=0), name="part_min_stock_gte_0"),
        ]


class StockMovement(TenantModel):
    """Движение запчасти: приход (+), списание (-), инвентаризация (корректировка)."""

    RECEIPT, WRITEOFF, INVENTORY = "receipt", "writeoff", "inventory"
    KINDS = [(RECEIPT, "Приход"), (WRITEOFF, "Списание"), (INVENTORY, "Инвентаризация")]

    part = models.ForeignKey(Part, on_delete=models.CASCADE, related_name="movements")
    kind = models.CharField(max_length=10, choices=KINDS)
    quantity = models.DecimalField(max_digits=12, decimal_places=2, help_text="Со знаком")
    moved_on = models.DateField()
    service = models.ForeignKey(
        ServiceRecord, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    vehicle = models.ForeignKey(
        Vehicle, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-moved_on", "-id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(kind__in=["receipt", "writeoff", "inventory"]),
                name="stockmovement_kind_valid",
            ),
            models.CheckConstraint(condition=~Q(quantity=0), name="stockmovement_qty_not_zero"),
        ]


class InspectionItem(TenantModel):
    """Пункт чек-листа осмотра: настраивается компанией по виду техники (пусто - для всех)."""

    title = models.CharField(max_length=255)
    vehicle_kind = models.CharField(max_length=16, blank=True, default="")
    is_critical = models.BooleanField(default=False)
    order = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["order", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "title", "vehicle_kind"], name="inspectionitem_uniq"
            ),
        ]


class Inspection(TenantModel):
    """Осмотр техники водителем: перед рейсом или после него."""

    PRE = "pre"
    POST = "post"
    KINDS = [(PRE, "Перед рейсом"), (POST, "После рейса")]
    OK = "ok"
    DEFECTS = "defects"
    STATUSES = [(OK, "Без замечаний"), (DEFECTS, "Есть неисправности")]

    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE, related_name="inspections")
    driver = models.ForeignKey(
        "drivers.Driver", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    trip = models.ForeignKey(
        "forwarding.Trip", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    kind = models.CharField(max_length=8, choices=KINDS, default=PRE)
    status = models.CharField(max_length=8, choices=STATUSES, default=OK)
    odometer_km = models.PositiveIntegerField(null=True, blank=True)
    lat = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    lon = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    note = models.CharField(max_length=500, blank=True)
    client_id = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(kind__in=["pre", "post"]), name="inspection_kind_valid"
            ),
            models.UniqueConstraint(
                fields=["company", "driver", "client_id"],
                condition=~models.Q(client_id=""),
                name="inspection_client_id_uniq",
            ),
        ]


class InspectionResult(TenantModel):
    """Результат по пункту: название и критичность копируются, чтобы история не менялась."""

    inspection = models.ForeignKey(Inspection, on_delete=models.CASCADE, related_name="results")
    item = models.ForeignKey(
        InspectionItem, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    title = models.CharField(max_length=255)
    is_critical = models.BooleanField(default=False)
    ok = models.BooleanField(default=True)
    comment = models.CharField(max_length=500, blank=True)
    repair = models.ForeignKey(
        ServiceRecord, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["id"]


class Photo(TenantModel):
    """Фото к осмотру (дефект, одометр) или к ремонту (акт, детали). Байты лежат во внешнем
    хранилище (file_key) либо, если оно не настроено, в PhotoBlob - отдельно от записи."""

    inspection = models.ForeignKey(
        Inspection, null=True, blank=True, on_delete=models.CASCADE, related_name="photos"
    )
    repair = models.ForeignKey(
        ServiceRecord, null=True, blank=True, on_delete=models.CASCADE, related_name="photos"
    )
    content_type = models.CharField(max_length=32)
    size = models.PositiveIntegerField(default=0)
    original_name = models.CharField(max_length=255, blank=True)
    file_key = models.CharField(max_length=255, blank=True, default="")
    uploaded_by = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(inspection__isnull=False, repair__isnull=True)
                    | Q(inspection__isnull=True, repair__isnull=False)
                ),
                name="photo_one_target",
            ),
        ]


class PhotoBlob(TenantModel):
    photo = models.OneToOneField(Photo, on_delete=models.CASCADE, related_name="blob")
    data = models.BinaryField()


class Tire(TenantModel):
    """Шина: склад, установка на технику, пробег и ресурс в км. Деньги не хранятся.

    Состояние оценивается по пробегу и заметкам (порез, износ): протектор не измеряется."""

    STOCK = "stock"
    MOUNTED = "mounted"
    SCRAPPED = "scrapped"
    STATUSES = [(STOCK, "На складе"), (MOUNTED, "Установлена"), (SCRAPPED, "Списана")]
    SEASONS = [("summer", "Лето"), ("winter", "Зима"), ("all", "Всесезонная")]

    number = models.CharField(max_length=64)
    brand = models.CharField(max_length=64, blank=True)
    model_name = models.CharField(max_length=64, blank=True)
    size = models.CharField(max_length=32, blank=True)
    season = models.CharField(max_length=8, choices=SEASONS, default="all")
    status = models.CharField(max_length=8, choices=STATUSES, default=STOCK)
    vehicle = models.ForeignKey(
        Vehicle, null=True, blank=True, on_delete=models.SET_NULL, related_name="tires"
    )
    position = models.CharField(max_length=16, blank=True, default="")
    mounted_at = models.DateField(null=True, blank=True)
    mounted_km = models.PositiveIntegerField(null=True, blank=True)
    km_before = models.PositiveIntegerField(default=0)  # пробег на прошлых установках
    resource_km = models.PositiveIntegerField(default=200000)  # плановый пробег до замены
    needs_replacement = models.BooleanField(default=False)  # отметка из заметки о состоянии
    note = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["number"]
        constraints = [
            models.UniqueConstraint(fields=["company", "number"], name="tire_company_number_uniq"),
            models.UniqueConstraint(
                fields=["company", "vehicle", "position"],
                condition=Q(status="mounted"),
                name="tire_position_uniq",
            ),
            models.CheckConstraint(
                condition=Q(status__in=["stock", "mounted", "scrapped"]), name="tire_status_valid"
            ),
        ]


class TireEvent(TenantModel):
    """История шины: покупка, установка, снятие, перестановка, заметка о состоянии, списание."""

    ADD, MOUNT, DISMOUNT, MOVE, NOTE, SCRAP = (
        "add", "mount", "dismount", "move", "note", "scrap",
    )  # fmt: skip
    KINDS = [
        (ADD, "Принята"), (MOUNT, "Установлена"), (DISMOUNT, "Снята"),
        (MOVE, "Переставлена"), (NOTE, "Заметка"), (SCRAP, "Списана"),
    ]  # fmt: skip

    tire = models.ForeignKey(Tire, on_delete=models.CASCADE, related_name="events")
    kind = models.CharField(max_length=8, choices=KINDS)
    vehicle = models.ForeignKey(
        Vehicle, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    position = models.CharField(max_length=16, blank=True, default="")
    on_date = models.DateField()
    odometer_km = models.PositiveIntegerField(null=True, blank=True)
    km = models.PositiveIntegerField(null=True, blank=True)  # пробег шины на момент записи
    note = models.CharField(max_length=500, blank=True)
    user = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-on_date", "-id"]
