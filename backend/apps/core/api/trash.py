import time

from django.db import IntegrityError, transaction
from django.http import Http404
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import audit, purge, trash
from apps.core.api_permissions import permission_required
from apps.core.pagination import StandardPagination
from apps.core.visibility import restrict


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
        entries, counts = _entries(request, request.query_params)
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


def _entries(request, params):
    """([(deleted_at, code, pk)], {code: сколько}) - записи корзины, доступные роли, с учётом
    q и code; счётчики - без учёта code."""
    granted = _permissions(request)
    wanted = params.get("code")
    query = str(params.get("q") or "").strip().casefold()
    entries = []  # лёгкие кортежи, подписи берём только для страницы
    counts: dict[str, int] = {}
    for code, (model, permission) in trash.registered().items():
        if permission not in granted:
            continue
        rows = _visible(request, code, model.trash.all(), granted)
        if query:
            found = [
                (obj.deleted_at, code, obj.pk)
                for obj in rows
                if query in f"{obj} {trash.subtitle(obj)}".casefold()
            ]
        else:
            found = [(at, code, pk) for pk, at in rows.values_list("pk", "deleted_at")]
        counts[code] = len(found)
        if not wanted or code == wanted:
            entries.extend(found)
    return entries, counts


def _find(request, code, pk):
    """Запись корзины по типу и id; нет права на тип - 403, нет записи - 404."""
    entry = trash.get(code)
    if entry is None:
        raise Http404
    model, permission = entry
    if permission not in _permissions(request):
        raise PermissionDenied()
    try:
        pk = model._meta.pk.to_python(pk)
        obj = _visible(request, code, model.trash.filter(pk=pk), _permissions(request)).first()
    except Exception:  # noqa: BLE001 - нечисловой/некорректный id = нет такого объекта
        raise Http404 from None
    if obj is None:
        raise Http404
    return obj


def _purge(request, obj) -> None:
    with transaction.atomic():
        audit.log("delete", obj, request.user, {"purged": str(obj)}, ip=audit.client_ip(request))
        purge.purge(obj)


def _visible(request, code, queryset, granted):
    """Дополнительное сужение по стороне: договор в корзине виден тем, у кого есть право
    документов и право на его сторону (клиента или перевозчика)."""
    if code == "contracts":
        if "clients.view" not in granted:
            queryset = queryset.filter(client__isnull=True)
        if "carriers.view" not in granted:
            queryset = queryset.filter(carrier__isnull=True)
    if code == "documents":
        from apps.documents.access import readable

        queryset = readable(queryset, granted)
    return restrict(queryset, request.membership)


class TrashRestoreView(APIView):
    """Восстановление: нужны trash.update И право типа (permission из register)."""

    permission_classes = [permission_required("trash.update")]

    def post(self, request, code, pk):
        obj = _find(request, code, pk)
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


class TrashPurgeView(APIView):
    """Убрать запись из корзины навсегда: trash.delete и право типа. Есть связанные записи - 409."""

    permission_classes = [permission_required("trash.delete")]

    def delete(self, request, code, pk):
        obj = _find(request, code, pk)
        try:
            _purge(request, obj)
        except purge.PurgeBlocked as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TrashEmptyView(APIView):
    """Очистить корзину (или то, что показано фильтром: code, q). Записи, на которые опираются
    действующие, остаются. Ответ: {purged, kept}."""

    permission_classes = [permission_required("trash.delete")]
    TIME_LIMIT = 25  # секунд: остаток убирается повторным нажатием

    def post(self, request):
        left = [(code, pk) for _, code, pk in _entries(request, request.data)[0]]
        purged = 0
        stop = time.monotonic() + self.TIME_LIMIT
        while left:  # клиент стирается после своих заказов: повторяем, пока что-то уходит
            kept = []
            for i, (code, pk) in enumerate(left):
                if time.monotonic() > stop:
                    kept += left[i:]
                    break
                obj = trash.get(code)[0].trash.filter(pk=pk).first()
                if obj is None:  # ушла вместе с другой записью (груз со своим заказом)
                    purged += 1
                    continue
                try:
                    _purge(request, obj)
                    purged += 1
                except purge.PurgeBlocked:
                    kept.append((code, pk))
            if len(kept) == len(left) or time.monotonic() > stop:
                left = kept
                break
            left = kept
        return Response({"purged": purged, "kept": len(left)})
