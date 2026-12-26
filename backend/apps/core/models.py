import datetime

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower
from django.utils import timezone

from . import branding
from .managers import AllObjectsManager, SoftDeleteManager, TenantManager
from .phone import normalize_phone
from .tenancy import NoTenantContext, TenantMismatch, get_current_company_id


def token_clock():
    """Реальные часы, как у simplejwt для iat (не зависят от подмены timezone.now)."""
    return datetime.datetime.now(datetime.UTC)


PLATFORM_OWNER = "owner"
PLATFORM_ADMIN = "admin"
PLATFORM_ROLES = [
    (PLATFORM_OWNER, "Владелец платформы"),
    (PLATFORM_ADMIN, "Администратор платформы"),
]


class UserManager(BaseUserManager):
    use_in_migrations = True

    def create_user(self, email=None, password=None, phone=None, **extra):
        user = self.model(email=email, phone=phone, **extra)
        user.normalize_contacts()
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user_schema_agnostic(self, email, password):
        """Пользователь прямым SQL по колонкам, которые есть в БД СЕЙЧАС (для скриптов проверки
        миграций: они создают данные при промежуточной схеме, где новых колонок модели ещё нет)."""
        from django.contrib.auth.hashers import make_password
        from django.db import connection

        table = self.model._meta.db_table
        with connection.cursor() as cur:
            cols = {c.name for c in connection.introspection.get_table_description(cur, table)}
            values = {
                "password": make_password(password), "email": email.strip().lower(),
                "full_name": "", "is_active": True, "is_staff": False, "is_superuser": False,
                "is_platform_admin": False, "platform_role": "", "totp_secret": "",
                "totp_enabled": False, "totp_last_step": 0,
            }  # fmt: skip
            values = {k: v for k, v in values.items() if k in cols}
            names = ", ".join(values)
            marks = ", ".join(["%s"] * len(values))
            cur.execute(f"INSERT INTO {table} ({names}) VALUES ({marks})", list(values.values()))  # noqa: S608
        return self.only("id", "email").get(email=email.strip().lower())

    def create_superuser(self, email=None, password=None, phone=None, **extra):
        extra.setdefault("is_staff", True)
        extra.setdefault("is_superuser", True)
        return self.create_user(email, password, phone, **extra)

    def get_by_natural_key(self, username):
        return self.get(email=username.strip().lower())


class User(AbstractBaseUser, PermissionsMixin):
    """Пользователь платформы. Нужен хотя бы один из email/phone (CHECK в БД).

    email хранится в нижнем регистре, phone - в формате +7XXXXXXXXXX; пустые значения
    сохраняются как NULL, чтобы unique не конфликтовал.
    """

    email = models.EmailField(unique=True, null=True, blank=True)
    phone = models.CharField(max_length=32, unique=True, null=True, blank=True)
    full_name = models.CharField(max_length=255, blank=True)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    # роль на уровне платформы (не связана с членством в компаниях и с is_superuser):
    # "" - нет, "owner" - владелец платформы, "admin" - администратор платформы (ограниченные права)
    platform_role = models.CharField(max_length=16, blank=True, default="", choices=PLATFORM_ROLES)

    # TOTP (обязателен для владельца платформы): секрет, признак подтверждения и последний
    # принятый шаг (защита от повторного использования кода)
    totp_secret = models.CharField(max_length=64, blank=True, default="")
    totp_enabled = models.BooleanField(default=False)
    totp_last_step = models.BigIntegerField(default=0)
    # владелец платформы сам отключает второй фактор (вход только по паролю); по умолчанию включён
    otp_disabled = models.BooleanField(default=False)
    # токены, выданные раньше этого момента, недействительны (выход, смена пароля)
    tokens_valid_after = models.DateTimeField(null=True, blank=True)

    objects = UserManager()

    def set_password(self, raw_password):
        """Любая смена пароля (форма, changepassword, админка) отзывает прежние токены."""
        super().set_password(raw_password)
        if self.pk is not None:  # у нового пользователя токенов ещё нет
            self.tokens_valid_after = token_clock()

    def tokens_revoked(self, token) -> bool:
        """Токен выдан до отзыва (iat раньше tokens_valid_after) либо без метки времени."""
        if self.tokens_valid_after is None:
            return False
        iat = token.get("iat")
        return iat is None or iat < int(self.tokens_valid_after.timestamp())

    @property
    def is_platform_admin(self) -> bool:
        """Есть любая платформенная роль (владелец или администратор платформы)."""
        return self.platform_role in (PLATFORM_OWNER, PLATFORM_ADMIN)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS: list[str] = []

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(email__isnull=False) | Q(phone__isnull=False),
                name="user_email_or_phone",
            ),
        ]

    def __str__(self):
        return self.email or self.phone or f"user#{self.pk}"

    def normalize_contacts(self):
        self.email = (self.email or "").strip().lower() or None
        phone = (self.phone or "").strip()
        self.phone = normalize_phone(phone) if phone else None

    def clean(self):
        super().clean()
        try:
            self.normalize_contacts()
        except ValueError as exc:
            raise ValidationError({"phone": str(exc)}) from None
        if not self.email and not self.phone:
            raise ValidationError("Нужно указать email или телефон")

    def save(self, *args, **kwargs):
        self.normalize_contacts()
        super().save(*args, **kwargs)


def default_modules():
    return ["forwarding"]


class Company(models.Model):
    # чем занимается компания; коды перевозчика и экспедитора - как у ActivityProfile
    SOLO = "solo"
    CARRIER = "carrier"
    FORWARDER = "forwarder"
    MIXED = "forwarder_carrier"
    ACTIVITIES = [
        (SOLO, "Водитель-собственник"),
        (CARRIER, "Перевозчик"),
        (FORWARDER, "Экспедитор"),
        (MIXED, "Транспортно-экспедиторская компания"),
    ]
    # заявка с сайта: доступ открывается после подтверждения платформой
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    DELETED = "deleted"  # удалена платформой: вход закрыт, в списках нет, данные остаются в базе
    REVIEWS = [
        (PENDING, "Ждёт подтверждения"),
        (APPROVED, "Подтверждена"),
        (REJECTED, "Отклонена"),
        (DELETED, "Удалена"),
    ]

    name = models.CharField(max_length=255)
    bin = models.CharField(max_length=12, blank=True)
    activity = models.CharField(max_length=32, choices=ACTIVITIES, default=CARRIER)
    review = models.CharField(max_length=16, choices=REVIEWS, default=APPROVED, db_index=True)
    modules = models.JSONField(default=default_modules)
    timezone = models.CharField(max_length=64, default="Asia/Almaty")
    language = models.CharField(max_length=8, default="ru")
    accounting_start = models.DateField(
        null=True,
        blank=True,
        help_text="Начало учёта: раньше этой даты финансы и завершённые не считаются",
    )
    # полная прибыль (reports.profit): рейсы, завершённые раньше этой даты, считаются по-прежнему
    full_profit_from = models.DateField(default=datetime.date(2027, 1, 1))
    # водитель обязан вводить пробег машины при завершении рейса (если есть автопарк и техника)
    require_odometer = models.BooleanField(default=True)
    # «Что делать без меня»: система готовит черновик и зовёт проверить, сама ничего не отправляет
    auto_invoice_after_trip = models.BooleanField(default=True)  # черновик счёта после рейса
    auto_deadline_reminders = models.BooleanField(default=True)  # напомнить о сроках ТО/документов
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class Module(models.Model):
    """Каталог модулей платформы (платформенная таблица: без company и без RLS, как billing.Plan).

    Наполняется миграцией core.0015 и админ-панелью платформы. ``requires`` - жёсткие зависимости
    (модуль технически не работает без них), ``enhances`` - мягкие связи (работает без них).
    ``is_core`` - основа: всегда включена у каждой компании и в CompanyModule не хранится.
    """

    AVAILABLE = "available"
    BETA = "beta"
    RETIRED = "retired"
    STATUSES = [(AVAILABLE, "Доступен"), (BETA, "Бета"), (RETIRED, "Выведен")]

    code = models.SlugField(max_length=32, unique=True)
    name = models.CharField(max_length=100)
    description = models.TextField(blank=True)
    sort = models.PositiveIntegerField(default=0)
    is_core = models.BooleanField(default=False)
    requires = models.JSONField(default=list, blank=True)
    enhances = models.JSONField(default=list, blank=True)
    status = models.CharField(max_length=16, choices=STATUSES, default=AVAILABLE)

    class Meta:
        ordering = ["sort", "id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["available", "beta", "retired"]),
                name="module_status_valid",
            ),
        ]

    def __str__(self):
        return self.code


class ActivityProfile(models.Model):
    """Профиль деятельности: рекомендуемый стартовый набор модулей (платформенная таблица)."""

    code = models.SlugField(max_length=32, unique=True)
    name = models.CharField(max_length=100)
    description = models.TextField(blank=True)
    modules = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.code


class CompanyBranding(models.Model):
    """Оформление компании: название приложения, логотип, цвет, тема, свой домен.

    ОБЫЧНАЯ модель (не TenantModel, без RLS): публичный эндпоинт экрана входа читает её до
    появления контекста компании (принятый пробел, см. rls.py). Создаётся лениво при первой
    правке. custom_domain в API компании только читается: его задаёт платформа (этап 5).
    """

    company = models.OneToOneField(Company, on_delete=models.PROTECT, related_name="branding")
    app_name = models.CharField(max_length=64, blank=True)
    logo = models.FileField(
        upload_to=branding.logo_upload_to, blank=True, validators=[branding.validate_logo]
    )
    background = models.FileField(
        upload_to=branding.logo_upload_to, blank=True, validators=[branding.validate_background]
    )
    primary_color = models.CharField(
        max_length=7, default=branding.DEFAULT_COLOR, validators=[branding.validate_color]
    )
    theme = models.CharField(
        max_length=8, choices=branding.THEME_CHOICES, default=branding.DEFAULT_THEME
    )
    custom_domain = models.CharField(max_length=255, null=True, blank=True, unique=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(custom_domain__isnull=True)
                | (~Q(custom_domain="") & Q(custom_domain=Lower("custom_domain"))),
                name="companybranding_domain_lower",
            ),
            models.CheckConstraint(
                condition=Q(theme__in=branding.THEMES), name="companybranding_theme_valid"
            ),
        ]

    def __str__(self):
        return f"Оформление {self.company_id}"

    def save(self, *args, **kwargs):
        self.custom_domain = (self.custom_domain or "").strip().lower() or None
        super().save(*args, **kwargs)


class TenantModel(models.Model):
    company = models.ForeignKey(Company, on_delete=models.PROTECT, related_name="+")

    objects = TenantManager()
    all_objects = AllObjectsManager()

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        current = get_current_company_id()
        if self.company_id is None:
            if current is None:
                raise NoTenantContext(f"Нет текущей компании для сохранения {type(self).__name__}")
            self.company_id = current
        elif current is not None and self.company_id != current:
            raise TenantMismatch(
                f"{type(self).__name__}: company_id={self.company_id}, контекст={current}"
            )
        super().save(*args, **kwargs)


class StoredFile(TenantModel):
    """Байты файла компании (см. ``core.files``): в базе (data) или во внешнем хранилище (key)."""

    name = models.CharField(max_length=255, unique=True)
    size = models.PositiveIntegerField(default=0)
    key = models.CharField(max_length=255, blank=True)
    data = models.BinaryField(default=bytes, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class SoftDeleteModel(models.Model):
    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True)

    objects = SoftDeleteManager()
    trash = SoftDeleteManager(deleted=True)
    all_objects = AllObjectsManager()

    class Meta:
        abstract = True

    def delete(self, using=None, keep_parents=False):
        self.deleted_at = timezone.now()
        self.save(update_fields=["deleted_at"])

    def hard_delete(self, using=None, keep_parents=False):
        return super().delete(using=using, keep_parents=keep_parents)

    def restore(self):
        from apps.billing.limits import check_restore

        check_restore(self)  # возврат из корзины не должен обходить лимиты тарифа
        self.deleted_at = None
        self.save(update_fields=["deleted_at"])


class LegalEntity(TenantModel):
    name = models.CharField(max_length=255)
    bin = models.CharField(max_length=12, blank=True)
    bank = models.CharField(max_length=255, blank=True)
    iban = models.CharField(max_length=34, blank=True)
    address = models.CharField(max_length=500, blank=True)
    # реквизиты для шапки и подписей документов (договор, счёт, заявки)
    city = models.CharField("Город", max_length=100, blank=True)
    phone = models.CharField("Телефон", max_length=64, blank=True)
    email = models.EmailField("Email", max_length=254, blank=True)
    signer_name = models.CharField("ФИО подписанта", max_length=255, blank=True)
    signer_position = models.CharField("Должность подписанта", max_length=255, blank=True)
    payment_code = models.CharField("Код назначения платежа (КНП)", max_length=3, blank=True)
    # полное название для договоров, налоговые и расширенные адресные реквизиты
    full_name = models.CharField("Полное название (для договоров)", max_length=500, blank=True)
    vat_certificate = models.CharField("Свидетельство НДС", max_length=64, blank=True)
    country = models.CharField("Страна", max_length=100, blank=True)
    postal_code = models.CharField("Индекс", max_length=16, blank=True)
    fax = models.CharField("Факс", max_length=64, blank=True)
    website = models.CharField("Сайт", max_length=255, blank=True)
    mail_country = models.CharField("Корреспонденция: страна", max_length=100, blank=True)
    mail_city = models.CharField("Корреспонденция: город", max_length=100, blank=True)
    mail_address = models.CharField("Корреспонденция: адрес", max_length=500, blank=True)
    mail_postal_code = models.CharField("Корреспонденция: индекс", max_length=16, blank=True)
    mail_phone = models.CharField("Корреспонденция: телефон", max_length=64, blank=True)
    mail_email = models.EmailField("Корреспонденция: email", max_length=254, blank=True)
    # «в лице кого» в родительном падеже: «директора Иванова И. И.»
    signer_genitive = models.CharField("В лице кого (род. падеж)", max_length=255, blank=True)
    inn = models.CharField("ИНН", max_length=20, blank=True)
    kpp = models.CharField("КПП", max_length=20, blank=True)
    okpo = models.CharField("ОКПО", max_length=20, blank=True)
    ogrn = models.CharField("ОГРН", max_length=20, blank=True)
    is_default = models.BooleanField(default=False)

    def __str__(self):
        return self.name


class LegalEntityImage(TenantModel):
    """Изображение юрлица для документов: печать, подпись или логотип (PNG, JPEG, WebP).

    Отдельная таблица, а не поля юрлица: картинки тяжёлые и нужны только при выдаче документов.
    В документах доступны как company.stamp_image, company.signature_image, company.logo_image."""

    STAMP = "stamp"
    SIGNATURE = "signature"
    LOGO = "logo"
    KINDS = [(STAMP, "Печать"), (SIGNATURE, "Подпись"), (LOGO, "Логотип")]
    MAX_BYTES = 300 * 1024  # снимок выданного документа хранит картинку целиком

    legal_entity = models.ForeignKey(LegalEntity, on_delete=models.CASCADE, related_name="images")
    kind = models.CharField(max_length=16, choices=KINDS)
    image = models.BinaryField()
    content_type = models.CharField(max_length=32)
    sha256 = models.CharField(max_length=64)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["legal_entity", "kind"], name="legalentityimage_entity_kind_uniq"
            ),
        ]

    def __str__(self):
        return f"{self.legal_entity_id}: {self.kind}"


class Department(TenantModel):
    name = models.CharField(max_length=255)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["company", "name"], name="department_company_name_uniq"
            ),
        ]

    def __str__(self):
        return self.name


class Role(TenantModel):
    name = models.CharField(max_length=255)
    is_system = models.BooleanField(default=False)
    permissions = models.JSONField(default=list)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["company", "name"], name="role_company_name_uniq"),
        ]

    def __str__(self):
        return self.name


ORDERS_SCOPE_ALL = "all"
ORDERS_SCOPE_DEPARTMENTS = "departments"
ORDERS_SCOPES = [
    (ORDERS_SCOPE_ALL, "Видеть все"),
    (ORDERS_SCOPE_DEPARTMENTS, "Видеть по своим отделам"),
]
# Стартовая страница отменена (решение владельца: в карточке сотрудника только нужное). Столбец
# Membership.start_page и варианты оставлены ради истории миграций и прежних данных: API его не
# отдаёт и не принимает, интерфейс не использует. Удаление - отдельной миграцией по желанию.
START_PAGES = [
    ("", "Дашборд"),
    ("clients", "Клиенты"),
    ("carriers", "Перевозчики"),
    ("orders", "Заказы"),
    ("consignments", "Грузы"),
    ("trips", "Рейсы"),
    ("mail", "Почта"),
]


class Membership(models.Model):
    """Членство пользователя в компании. Роль null (старые записи) = нет прав."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="memberships")
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="memberships")
    department = models.ForeignKey(
        Department, null=True, blank=True, on_delete=models.SET_NULL, related_name="memberships"
    )
    role = models.ForeignKey(
        Role, null=True, blank=True, on_delete=models.PROTECT, related_name="memberships"
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # карточка сотрудника: должность (справочник employee_position), рабочий телефон,
    # видимость заказов, отделы и юрлицо по умолчанию
    position = models.ForeignKey(
        "core.HandbookValue", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    contact_phone = models.CharField(max_length=32, blank=True)
    orders_scope = models.CharField(max_length=16, choices=ORDERS_SCOPES, default=ORDERS_SCOPE_ALL)
    departments = models.ManyToManyField(Department, blank=True, related_name="members")
    start_page = models.CharField(max_length=16, blank=True, choices=START_PAGES)
    default_legal_entity = models.ForeignKey(
        LegalEntity, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "company"], name="membership_user_company_uniq"
            ),
            models.CheckConstraint(
                condition=Q(orders_scope__in=["all", "departments"]),
                name="membership_orders_scope_valid",
            ),
        ]

    def __str__(self):
        return f"{self.user} @ {self.company}"


class CompanyModule(TenantModel):
    """Конфигурация модулей компании (tenant-таблица, RLS): включён ли модуль каталога.

    ``core`` не хранится (всегда включён). Уникальность (company, module_code). Отключение не
    удаляет данные модуля: строка остаётся с enabled=False и возвращается при повторном
    включении. ``Company.modules`` - проекция включённых модулей (обновляется сервисом в той же
    транзакции); права доступа читаются из этой таблицы.
    """

    module_code = models.CharField(max_length=32)
    enabled = models.BooleanField(default=True)
    enabled_at = models.DateTimeField(null=True, blank=True)
    enabled_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    disabled_at = models.DateTimeField(null=True, blank=True)
    disabled_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    reason = models.TextField(blank=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "module_code"], name="companymodule_company_code_uniq"
            ),
        ]

    def __str__(self):
        return f"{self.module_code}={'on' if self.enabled else 'off'}"


class DocumentType(TenantModel):
    """Тип документа техники/водителя, настраиваемый компанией (первая версия: только текст).

    subject: tractor (тягачи и прочая техника), trailer (полуприцепы), driver (водители).
    fields: какие стандартные поля показываются (number, issued_by, issued_at, expires_at,
    comment); required - какие из них обязательны (по умолчанию ни одно); extra - дополнительные
    текстовые поля [{key, label, required}]. Напоминания: remind и remind_days (за сколько дней
    предупреждать, например [30, 7]). Отключённый тип не предлагается для новых записей;
    архивный скрыт из списков. Записи и история при этом сохраняются (FK PROTECT).
    """

    TRACTOR = "tractor"
    TRAILER = "trailer"
    DRIVER = "driver"
    SUBJECTS = [(TRACTOR, "Тягачи"), (TRAILER, "Полуприцепы"), (DRIVER, "Водители")]
    STANDARD_FIELDS = ("number", "issued_by", "issued_at", "expires_at", "comment")

    subject = models.CharField(max_length=16, choices=SUBJECTS)
    name = models.CharField(max_length=100)
    fields = models.JSONField(default=list, blank=True)
    required = models.JSONField(default=list, blank=True)
    extra = models.JSONField(default=list, blank=True)
    remind = models.BooleanField(default=False)
    remind_days = models.JSONField(default=list, blank=True)
    is_active = models.BooleanField(default=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["sort_order", "id"]
        indexes = [models.Index(fields=["company", "subject"], name="doctype_company_subject_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "subject", "name"],
                condition=Q(archived_at__isnull=True),
                name="doctype_company_subject_name_uniq",
            ),
            models.CheckConstraint(
                condition=Q(subject__in=["tractor", "trailer", "driver"]),
                name="doctype_subject_valid",
            ),
        ]

    def __str__(self):
        return self.name


LABEL_COLORS = ["slate", "red", "orange", "amber", "green", "teal", "blue", "violet", "pink"]


class Label(TenantModel):
    """Метка компании: своё название и цвет; назначается разным объектам (заказ, рейс, клиент...).

    Метки - отдельная сущность компании, а не значения справочника: их создаёт и меняет пользователь
    с правом labels.manage. Удаление метки снимает её со всех объектов."""

    name = models.CharField(max_length=64)
    color = models.CharField(max_length=16, default="slate")
    created_by = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name", "id"]
        constraints = [
            models.UniqueConstraint(Lower("name"), "company", name="label_company_name_uniq"),
        ]

    def __str__(self):
        return self.name


class LabelAssignment(TenantModel):
    """Назначение метки объекту: "<модуль>.<модель>" (forwarding.order) и id, как у документов."""

    label = models.ForeignKey(Label, on_delete=models.CASCADE, related_name="assignments")
    subject_type = models.CharField(max_length=64)
    subject_id = models.BigIntegerField()
    assigned_by = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["label", "subject_type", "subject_id"], name="labelassignment_uniq"
            ),
        ]
        indexes = [
            models.Index(
                fields=["company", "subject_type", "subject_id"], name="labelassignment_subject"
            ),
        ]


class Comment(TenantModel):
    """Комментарий к карточке (заказ, груз, рейс, клиент, перевозчик): договорённости, просьбы,
    предупреждения, которые не помещаются в поля. Объект задаётся как у меток: "<модуль>.<модель>"
    и id. Не удаляется вместе с объектом (мягко удалённый объект можно восстановить)."""

    MAX_LENGTH = 5000

    subject_type = models.CharField(max_length=64)
    subject_id = models.BigIntegerField()
    author = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    text = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(
                fields=["company", "subject_type", "subject_id"], name="comment_subject_idx"
            ),
        ]

    def __str__(self):
        return self.text[:50]


DEFAULT_LOGIN_AUDIT_RETENTION_DAYS = 90


class CompanyAuditSettings(TenantModel):
    """Настройки журнала компании (одна строка на компанию; нет строки - значения по умолчанию).

    Отдельная таблица, а не столбец Company: Company читается до появления контекста компании и
    нужна во всех этапах поэтапной проверки RLS."""

    login_audit_retention_days = models.PositiveSmallIntegerField(
        default=DEFAULT_LOGIN_AUDIT_RETENTION_DAYS,
        validators=[MinValueValidator(30), MaxValueValidator(1095)],
        help_text="Сколько дней хранятся события входа в журнале аудита (по умолчанию 3 месяца)",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["company"], name="companyauditsettings_company_uniq"),
        ]


class SignupSettings(models.Model):
    """Самостоятельная регистрация (единственная строка; настраивает владелец платформы).

    Таблица платформенная, без company_id: регистрация идёт до появления компании. Одиночки
    (enabled) по умолчанию выключены; компании (company_enabled) подают заявку и до подтверждения
    платформой (company_approval) доступа не получают."""

    enabled = models.BooleanField(default=False)
    plan_code = models.CharField(
        max_length=64, default="solo", help_text="Код опубликованного тарифа для новых одиночек"
    )
    company_enabled = models.BooleanField(default=True)
    company_approval = models.BooleanField(default=True)
    company_plan_code = models.CharField(
        max_length=64, blank=True, default="", help_text="Пусто - тариф по умолчанию"
    )
    # подтверждение компаний подписью ЭЦП (eGov): подписавшие входят без проверки
    egov_enabled = models.BooleanField(default=True)
    per_ip_per_day = models.PositiveSmallIntegerField(default=3)
    per_day_total = models.PositiveSmallIntegerField(default=100)
    # условия и обработка персональных данных: публичная страница /terms (пусто - ссылки нет)
    terms_text = models.TextField(blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)


class SignupLog(models.Model):
    """Успешные регистрации: для ограничения частоты (хэши, без исходных IP и телефонов)."""

    ip_hash = models.CharField(max_length=64, db_index=True)
    phone_hash = models.CharField(max_length=64)
    company = models.ForeignKey("Company", null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)


class MessengerLogin(models.Model):
    """Попытка входа через мессенджер: человек сам подтверждает свой номер сообщением нам.

    ``code`` уходит в сообщение, ``secret`` (хранится хэш) знает только начавший вход браузер:
    одного кода из сообщения для входа недостаточно."""

    TELEGRAM = "telegram"
    WHATSAPP = "whatsapp"
    CHANNELS = [(TELEGRAM, "Telegram"), (WHATSAPP, "WhatsApp")]

    channel = models.CharField(max_length=16, choices=CHANNELS)
    code = models.CharField(max_length=16, unique=True)
    secret_hash = models.CharField(max_length=64, unique=True)
    ip_hash = models.CharField(max_length=64)
    device = models.CharField(max_length=80, blank=True)
    chat_id = models.BigIntegerField(null=True, blank=True, db_index=True)
    phone = models.CharField(max_length=32, blank=True)
    # причина отказа: foreign - номер не +7, hidden - мессенджер не передал номер
    failure = models.CharField(max_length=16, blank=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["ip_hash", "created_at"], name="msglogin_ip_time_idx")]


class WhatsAppChannel(models.Model):
    """Приём входящих WhatsApp для входа (единственная строка). Сообщений мы не отправляем."""

    phone = models.CharField(max_length=20, blank=True)  # только цифры, для ссылки wa.me
    app_secret_enc = models.TextField(blank=True)  # проверка подписи Meta
    verify_token = models.CharField(max_length=64, blank=True)
    webhook_ok = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)


class EgovSign(models.Model):
    """Подпись ЭЦП при регистрации (``egov.py``). Живёт до суток: потом стирается вместе с ИИН."""

    HEAD, SIGNER, EMPLOYEE, PERSON = "head", "signer", "employee", "person"
    ROLES = [
        (HEAD, "Руководитель"),
        (SIGNER, "С правом подписи"),
        (EMPLOYEE, "Сотрудник"),
        (PERSON, "Физлицо или ИП"),
    ]

    secret_hash = models.CharField(max_length=64, unique=True)
    ip_hash = models.CharField(max_length=64)
    app_name = models.CharField(max_length=100, blank=True)
    data_url = models.URLField(max_length=300)
    sign_url = models.URLField(max_length=300)
    nonce = models.CharField(max_length=200, blank=True)  # есть - приложение забрало данные
    run_token = models.CharField(max_length=16, blank=True)
    run_until = models.DateTimeField(null=True, blank=True)
    # причина отказа: canceled - человек отказался, invalid - подпись не прошла, service - нет связи
    failure = models.CharField(max_length=16, blank=True)
    iin = models.CharField(max_length=12, blank=True)
    bin = models.CharField(max_length=12, blank=True)
    full_name = models.CharField(max_length=150, blank=True)
    company_name = models.CharField(max_length=200, blank=True)
    role = models.CharField(max_length=16, choices=ROLES, blank=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["ip_hash", "created_at"], name="egovsign_ip_time_idx")]


class SignupContact(models.Model):
    """Кто зарегистрировался сам: номер, чем он подтверждён и какие согласия даны."""

    MANUAL = "manual"
    VIA = [*MessengerLogin.CHANNELS, (MANUAL, "Проверен вручную")]

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="+")
    company = models.ForeignKey("Company", null=True, on_delete=models.SET_NULL, related_name="+")
    verified_via = models.CharField(max_length=16, choices=VIA, blank=True, default="")
    verified_at = models.DateTimeField(null=True, blank=True)
    terms_at = models.DateTimeField(null=True, blank=True)
    marketing_at = models.DateTimeField(null=True, blank=True)  # согласие на рассылку (отдельно)
    person = models.BooleanField(default=False)  # физлицо без ИП и ТОО
    ecp_role = models.CharField(max_length=16, choices=EgovSign.ROLES, blank=True, default="")
    ecp_at = models.DateTimeField(null=True, blank=True)  # личность подтверждена ЭЦП
    created_at = models.DateTimeField(default=timezone.now, db_index=True)


class UserInterface(TenantModel):
    """Личные настройки интерфейса сотрудника в компании («Настроить интерфейс»).

    nav - порядок и вид бокового меню: {"items": [{"key", "children": [...]}, {"divider": id}],
    "hidden": [ключи], "icons": {ключ: имя иконки}}; table_widths - ширины колонок по спискам:
    {"orders": {"колонка": px}}. Хранится на сервере, чтобы настройка шла за человеком на любое
    устройство (не localStorage).
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    nav = models.JSONField(default=dict, blank=True)
    table_widths = models.JSONField(default=dict, blank=True)
    # скрытые колонки списков: {"orders": ["carrier", "manager"]}
    table_hidden = models.JSONField(default=dict, blank=True)
    # дашборд-конструктор: {"cards": [id карточек по порядку], "sizes": {id: "S"|"M"|"W"}};
    # пусто - набор по умолчанию по модулям компании
    dashboard = models.JSONField(default=dict, blank=True)
    # сотрудник нажал «Всё готово, начать работу» в мастере «Настройка компании»
    setup_dismissed = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["company", "user"], name="userinterface_company_user")
        ]

    def __str__(self):
        return f"Интерфейс {self.user_id}"
