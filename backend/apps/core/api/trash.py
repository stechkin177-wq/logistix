from django.db import IntegrityError, transaction
from django.http import Http404
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import audit, trash
from apps.core.api_permissions import permission_required
from apps.core.pagination import StandardPagination


def _permissions(request) -> set[str]:
    membership = getattr(request, "membership", None)
    role = membership.role if membership is not None else None
    return set(role.permissions) if role is not None else set()


class TrashListView(APIView):
    """Удалённые объекты текущей компании по зарегистрированным типам (право trash.view
    и право типа). Параметры: code - тип, q - поиск по названию и второй строке. В ответ,
    кроме страницы, входит counts - число записей по каждому доступному типу (с учётом q, без
    учёта code), чтобы показать счётчики в фильтре."""

    permission_classes = [permission_required("trash.view")]

    def get(self, request):
        granted = _permissions(request)
        wanted = request.query_params.get("code")
        query = request.query_params.get("q", "").strip().casefold()
        entries = []  # (deleted_at, code, pk) - лёгкие кортежи, подписи берём только для страницы
        counts: dict[str, int] = {}
        for code, (model, permission) in trash.registered().items():
            if permission not in granted:
                continue
            if query:
                found = [
                    (obj.deleted_at, code, obj.pk)
                    for obj in _visible(code, model.trash.all(), granted)
                    if query in f"{obj} {trash.subtitle(obj)}".casefold()
                ]
            else:
                found = [
                    (deleted_at, code, pk)
                    for pk, deleted_at in _visible(code, model.trash.all(), granted).values_list(
                        "pk", "deleted_at"
                    )
                ]
            counts[code] = len(found)
            if not wanted or code == wanted:
                entries.extend(found)
        entries.sort(key=lambda e: (e[0], e[1], e[2]), reverse=True)
        paginator = StandardPagination()
        page = paginator.paginate_queryset(entries, request, view=self)
        by_code: dict[str, list] = {}
        for _, code, pk in page:
            by_code.setdefault(code, []).append(pk)
        objects = {}
        for code, pks in by_code.items():
            model = trash.get(code)[0]
            objects.update({(code, o.pk): o for o in model.trash.filter(pk__in=pks)})
        results = []
        for deleted_at, code, pk in page:
            obj = objects.get((code, pk))
            results.append(
                {
                    "code": code,
                    "id": pk,
                    "label": str(obj) if obj is not None else "",
                    "subtitle": trash.subtitle(obj) if obj is not None else "",
                    "deleted_at": deleted_at,
                    # причина, по которой запись сейчас не восстановить (пусто - можно)
                    "restore_blocker": trash.restore_reason(obj) if obj is not None else "",
                }
            )
        response = paginator.get_paginated_response(results)
        response.data["counts"] = counts
        return response


def _visible(code, queryset, granted):
    """Дополнительное сужение по стороне: договор в корзине виден тем, у кого есть право
    документов и право на его сторону (клиента или перевозчика)."""
    if code == "contracts":
        if "clients.view" not in granted:
            queryset = queryset.filter(client__isnull=True)
        if "carriers.view" not in granted:
            queryset = queryset.filter(carrier__isnull=True)
    return queryset


class TrashRestoreView(APIView):
    """Восстановление: нужны trash.update И право типа (permission из register)."""

    permission_classes = [permission_required("trash.update")]

    def post(self, request, code, pk):
        entry = trash.get(code)
        if entry is None:
            raise Http404
        model, permission = entry
        if permission not in _permissions(request):
            raise PermissionDenied()
        try:
            pk = model._meta.pk.to_python(pk)
            obj = _visible(code, model.trash.filter(pk=pk), _permissions(request)).first()
        except Exception:  # noqa: BLE001 - нечисловой/некорректный id = нет такого объекта
            raise Http404 from None
        if obj is None:
            raise Http404
        blocker = getattr(obj, "restore_blocker", None)  # модель может запретить восстановление
        if blocker is not None and (reason := blocker()):
            return Response({"detail": reason}, status=status.HTTP_409_CONFLICT)
        try:
            with transaction.atomic():
                obj.restore()
                audit.log("restore", obj, request.user, ip=audit.client_ip(request))
        except IntegrityError:
            return Response(
                {"detail": "Конфликт: восстановление нарушает уникальность данных"},
                status=status.HTTP_409_CONFLICT,
            )
        return Response({"code": code, "id": obj.pk, "label": str(obj)})
