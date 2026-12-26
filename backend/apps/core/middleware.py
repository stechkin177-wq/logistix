from django.http import JsonResponse
from django.utils import timezone


class TenantContextMiddleware:
    """Оборачивает запрос в tenant_context(None).

    Аутентификатор DRF выставляет компанию уже внутри view; при выходе из блока
    значение сбрасывается всегда (в том числе при исключении), поэтому между
    запросами в одном потоке/контексте компания не протекает.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        from .tenancy import tenant_context

        # пояс компании включает аутентификатор; здесь он гарантированно сбрасывается после запроса
        with tenant_context(None), timezone.override(timezone.get_default_timezone()):
            return self.get_response(request)


class QueryGuardMiddleware:
    """Параметры адреса, которых не бывает: нулевой символ и «цифры», которые не разбирает int().
    Ответ 400 вместо сбоя в глубине списка."""

    TEXT = {"q", "search"}

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        for key, values in request.GET.lists():
            for value in values:
                odd = key not in self.TEXT and value.isdigit() and not value.isascii()
                if "\x00" in value or odd:
                    body = {key: ["Недопустимое значение"]}
                    return JsonResponse(body, status=400)
        return self.get_response(request)
