from django.conf import settings
from django.db import IntegrityError, models, transaction
from django.db.models import Q

from apps.core.models import SoftDeleteModel, TenantModel

KINDS = [
    "contract",
    "order_request",
    "carrier_order",
    "act",
    "invoice_print",
    "cmr",
    "letter",
    "reconcile_act",
]
NUMBERED_KINDS = ["contract", "carrier_order", "act", "cmr", "letter", "reconcile_act"]

KIND_CHOICES = [(k, k) for k in KINDS]
KIND_NAMES = {
    "contract": "Договор",
    "order_request": "Заявка клиента",
    "carrier_order": "Договор-заявка перевозчику",
    "act": "Акт",
    "invoice_print": "Счёт на оплату",
    "cmr": "CMR",
    "letter": "Письмо на бланке",
    "reconcile_act": "Акт сверки",
}
LANGUAGES = ["ru", "kk"]
PAGE_SIZES = ["A4", "A5", "Letter"]
PAGE_SIZE_CHOICES = [(s, s) for s in PAGE_SIZES]
FORMAT_DOCX = "docx"
FORMAT_HTML = "html"
FORMAT_CHOICES = [(FORMAT_DOCX, "DOCX (устаревший)"), (FORMAT_HTML, "HTML")]


class DocumentTemplate(TenantModel):
    """HTML-шаблон документа компании: вид + язык; активный («по умолчанию») один на пару.

    Текущее содержимое (тело, колонтитулы, CSS, параметры листа) хранится в самом шаблоне,
    каждое изменение содержимого - ещё и неизменяемым снимком в DocumentTemplateVersion.
    """

    kind = models.CharField(max_length=32, choices=KIND_CHOICES)
    name = models.CharField(max_length=200)
    language = models.CharField(max_length=8, default="ru")
    is_active = models.BooleanField(default=True)
    body_html = models.TextField(blank=True, default="")
    header_html = models.TextField(blank=True, default="")
    footer_html = models.TextField(blank=True, default="")
    css = models.TextField(blank=True, default="")
    page_size = models.CharField(max_length=8, choices=PAGE_SIZE_CHOICES, default="A4")
    landscape = models.BooleanField(default=False)
    margin_top_mm = models.FloatField(default=20)
    margin_right_mm = models.FloatField(default=15)
    margin_bottom_mm = models.FloatField(default=20)
    margin_left_mm = models.FloatField(default=20)
    updated_at = models.DateTimeField(auto_now=True)
    # скрыт (удалён пользователем, но по нему выдавались документы - физически не удаляется)
    hidden_at = models.DateTimeField(null=True, blank=True)
    current_version = models.ForeignKey(
        "documents.DocumentTemplateVersion",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )

    class Meta:
        ordering = ["kind", "language", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "kind", "language"],
                condition=Q(is_active=True),
                name="doctemplate_active_uniq",
            ),
            models.CheckConstraint(condition=Q(kind__in=KINDS), name="doctemplate_kind_valid"),
        ]

    def __str__(self):
        return f"{self.kind}/{self.language}: {self.name}"


class DocumentTemplateVersion(TenantModel):
    """Неизменяемая версия шаблона: HTML-снимок (snapshot) или устаревший файл docx (content).

    Новые версии - только HTML-снимки; docx-версии остаются для уже выданных документов.
    """

    template = models.ForeignKey(
        DocumentTemplate, on_delete=models.CASCADE, related_name="versions"
    )
    number = models.PositiveIntegerField()
    format = models.CharField(max_length=8, choices=FORMAT_CHOICES, default=FORMAT_DOCX)
    content = models.BinaryField(null=True, blank=True)
    # body_html, header_html, footer_html, css, page{...}, seals[{id, ..., sha256}]
    snapshot = models.JSONField(default=dict, blank=True)
    sha256 = models.CharField(max_length=64)
    is_starter = models.BooleanField(default=False)
    summary = models.CharField(max_length=200, blank=True, default="")
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["template", "-number"]
        constraints = [
            models.UniqueConstraint(
                fields=["template", "number"], name="doctemplateversion_number_uniq"
            ),
            models.CheckConstraint(
                condition=(
                    Q(format=FORMAT_DOCX, content__isnull=False) & ~Q(content=b"")
                    | Q(format=FORMAT_HTML) & ~Q(snapshot={})
                ),
                name="doctemplateversion_content_or_snapshot",
            ),
        ]

    def __str__(self):
        return f"{self.template_id} v{self.number}"

    @property
    def is_html(self) -> bool:
        return self.format == FORMAT_HTML


class TemplateSeal(TenantModel):
    """Печать/подпись шаблона: картинка (PNG/JPEG/WebP) и положение на листе в мм.

    Версии шаблона ссылаются на печать по id, поэтому печать, упомянутая в версии,
    удаляется мягко (deleted=True) - старые версии и выданные документы рендерятся как прежде.
    """

    template = models.ForeignKey(DocumentTemplate, on_delete=models.CASCADE, related_name="seals")
    name = models.CharField(max_length=100)
    image = models.BinaryField()
    content_type = models.CharField(max_length=32)
    sha256 = models.CharField(max_length=64)
    x_mm = models.FloatField(default=0)
    y_mm = models.FloatField(default=0)
    width_mm = models.FloatField(default=40)
    enabled_default = models.BooleanField(default=True)
    deleted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["template", "id"]

    def __str__(self):
        return f"{self.template_id}: {self.name}"


class IssuedDocument(TenantModel, SoftDeleteModel):
    """Журнал выданных документов: версия шаблона, номер, снимок данных (JSON).

    Печатная форма счёта (invoice_print) дополнительно редактируется как документ:
    ``custom_content``
    хранит уже подставленный текст (тело и колонтитулы), правки пишутся ревизиями. Пока
    ``custom_content`` пуст, текст собирается из шаблона и снимка данных, как у остальных видов.
    """

    kind = models.CharField(max_length=32, choices=KIND_CHOICES)
    template_version = models.ForeignKey(
        DocumentTemplateVersion, on_delete=models.PROTECT, related_name="+"
    )
    number = models.CharField(max_length=64, blank=True)
    issue_date = models.DateField()
    language = models.CharField(max_length=8, default="ru")
    client = models.ForeignKey(
        "forwarding.Client", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    order = models.ForeignKey(
        "forwarding.Order", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    trip = models.ForeignKey(
        "forwarding.Trip", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    invoice = models.ForeignKey(
        "finance.Invoice", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # Универсальный субъект документа (addendum v1.1, разд. 2.3): "<модуль>.<сущность>" + id,
    # например forwarding.order, drivers.driver. Прежние client/order/trip/invoice сохраняются.
    subject_type = models.CharField(max_length=64, null=True, blank=True)
    subject_id = models.BigIntegerField(null=True, blank=True)
    snapshot = models.JSONField(default=dict)
    # какие печати шаблона включены в этом документе (id TemplateSeal из снимка версии)
    seal_ids = models.JSONField(default=list, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    # --- правка выданного документа (печатная форма счёта) ---
    title = models.CharField(max_length=255, blank=True, default="")
    # {"body_html", "header_html", "footer_html"} с уже подставленными значениями; None - из шаблона
    custom_content = models.JSONField(null=True, blank=True)
    custom_css = models.TextField(blank=True, default="")
    # текст правили руками (не совпадает с автосгенерированным по счёту)
    manual_edited = models.BooleanField(default=False)
    # отпечаток цифр счёта на момент сборки текста: расхождение с текущим = счёт изменили после
    source_fingerprint = models.CharField(max_length=64, blank=True, default="")
    edited_at = models.DateTimeField(null=True, blank=True)
    edited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["-issue_date", "-id"]
        indexes = [
            models.Index(
                fields=["company", "subject_type", "subject_id"], name="issueddoc_subject_idx"
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "kind", "number"],
                condition=Q(kind__in=NUMBERED_KINDS),
                name="issueddocument_numbered_uniq",
            ),
            models.CheckConstraint(condition=Q(kind__in=KINDS), name="issueddocument_kind_valid"),
        ]

    def purge_related(self) -> None:
        """Вместе с документом уходит его строка в документах заказа: без файла она пустая."""
        from apps.forwarding.models import Contract

        rows = Contract.all_objects.filter(document=self, order__isnull=False, file="")
        for row in rows.filter(deleted_at__isnull=False):
            row.hard_delete()

    def __str__(self):
        name = KIND_NAMES.get(self.kind, self.kind)
        if self.number.startswith(name):  # «CMR-2026-00001», а не «CMR CMR-2026-00001»
            name = ""
        return self.title or f"{name} {self.number}".strip()

    def trash_subtitle(self) -> str:
        """Вторая строка в корзине: номер (если его нет в названии) и клиент."""
        number = self.number if self.number not in str(self) else ""
        return " · ".join(x for x in (number, self.client.name if self.client else "") if x)

    def restore(self):
        """Строка документа заказа ушла в корзину вместе с документом - вместе и возвращается.

        Если в заказе за это время появился другой документ с тем же номером, строка остаётся в
        корзине: возвращается только сам документ (виден в журнале)."""
        from apps.forwarding.models import Contract

        super().restore()
        try:
            with transaction.atomic():
                Contract.trash.filter(document=self, order__isnull=False).update(deleted_at=None)
        except IntegrityError:
            pass


REVISION_KINDS = ["created", "edited", "regenerated", "restored"]


class IssuedDocumentRevision(TenantModel):
    """Ревизия текста выданного документа: полный снимок содержимого после каждого сохранения."""

    document = models.ForeignKey(IssuedDocument, on_delete=models.CASCADE, related_name="revisions")
    number = models.PositiveIntegerField()
    kind = models.CharField(max_length=16, choices=[(k, k) for k in REVISION_KINDS])
    title = models.CharField(max_length=255, blank=True, default="")
    doc_number = models.CharField(max_length=64, blank=True, default="")
    body_html = models.TextField(blank=True, default="")
    header_html = models.TextField(blank=True, default="")
    footer_html = models.TextField(blank=True, default="")
    css = models.TextField(blank=True, default="")
    summary = models.CharField(max_length=200, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["document", "-number"]
        constraints = [
            models.UniqueConstraint(
                fields=["document", "number"], name="issueddocumentrevision_number_uniq"
            ),
        ]

    def __str__(self):
        return f"{self.document_id} r{self.number}"
