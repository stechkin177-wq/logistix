"""Паритет A: поля заказа, груза, рейса, точки; параметры груза, адреса сторон, шаблоны услуг и подробные услуги заказа. Аддитивная."""

import django.core.validators
import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models

from apps.core.rls import EnableRLS


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0043_comments"),
        ("forwarding", "0019_repair_contract_document"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="ConsignmentBox",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                (
                    "weight_kg",
                    models.DecimalField(
                        blank=True,
                        decimal_places=2,
                        max_digits=10,
                        null=True,
                        validators=[django.core.validators.MinValueValidator(0)],
                    ),
                ),
                (
                    "quantity",
                    models.PositiveIntegerField(
                        default=1,
                        validators=[django.core.validators.MinValueValidator(1)],
                    ),
                ),
                (
                    "ldm",
                    models.DecimalField(
                        blank=True,
                        decimal_places=2,
                        max_digits=8,
                        null=True,
                        validators=[django.core.validators.MinValueValidator(0)],
                    ),
                ),
                (
                    "volume_m3",
                    models.DecimalField(
                        blank=True,
                        decimal_places=3,
                        max_digits=10,
                        null=True,
                        validators=[django.core.validators.MinValueValidator(0)],
                    ),
                ),
                (
                    "length_cm",
                    models.DecimalField(
                        blank=True,
                        decimal_places=1,
                        max_digits=8,
                        null=True,
                        validators=[django.core.validators.MinValueValidator(0)],
                    ),
                ),
                (
                    "width_cm",
                    models.DecimalField(
                        blank=True,
                        decimal_places=1,
                        max_digits=8,
                        null=True,
                        validators=[django.core.validators.MinValueValidator(0)],
                    ),
                ),
                (
                    "height_cm",
                    models.DecimalField(
                        blank=True,
                        decimal_places=1,
                        max_digits=8,
                        null=True,
                        validators=[django.core.validators.MinValueValidator(0)],
                    ),
                ),
            ],
            options={
                "ordering": ["id"],
            },
        ),
        migrations.CreateModel(
            name="PartyAddress",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                (
                    "kind",
                    models.CharField(
                        choices=[
                            ("load", "Погрузка"),
                            ("unload", "Выгрузка"),
                            ("legal", "Юридический"),
                            ("postal", "Почтовый"),
                        ],
                        default="load",
                        max_length=8,
                    ),
                ),
                (
                    "place",
                    models.CharField(
                        blank=True, max_length=255, verbose_name="Место / компания"
                    ),
                ),
                ("city", models.CharField(blank=True, max_length=255)),
                ("street", models.CharField(blank=True, max_length=255)),
                ("postal_code", models.CharField(blank=True, max_length=16)),
                (
                    "lat",
                    models.DecimalField(
                        blank=True, decimal_places=6, max_digits=9, null=True
                    ),
                ),
                (
                    "lng",
                    models.DecimalField(
                        blank=True, decimal_places=6, max_digits=9, null=True
                    ),
                ),
                ("contact", models.CharField(blank=True, max_length=255)),
                ("note", models.TextField(blank=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "ordering": ["id"],
            },
        ),
        migrations.CreateModel(
            name="ServiceTemplate",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                ("name", models.CharField(max_length=255)),
                ("is_active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "ordering": ["name", "id"],
            },
        ),
        migrations.AddField(
            model_name="consignment",
            name="attributes",
            field=models.ManyToManyField(
                blank=True,
                help_text="Значения справочника cargo_attribute (опасный, скоропортящийся...)",
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="consignment",
            name="cargo_value",
            field=models.DecimalField(
                blank=True,
                decimal_places=2,
                max_digits=14,
                null=True,
                validators=[django.core.validators.MinValueValidator(0)],
            ),
        ),
        migrations.AddField(
            model_name="consignment",
            name="cargo_value_currency",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника currency",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="consignment",
            name="container_number",
            field=models.CharField(blank=True, max_length=64),
        ),
        migrations.AddField(
            model_name="consignment",
            name="insurance",
            field=models.CharField(
                blank=True, max_length=255, verbose_name="Страховка"
            ),
        ),
        migrations.AddField(
            model_name="consignment",
            name="temperature",
            field=models.CharField(
                blank=True,
                help_text="Как в заявке: +4, +5,+10, -18",
                max_length=32,
                verbose_name="Температурный режим",
            ),
        ),
        migrations.AddField(
            model_name="consignment",
            name="waybill",
            field=models.CharField(blank=True, max_length=64, verbose_name="Накладная"),
        ),
        migrations.AddField(
            model_name="consignmentpoint",
            name="place",
            field=models.CharField(
                blank=True,
                help_text="Склад, терминал, компания",
                max_length=255,
                verbose_name="Место / компания",
            ),
        ),
        migrations.AddField(
            model_name="order",
            name="order_date",
            field=models.DateField(
                blank=True,
                help_text="Дата заказа клиента (из его заявки); пусто - не указана",
                null=True,
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="category_ref",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника service_category",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="comment",
            field=models.TextField(blank=True),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="expense_currency",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника currency",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="expense_price",
            field=models.DecimalField(
                blank=True,
                decimal_places=2,
                max_digits=14,
                null=True,
                validators=[django.core.validators.MinValueValidator(0)],
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="expense_qty",
            field=models.DecimalField(
                decimal_places=3,
                default=1,
                max_digits=14,
                validators=[django.core.validators.MinValueValidator(0)],
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="expense_rate",
            field=models.DecimalField(
                decimal_places=6,
                default=1,
                max_digits=14,
                validators=[django.core.validators.MinValueValidator(0)],
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="expense_vat",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника vat_rate",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="income_currency",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника currency",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="income_price",
            field=models.DecimalField(
                blank=True,
                decimal_places=2,
                max_digits=14,
                null=True,
                validators=[django.core.validators.MinValueValidator(0)],
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="income_qty",
            field=models.DecimalField(
                decimal_places=3,
                default=1,
                max_digits=14,
                validators=[django.core.validators.MinValueValidator(0)],
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="income_rate",
            field=models.DecimalField(
                decimal_places=6,
                default=1,
                max_digits=14,
                validators=[django.core.validators.MinValueValidator(0)],
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="income_unit",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника service_unit",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="income_vat",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника vat_rate",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="subcategory",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника service_subcategory",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="trip",
            name="carrier_contact",
            field=models.ForeignKey(
                blank=True,
                help_text="Контакт именно этого перевозчика",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="forwarding.contact",
            ),
        ),
        migrations.AddField(
            model_name="trip",
            name="carrier_ref",
            field=models.CharField(
                blank=True,
                help_text="Чтобы сверяться по номеру перевозчика, а не по нашему",
                max_length=64,
                verbose_name="Номер в системе перевозчика",
            ),
        ),
        migrations.AddField(
            model_name="trip",
            name="driver_phone",
            field=models.CharField(blank=True, max_length=32),
        ),
        migrations.AddField(
            model_name="trip",
            name="forwarder",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.AddField(
            model_name="trip",
            name="load_method",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника loading_method",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="trip",
            name="note",
            field=models.TextField(blank=True),
        ),
        migrations.AddField(
            model_name="trip",
            name="own_transport",
            field=models.BooleanField(
                default=False,
                help_text="Везём сами: перевозчик не нужен (собственный транспорт)",
            ),
        ),
        migrations.AddField(
            model_name="trip",
            name="trailer_plate",
            field=models.CharField(blank=True, max_length=32),
        ),
        migrations.AddField(
            model_name="trip",
            name="transport_type",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника transport_type",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="trip",
            name="unload_method",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника loading_method",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="trip",
            name="vat_rate",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника vat_rate",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddConstraint(
            model_name="consignment",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    ("cargo_value__isnull", True),
                    ("cargo_value__gte", 0),
                    _connector="OR",
                ),
                name="consignment_value_gte_0",
            ),
        ),
        migrations.AddField(
            model_name="consignmentbox",
            name="company",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.company",
            ),
        ),
        migrations.AddField(
            model_name="consignmentbox",
            name="consignment",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="boxes",
                to="forwarding.consignment",
            ),
        ),
        migrations.AddField(
            model_name="consignmentbox",
            name="package_type",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника packaging",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="partyaddress",
            name="carrier",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="addresses",
                to="forwarding.carrier",
            ),
        ),
        migrations.AddField(
            model_name="partyaddress",
            name="client",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="addresses",
                to="forwarding.client",
            ),
        ),
        migrations.AddField(
            model_name="partyaddress",
            name="company",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.company",
            ),
        ),
        migrations.AddField(
            model_name="partyaddress",
            name="country",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника country",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="servicetemplate",
            name="category",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника service_category",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="servicetemplate",
            name="company",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.company",
            ),
        ),
        migrations.AddField(
            model_name="servicetemplate",
            name="currency",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника currency",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="servicetemplate",
            name="subcategory",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника service_subcategory",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="servicetemplate",
            name="unit",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника service_unit",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="servicetemplate",
            name="vat_rate",
            field=models.ForeignKey(
                blank=True,
                help_text="Значение справочника vat_rate",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="core.handbookvalue",
            ),
        ),
        migrations.AddField(
            model_name="orderservice",
            name="template",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="+",
                to="forwarding.servicetemplate",
            ),
        ),
        migrations.AddIndex(
            model_name="consignmentbox",
            index=models.Index(
                fields=["consignment", "id"], name="consbox_consignment_idx"
            ),
        ),
        migrations.AddConstraint(
            model_name="consignmentbox",
            constraint=models.CheckConstraint(
                condition=models.Q(("quantity__gte", 1)), name="consbox_quantity_gte_1"
            ),
        ),
        migrations.AddConstraint(
            model_name="partyaddress",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    models.Q(("client__isnull", False), ("carrier__isnull", True)),
                    models.Q(("client__isnull", True), ("carrier__isnull", False)),
                    _connector="OR",
                ),
                name="partyaddress_exactly_one_parent",
            ),
        ),
        migrations.AddConstraint(
            model_name="servicetemplate",
            constraint=models.UniqueConstraint(
                fields=("company", "name"), name="servicetemplate_name_uniq"
            ),
        ),
        EnableRLS("forwarding.ConsignmentBox"),
        EnableRLS("forwarding.PartyAddress"),
        EnableRLS("forwarding.ServiceTemplate"),
    ]
