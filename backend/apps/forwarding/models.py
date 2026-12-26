from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models, transaction
from django.db.models import Q

from apps.core.files import company_files
from apps.core.models import SoftDeleteModel, TenantModel
from apps.core.phone import normalize_phone


def party_document_path(instance, filename: str) -> str:
    """Файл документа контрагента: случайное имя в каталоге компании (имя файла - в file_name)."""
    import uuid
    from pathlib import PurePath

    suffix = PurePath(filename).suffix.lower()[:10]
    return f"party_docs/{instance.company_id}/{uuid.uuid4().hex}{suffix}"


class PartyBase(TenantModel, SoftDeleteModel):
    """Общее для клиента и перевозчика. БИН/ИИН и заметки - персональные данные ИП: в аудит
    их значения не пишутся (audit_masked_fields)."""

    ACTIVE = "active"
    INACTIVE = "inactive"
    STATUSES = [(ACTIVE, "Активен"), (INACTIVE, "Неактивен")]
    LANGUAGES = [("ru", "Русский"), ("kk", "Қазақша"), ("en", "English")]
    MAIN_CODES = [
        ("bin_iin", "БИН / ИИН"),
        ("inn", "ИНН"),
        ("rnn", "РНН"),
        ("vat_number", "НДС / VAT"),
        ("vat_payer_code", "Код НДС плательщика"),
        ("okpo", "ОКПО"),
        ("kpp", "КПП"),
        ("ogrn", "ОГРН"),
    ]

    audit_masked_fields = ("bin_iin", "notes", "iban", "inn", "rnn", "vat_number", "invoice_email")

    name = models.CharField(max_length=255)
    bin_iin = models.CharField(max_length=12, blank=True)
    status = models.CharField(max_length=16, choices=STATUSES, default=ACTIVE)
    notes = models.TextField(blank=True)
    address = models.CharField(max_length=500, blank=True)
    bank = models.CharField(max_length=255, blank=True)
    iban = models.CharField(max_length=34, blank=True)
    # --- блок C паритета: название, коды, условия работы ---
    full_name = models.CharField("Полное название", max_length=255, blank=True)
    working_name = models.CharField("Рабочее название", max_length=255, blank=True)
    activity = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника activity_kind",
    )
    notify_language = models.CharField(
        "Язык уведомлений", max_length=2, choices=LANGUAGES, default="ru"
    )
    managers = models.ManyToManyField(
        settings.AUTH_USER_MODEL, blank=True, related_name="+", verbose_name="Ответственные"
    )
    # регистрационные коды; БИН/ИИН - bin_iin (уникален в компании), прочие - справочная запись
    inn = models.CharField("ИНН", max_length=16, blank=True)
    rnn = models.CharField("РНН", max_length=16, blank=True)
    vat_number = models.CharField("НДС / VAT", max_length=32, blank=True)
    vat_payer_code = models.CharField("Код НДС плательщика", max_length=32, blank=True)
    okpo = models.CharField("ОКПО", max_length=16, blank=True)
    kpp = models.CharField("КПП", max_length=16, blank=True)
    ogrn = models.CharField("ОГРН", max_length=20, blank=True)
    main_code = models.CharField(
        "Основной код в документах", max_length=16, choices=MAIN_CODES, default="bin_iin"
    )
    # условия работы
    payment_delay_days = models.PositiveIntegerField("Отсрочка, дн.", null=True, blank=True)
    payment_delay_condition = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника payment_delay_condition",
    )
    payment_terms = models.CharField("Условия оплаты", max_length=500, blank=True)
    invoice_email = models.EmailField("Email для счетов", blank=True)
    work_allowed = models.BooleanField("Работа разрешена", default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True

    def main_code_value(self) -> str:
        """Значение выбранного «основного кода в документах» (пусто - берётся БИН/ИИН)."""
        return getattr(self, self.main_code, "") or self.bin_iin

    def __str__(self):
        return self.name

    def trash_subtitle(self) -> str:
        return self.bin_iin


class Client(PartyBase):
    type = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника client_type",
    )
    credit_limit = models.DecimalField(
        max_digits=14, decimal_places=2, default=0, validators=[MinValueValidator(0)]
    )

    class Meta:
        indexes = [models.Index(fields=["company", "name"], name="client_company_name_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "bin_iin"],
                condition=Q(deleted_at__isnull=True) & ~Q(bin_iin=""),
                name="client_company_bin_uniq",
            ),
            models.CheckConstraint(condition=Q(credit_limit__gte=0), name="client_credit_gte_0"),
        ]


class Carrier(PartyBase):
    type = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника carrier_type",
    )
    rating = models.DecimalField(
        max_digits=2,
        decimal_places=1,
        null=True,
        blank=True,
        validators=[MinValueValidator(0), MaxValueValidator(5)],
    )
    credit_limit = models.DecimalField(
        max_digits=14, decimal_places=2, default=0, validators=[MinValueValidator(0)]
    )
    geography = models.ManyToManyField(
        "core.HandbookValue",
        blank=True,
        related_name="+",
        verbose_name="География работы",
        help_text="Значения справочника work_region",
    )
    permits = models.ManyToManyField(
        "core.HandbookValue",
        blank=True,
        related_name="+",
        verbose_name="Допуски",
        help_text="Значения справочника carrier_permit",
    )

    class Meta:
        indexes = [models.Index(fields=["company", "name"], name="carrier_company_name_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "bin_iin"],
                condition=Q(deleted_at__isnull=True) & ~Q(bin_iin=""),
                name="carrier_company_bin_uniq",
            ),
            models.CheckConstraint(
                condition=Q(rating__isnull=True) | (Q(rating__gte=0) & Q(rating__lte=5)),
                name="carrier_rating_0_5",
            ),
            models.CheckConstraint(condition=Q(credit_limit__gte=0), name="carrier_credit_gte_0"),
        ]


class BankAccount(TenantModel):
    """Банковский счёт клиента, перевозчика или нашего юрлица (ровно одного владельца).

    Единственный источник банковских реквизитов. Столбцы bank/iban владельца - зеркало счёта по
    умолчанию (пишет только apps.forwarding.requisites); они остаются для прежних читателей API
    и документов. IBAN в аудит не пишется (audit_masked_fields)."""

    audit_masked_fields = ("iban", "transit_account", "corr_account")

    client = models.ForeignKey(
        "forwarding.Client",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="accounts",
    )
    carrier = models.ForeignKey(
        "forwarding.Carrier",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="accounts",
    )
    legal_entity = models.ForeignKey(
        "core.LegalEntity",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="accounts",
    )
    bank = models.CharField(max_length=255, blank=True)
    bic = models.CharField("БИК/SWIFT", max_length=16, blank=True)
    iban = models.CharField(max_length=34, blank=True)
    kbe = models.CharField("Кбе", max_length=4, blank=True)
    currency = models.CharField("Код валюты", max_length=3, blank=True)
    is_default = models.BooleanField(default=False)
    note = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # блок C паритета: банк из справочника, транзитный и корреспондентский счета, SWIFT
    bank_ref = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника bank (bank - его название)",
    )
    swift = models.CharField("SWIFT", max_length=16, blank=True)
    transit_account = models.CharField("Транзитный счёт", max_length=34, blank=True)
    corr_account = models.CharField("Корр. счёт", max_length=34, blank=True)
    correspondent_bank = models.CharField("Банк-корреспондент", max_length=255, blank=True)
    # основной счёт в своей валюте: подставляется в документы, выставленные в этой валюте
    is_currency_default = models.BooleanField(default=False)

    OWNER_FIELDS = ("client", "carrier", "legal_entity")

    class Meta:
        ordering = ["-is_default", "id"]
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(client__isnull=False, carrier__isnull=True, legal_entity__isnull=True)
                    | Q(client__isnull=True, carrier__isnull=False, legal_entity__isnull=True)
                    | Q(client__isnull=True, carrier__isnull=True, legal_entity__isnull=False)
                ),
                name="bankaccount_exactly_one_owner",
            ),
            models.UniqueConstraint(
                fields=["client"],
                condition=Q(is_default=True, client__isnull=False),
                name="bankaccount_client_one_default",
            ),
            models.UniqueConstraint(
                fields=["carrier"],
                condition=Q(is_default=True, carrier__isnull=False),
                name="bankaccount_carrier_one_default",
            ),
            models.UniqueConstraint(
                fields=["legal_entity"],
                condition=Q(is_default=True, legal_entity__isnull=False),
                name="bankaccount_entity_one_default",
            ),
            models.UniqueConstraint(
                fields=["client", "currency"],
                condition=Q(is_currency_default=True, client__isnull=False),
                name="bankaccount_client_currency_default",
            ),
            models.UniqueConstraint(
                fields=["carrier", "currency"],
                condition=Q(is_currency_default=True, carrier__isnull=False),
                name="bankaccount_carrier_currency_default",
            ),
            models.UniqueConstraint(
                fields=["legal_entity", "currency"],
                condition=Q(is_currency_default=True, legal_entity__isnull=False),
                name="bankaccount_entity_currency_default",
            ),
        ]

    def __str__(self):
        return f"{self.bank} {self.iban}".strip()

    @property
    def owner(self):
        return self.client or self.carrier or self.legal_entity


class Contract(TenantModel, SoftDeleteModel):
    """Договор с клиентом или перевозчиком (ровно одна сторона).

    Единственный источник договоров. Order.contract_number остаётся текстом для прежних заказов и
    заполняется из выбранного договора. Файл договора по шаблону - Contract.document."""

    KINDS = [("main", "Основной"), ("supplement", "Дополнительное соглашение"), ("other", "Прочее")]
    MANUAL = "manual"
    IMPORTED = "imported"
    SOURCES = [(MANUAL, "Введён вручную"), (IMPORTED, "Перенесён из прежних данных")]

    client = models.ForeignKey(
        "forwarding.Client",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="contracts",
    )
    carrier = models.ForeignKey(
        "forwarding.Carrier",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="contracts",
    )
    kind = models.CharField(max_length=16, choices=KINDS, default="main")
    number = models.CharField(max_length=64)
    date = models.DateField()
    valid_until = models.DateField(null=True, blank=True, help_text="Пусто - бессрочно")
    title = models.CharField(max_length=255, blank=True)
    comment = models.TextField(blank=True)
    source = models.CharField(max_length=16, choices=SOURCES, default=MANUAL)
    # выданный по шаблону файл договора (вид contract); сам файл остаётся в журнале документов
    document = models.ForeignKey(
        "documents.IssuedDocument",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="contracts",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    # блок C паритета: документ контрагента (вид, шаблон или файл, статус, валюта, основной)
    doc_type = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника party_document_kind",
    )
    status = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника document_status",
    )
    template = models.ForeignKey(
        "documents.DocumentTemplate",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    file = models.FileField(
        upload_to=party_document_path, storage=company_files, blank=True, max_length=255
    )
    file_name = models.CharField(max_length=255, blank=True)
    currency = models.CharField("Валюта документа", max_length=3, blank=True)
    is_default = models.BooleanField("По умолчанию", default=False)
    # документ заказа (вкладка «Документы» заказа): тот же документ контрагента, привязанный к заказу;
    # в реестре договоров стороны и в выборе договора заказа не участвует
    order = models.ForeignKey(
        "forwarding.Order",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="documents",
    )

    class Meta:
        ordering = ["-date", "-id"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(client__isnull=False) & Q(carrier__isnull=True))
                | (Q(client__isnull=True) & Q(carrier__isnull=False)),
                name="contract_exactly_one_party",
            ),
            models.UniqueConstraint(
                fields=["client"],
                condition=Q(is_default=True, deleted_at__isnull=True, client__isnull=False),
                name="contract_client_one_default",
            ),
            models.UniqueConstraint(
                fields=["carrier"],
                condition=Q(is_default=True, deleted_at__isnull=True, carrier__isnull=False),
                name="contract_carrier_one_default",
            ),
            models.UniqueConstraint(
                fields=["company", "client", "number"],
                condition=Q(deleted_at__isnull=True, client__isnull=False) & ~Q(number=""),
                name="contract_client_number_uniq",
            ),
            models.UniqueConstraint(
                fields=["company", "carrier", "number"],
                condition=Q(deleted_at__isnull=True, carrier__isnull=False) & ~Q(number=""),
                name="contract_carrier_number_uniq",
            ),
        ]

    def __str__(self):
        return f"{self.number} от {self.date:%d.%m.%Y}"

    def trash_subtitle(self) -> str:
        party = self.client or self.carrier
        return party.name if party is not None else ""

    def purge_related(self) -> None:
        """Безвозвратное удаление: вместе с договором уходит его файл."""
        if self.file:
            self.file.storage.delete(self.file.name)

    def delete(self, using=None, keep_parents=False):
        """Документ заказа уходит в корзину вместе с выданным по нему документом."""
        super().delete(using=using, keep_parents=keep_parents)
        if self.order_id is not None and self.document_id is not None:
            self.document.delete()

    def restore(self):
        super().restore()
        if self.order_id is not None and self.document_id is not None:
            type(self.document).all_objects.filter(pk=self.document_id).update(deleted_at=None)

    def restore_blocker(self) -> str | None:
        """Договор нельзя вернуть, пока удалён его клиент или перевозчик."""
        party = self.client or self.carrier
        if party is None:
            return None
        if type(party).all_objects.filter(pk=party.pk, deleted_at__isnull=False).exists():
            return (
                "Нельзя восстановить договор: его контрагент удалён. "
                "Сначала восстановите контрагента"
            )
        return None


class Contact(TenantModel):
    """Контакт клиента или перевозчика (ровно одного). Не удаляется мягко: следует за родителем."""

    client = models.ForeignKey(
        Client, null=True, blank=True, on_delete=models.CASCADE, related_name="contacts"
    )
    carrier = models.ForeignKey(
        Carrier, null=True, blank=True, on_delete=models.CASCADE, related_name="contacts"
    )
    name = models.CharField(max_length=255)
    position = models.CharField(max_length=255, blank=True)
    phone = models.CharField(max_length=32, blank=True)
    email = models.EmailField(blank=True)
    # блок C паритета: ФИО для документов, основной контакт, подписант (в договоры и акты)
    document_name = models.CharField("ФИО для документов", max_length=255, blank=True)
    comment = models.TextField(blank=True)
    is_primary = models.BooleanField("Основной контакт", default=False)
    is_signer = models.BooleanField("Подписант", default=False)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(client__isnull=False) & Q(carrier__isnull=True))
                | (Q(client__isnull=True) & Q(carrier__isnull=False)),
                name="contact_exactly_one_parent",
            ),
            models.UniqueConstraint(
                fields=["client"],
                condition=Q(is_primary=True, client__isnull=False),
                name="contact_client_one_primary",
            ),
            models.UniqueConstraint(
                fields=["carrier"],
                condition=Q(is_primary=True, carrier__isnull=False),
                name="contact_carrier_one_primary",
            ),
            models.UniqueConstraint(
                fields=["client"],
                condition=Q(is_signer=True, client__isnull=False),
                name="contact_client_one_signer",
            ),
            models.UniqueConstraint(
                fields=["carrier"],
                condition=Q(is_signer=True, carrier__isnull=False),
                name="contact_carrier_one_signer",
            ),
        ]

    def __str__(self):
        return self.name

    def normalize(self):
        """Телефон приводится к +7XXXXXXXXXX, если разбирается, иначе остаётся как введён."""
        phone = (self.phone or "").strip()
        try:
            self.phone = normalize_phone(phone) if phone else ""
        except ValueError:
            self.phone = phone
        self.email = (self.email or "").strip().lower()

    def _siblings(self):
        parent = (
            {"client_id": self.client_id} if self.client_id else {"carrier_id": self.carrier_id}
        )
        return Contact.objects.filter(**parent).exclude(pk=self.pk)

    def save(self, *args, **kwargs):
        """Основной контакт и подписант у стороны один: новый снимает признак с прежнего.
        Первый контакт стороны становится основным."""
        self.normalize()
        with transaction.atomic():
            siblings = self._siblings()
            if self._state.adding and not siblings.exists():
                self.is_primary = True
            for flag in ("is_primary", "is_signer"):
                if getattr(self, flag):  # до записи: условная уникальность
                    siblings.filter(**{flag: True}).update(**{flag: False})
            super().save(*args, **kwargs)


class CarrierVehicle(TenantModel):
    """Транспортное средство стороннего перевозчика (справочная запись карточки перевозчика,
    не наша техника из fleet): номер, тип, группа, грузоподъёмность, водитель."""

    carrier = models.ForeignKey(Carrier, on_delete=models.CASCADE, related_name="vehicles")
    plate = models.CharField("Гос. номер", max_length=32)
    vehicle_type = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника transport_type",
    )
    transport_group = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника transport_group",
    )
    capacity_t = models.DecimalField(
        "Грузоподъёмность, т",
        max_digits=7,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(0)],
    )
    volume_m3 = models.DecimalField(
        "Объём, м3",
        max_digits=8,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(0)],
    )
    driver_name = models.CharField("ФИО водителя", max_length=255, blank=True)
    driver_phone = models.CharField("Телефон водителя", max_length=32, blank=True)
    note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    audit_masked_fields = ("driver_phone",)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.plate

    def save(self, *args, **kwargs):
        self.plate = " ".join((self.plate or "").upper().split())
        phone = (self.driver_phone or "").strip()
        try:
            self.driver_phone = normalize_phone(phone) if phone else ""
        except ValueError:
            self.driver_phone = phone
        super().save(*args, **kwargs)


class ContactChannel(TenantModel):
    """Дополнительный способ связи контакта: телефон, email, адрес или ссылка."""

    PHONE, EMAIL, ADDRESS, LINK = "phone", "email", "address", "link"
    KINDS = [(PHONE, "Телефон"), (EMAIL, "Email"), (ADDRESS, "Адрес"), (LINK, "Ссылка")]

    contact = models.ForeignKey(Contact, on_delete=models.CASCADE, related_name="channels")
    kind = models.CharField(max_length=8, choices=KINDS, default=PHONE)
    value = models.CharField(max_length=500)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.kind}: {self.value}"


class PartyAddress(TenantModel):
    """Адрес клиента или перевозчика (ровно одного): склад погрузки/выгрузки, юридический,
    почтовый. Заводится вручную или кнопкой «Сохранить адрес» из точки маршрута груза."""

    LOAD = "load"
    UNLOAD = "unload"
    LEGAL = "legal"
    POSTAL = "postal"
    KINDS = [
        (LOAD, "Погрузка"),
        (UNLOAD, "Выгрузка"),
        (LEGAL, "Юридический"),
        (POSTAL, "Почтовый"),
    ]

    client = models.ForeignKey(
        Client, null=True, blank=True, on_delete=models.CASCADE, related_name="addresses"
    )
    carrier = models.ForeignKey(
        Carrier, null=True, blank=True, on_delete=models.CASCADE, related_name="addresses"
    )
    kind = models.CharField(max_length=8, choices=KINDS, default=LOAD)
    place = models.CharField("Место / компания", max_length=255, blank=True)
    country = models.ForeignKey(
        "core.HandbookValue",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        help_text="Значение справочника country",
    )
    city = models.CharField(max_length=255, blank=True)
    street = models.CharField(max_length=255, blank=True)
    postal_code = models.CharField(max_length=16, blank=True)
    lat = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    lng = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    contact = models.CharField(max_length=255, blank=True)
    note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # блок C паритета: связь с этим адресом
    phone = models.CharField(max_length=32, blank=True)
    fax = models.CharField("Факс", max_length=32, blank=True)
    email = models.EmailField(blank=True)
    website = models.CharField("Сайт", max_length=255, blank=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(client__isnull=False) & Q(carrier__isnull=True))
                | (Q(client__isnull=True) & Q(carrier__isnull=False)),
                name="partyaddress_exactly_one_parent",
            ),
        ]

    def __str__(self):
        return ", ".join(x for x in (self.place, self.city, self.street) if x)


# Заказы и грузы живут в подпакетах; импорт нужен, чтобы Django нашёл модели приложения.
from .consignments.models import (  # noqa: E402,F401
    Consignment,
    ConsignmentBox,
    ConsignmentPoint,
    ConsignmentStop,
)
from .finance_lines.models import OrderService, ServiceTemplate  # noqa: E402,F401
from .orders.models import Order, OrderStatusHistory  # noqa: E402,F401
from .tracking.models import CargoTransfer, ConsignmentEvent  # noqa: E402,F401
from .trips.models import Trip, TripConsignment  # noqa: E402,F401
