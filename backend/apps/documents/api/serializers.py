from rest_framework import serializers

from apps.core.visibility import restrict
from apps.finance.models import Invoice
from apps.forwarding.models import Client, Trip
from apps.forwarding.orders.models import Order

from ..models import KINDS, LANGUAGES, PAGE_SIZES
from ..snapshots import page_of


def _user(user):
    return {"id": user.pk, "full_name": user.full_name} if user else None


def version_data(version, current_id=None):
    return {
        "id": version.pk,
        "number": version.number,
        "created_at": version.created_at,
        "created_by": _user(version.uploaded_by),
        "is_starter": version.is_starter,
        "is_current": version.pk == current_id,
        "summary": version.summary,
        "format": version.format,
    }


def seal_data(seal):
    return {
        "id": seal.pk,
        "name": seal.name,
        "x_mm": seal.x_mm,
        "y_mm": seal.y_mm,
        "width_mm": seal.width_mm,
        "enabled_default": seal.enabled_default,
        "content_type": seal.content_type,
    }


def template_data(template, *, full=False, seals=None):
    """Объект шаблона: в списке - без больших полей, в карточке - всё содержимое."""
    data = {
        "id": template.pk,
        "kind": template.kind,
        "name": template.name,
        "language": template.language,
        "is_active": template.is_active,
        "versions_count": template.versions_count,
        "seals_count": getattr(template, "seals_count", 0),
        "updated_at": template.updated_at,
    }
    if full:
        data.update(
            {
                "body_html": template.body_html or "",
                "header_html": template.header_html or "",
                "footer_html": template.footer_html or "",
                "css": template.css or "",
                "page": page_of(template),
                "seals": [seal_data(s) for s in seals or []],
            }
        )
    return data


def _ref(obj, field):
    return {"id": obj.pk, field: getattr(obj, field)} if obj else None


def _party(doc):
    """Кто вторая сторона документа: колонка «Клиент» журнала."""
    names = ["party_carrier"] if doc.kind == "carrier_order" else []
    names += ["party_counterparty", "party_client", "party_recipient"]
    for name in names:
        if value := getattr(doc, name, None):
            return value
    if doc.client:
        return doc.client.name
    orders = getattr(doc, "trip_orders", None)  # CMR выдаётся по рейсу: клиенты его заказов
    clients = [o.get("client") for o in orders or [] if isinstance(o, dict)]
    return ", ".join(dict.fromkeys(name for name in clients if name))


def issued_data(doc):
    version = doc.template_version
    return {
        "id": doc.pk,
        "kind": doc.kind,
        "number": doc.number,
        "issue_date": doc.issue_date,
        "language": doc.language,
        "party": _party(doc),
        "client": _ref(doc.client, "name"),
        "order": _ref(doc.order, "number"),
        "trip": _ref(doc.trip, "number"),
        "invoice": _ref(doc.invoice, "number"),
        "subject_type": doc.subject_type,
        "subject_id": doc.subject_id,
        "template_version": {
            "id": version.pk,
            "number": version.number,
            "template": version.template_id,
        },
        "template_name": version.template.name,
        "format": version.format,
        "seal_ids": list(doc.seal_ids or []),
        "title": doc.title,
        "manual_edited": doc.manual_edited,
        "created_by": _user(doc.created_by),
        "created_at": doc.created_at,
    }


def _html_field():
    return serializers.CharField(
        required=False, allow_blank=True, allow_null=True, trim_whitespace=False
    )


class PageSerializer(serializers.Serializer):
    size = serializers.ChoiceField(choices=PAGE_SIZES, required=False)
    landscape = serializers.BooleanField(required=False)
    margin_top_mm = serializers.FloatField(min_value=0, max_value=100, required=False)
    margin_right_mm = serializers.FloatField(min_value=0, max_value=100, required=False)
    margin_bottom_mm = serializers.FloatField(min_value=0, max_value=100, required=False)
    margin_left_mm = serializers.FloatField(min_value=0, max_value=100, required=False)


def _clean_name(value):
    value = value.strip()
    if not value:
        raise serializers.ValidationError("Название не может быть пустым")
    return value


class TemplateContentSerializer(serializers.Serializer):
    """Поля содержимого шаблона (общие для правки, предпросмотра и PDF)."""

    body_html = _html_field()
    header_html = _html_field()
    footer_html = _html_field()
    css = _html_field()
    page = PageSerializer(required=False, allow_null=True)


class TemplatePatchSerializer(TemplateContentSerializer):
    name = serializers.CharField(max_length=200, required=False)
    kind = serializers.ChoiceField(choices=KINDS, required=False)
    language = serializers.ChoiceField(choices=LANGUAGES, required=False)
    is_active = serializers.BooleanField(required=False)

    def validate_name(self, value):
        return _clean_name(value)


class TemplateCreateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=KINDS)
    name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    language = serializers.ChoiceField(choices=LANGUAGES, required=False, default="ru")


class PreviewSerializer(TemplateContentSerializer):
    kind = serializers.ChoiceField(choices=KINDS, required=False)
    name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    language = serializers.ChoiceField(choices=LANGUAGES, required=False)
    seals = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, allow_null=True,
        max_length=50,
    )  # fmt: skip


class ChecklistSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=KINDS)
    body_html = _html_field()
    header_html = _html_field()
    footer_html = _html_field()


class SealSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False)
    x_mm = serializers.FloatField(min_value=0, max_value=500, required=False)
    y_mm = serializers.FloatField(min_value=0, max_value=500, required=False)
    width_mm = serializers.FloatField(min_value=1, max_value=300, required=False)
    enabled_default = serializers.BooleanField(required=False)

    def validate_name(self, value):
        return _clean_name(value)


class TenantRefField(serializers.PrimaryKeyRelatedField):
    """Ссылка на запись компании: queryset строится лениво, внутри контекста компании."""

    def __init__(self, model, **kwargs):
        self.model = model
        super().__init__(queryset=model._base_manager.none(), **kwargs)

    def get_queryset(self):
        request = self.context.get("request")
        return restrict(self.model.objects.all(), getattr(request, "membership", None))


class IssueSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=KINDS)
    client = TenantRefField(Client, required=False, allow_null=True)
    order = TenantRefField(Order, required=False, allow_null=True)
    trip = TenantRefField(Trip, required=False, allow_null=True)
    invoice = TenantRefField(Invoice, required=False, allow_null=True)
    letter = serializers.DictField(required=False, allow_null=True)
    language = serializers.CharField(max_length=8, required=False, allow_null=True)
    # универсальный субъект (поставщики модулей): взамен client/order/trip/invoice
    subject_type = serializers.CharField(max_length=64, required=False, allow_null=True)
    subject_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    # параметры выдачи по субъекту поставщика (например, период акта сверки): строки
    params = serializers.DictField(
        child=serializers.CharField(max_length=64, allow_blank=True), required=False,
        allow_null=True,
    )  # fmt: skip
    # выбор шаблона вместо активного и включённые печати (по умолчанию - enabled_default)
    template = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    seals = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, allow_null=True,
        max_length=50,
    )  # fmt: skip

    def validate(self, attrs):
        from ..services import SOURCES

        kind = attrs["kind"]
        if attrs.get("subject_type") or attrs.get("subject_id") is not None:
            legacy = {k for k in ("client", "order", "trip", "invoice") if attrs.get(k) is not None}
            if not attrs.get("subject_type") or attrs.get("subject_id") is None:
                raise serializers.ValidationError(
                    {"detail": "Субъект указывается парой subject_type и subject_id."}
                )
            if legacy or attrs.get("letter"):
                raise serializers.ValidationError(
                    {"detail": "Укажите либо субъект (subject_type, subject_id), либо источник."}
                )
            return attrs
        if kind not in SOURCES:  # вид поставщика модуля: выдаётся только по субъекту
            raise serializers.ValidationError(
                {"detail": "Для этого вида укажите субъект (subject_type, subject_id)."}
            )
        needed = SOURCES[kind][0]
        given = {k for k in ("client", "order", "trip", "invoice") if attrs.get(k) is not None}
        allowed = {needed} if needed else set()
        if kind == "letter":
            allowed = {"order"}  # письмо можно привязать к заказу, источник не обязателен
        if (needed and needed not in given) or (given - allowed):
            raise serializers.ValidationError(
                {"detail": "Укажите ровно один источник, подходящий виду документа."}
                if needed
                else {"detail": "Для этого вида источник указывается только заказом."}
            )
        if kind != "letter" and attrs.get("letter"):
            raise serializers.ValidationError({"letter": "Поле только для вида «письмо»."})
        return attrs


class IssuedContentSerializer(serializers.Serializer):
    """Правка печатной формы счёта: название, номер, текст, колонтитулы и собственные стили."""

    title = serializers.CharField(max_length=255, required=False, allow_blank=True)
    number = serializers.CharField(max_length=64, required=False, allow_blank=True)
    body_html = _html_field()
    header_html = _html_field()
    footer_html = _html_field()
    css = _html_field()


class IssuedPreviewSerializer(serializers.Serializer):
    """Предпросмотр текущего (несохранённого) состояния или одной из ревизий."""

    body_html = _html_field()
    header_html = _html_field()
    footer_html = _html_field()
    css = _html_field()
    revision = serializers.IntegerField(min_value=1, required=False, allow_null=True)


def issued_content_data(doc, state, *, page):
    """Содержимое страницы «Документ»: текст, стили, признаки расхождения со счётом."""
    from .. import invoice_doc

    content = invoice_doc.effective_content(doc)
    return {
        **issued_data(doc),
        **content,
        "css": doc.custom_css,
        "page": page,
        "manual_edited": state["manual_edited"],
        "stale": state["stale"],
        "edited_at": doc.edited_at,
        "edited_by": _user(doc.edited_by),
    }


def revision_data(rev):
    return {
        "id": rev.pk,
        "number": rev.number,
        "kind": rev.kind,
        "summary": rev.summary,
        "title": rev.title,
        "doc_number": rev.doc_number,
        "body_html": rev.body_html,
        "header_html": rev.header_html,
        "footer_html": rev.footer_html,
        "css": rev.css,
        "created_at": rev.created_at,
        "created_by": _user(rev.created_by),
    }
