from django.db import migrations, models


class Migration(migrations.Migration):
    """Строки услуг заказа удаляются мягко (уходят в корзину): поле deleted_at, а частичные
    уникальные ограничения (одна базовая строка, одна строка на рейс) не учитывают удалённые."""

    dependencies = [
        ("forwarding", "0022_carrier_vehicles"),
    ]

    operations = [
        migrations.AddField(
            model_name="orderservice",
            name="deleted_at",
            field=models.DateTimeField(blank=True, db_index=True, null=True),
        ),
        migrations.RemoveConstraint(
            model_name="orderservice", name="orderservice_one_base_uniq"
        ),
        migrations.RemoveConstraint(
            model_name="orderservice", name="orderservice_order_trip_uniq"
        ),
        migrations.AddConstraint(
            model_name="orderservice",
            constraint=models.UniqueConstraint(
                fields=("order",),
                condition=models.Q(("deleted_at__isnull", True), ("is_base", True)),
                name="orderservice_one_base_uniq",
            ),
        ),
        migrations.AddConstraint(
            model_name="orderservice",
            constraint=models.UniqueConstraint(
                fields=("order", "trip"),
                condition=models.Q(("deleted_at__isnull", True), ("trip__isnull", False)),
                name="orderservice_order_trip_uniq",
            ),
        ),
    ]
