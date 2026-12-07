"""Готовые шаблоны писем для новой компании (можно менять и удалять в «Настройки → Почта»)."""

# (название, тема, текст, нужен модуль «Экспедирование»)
DEFAULT_TEMPLATES = [
    (
        "Счёт клиенту",
        "Счёт {{ invoice_number }}",
        "Здравствуйте!\n\nНаправляем счёт {{ invoice_number }} на сумму {{ invoice_amount }}. "
        "Срок оплаты: {{ invoice_due_date }}.\n\nС уважением,\n{{ company_name }}",
        False,
    ),
    (
        "Заявка перевозчику",
        "Заявка на перевозку {{ trip_number }}",
        "Здравствуйте, {{ carrier_name }}!\n\nНаправляем заявку на перевозку {{ trip_number }}.\n"
        "Маршрут: {{ route }}\nДата погрузки: {{ loading_date }}\n"
        "Водитель: {{ driver_name }}\nТранспорт: {{ vehicle_plate }}\n\n"
        "Просим подтвердить получение.\n\nС уважением,\n{{ company_name }}",
        True,
    ),
    (
        "Напоминание об оплате",
        "Напоминание об оплате счёта {{ invoice_number }}",
        "Здравствуйте!\n\nНапоминаем об оплате счёта {{ invoice_number }} на сумму "
        "{{ invoice_amount }} (срок оплаты: {{ invoice_due_date }}). "
        "Если оплата уже произведена, просим не учитывать это письмо.\n\n"
        "С уважением,\n{{ company_name }}",
        False,
    ),
    (
        "Подтверждение заказа",
        "Заказ {{ order_number }} принят",
        "Здравствуйте, {{ client_name }}!\n\nПодтверждаем заказ {{ order_number }}.\n"
        "Маршрут: {{ route }}\nДата погрузки: {{ loading_date }}\n\n"
        "С уважением,\n{{ company_name }}",
        False,
    ),
]


def seed_default_templates(company, *, forwarding: bool) -> None:
    """Кладёт готовые шаблоны в компанию без шаблонов (вызывать в контексте компании)."""
    from .models import MailTemplate

    if MailTemplate.objects.exists():
        return
    for name, subject, body, needs_forwarding in DEFAULT_TEMPLATES:
        if needs_forwarding and not forwarding:
            continue
        MailTemplate.objects.create(company=company, name=name, subject=subject, body=body)
