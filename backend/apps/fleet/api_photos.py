"""API фото осмотров и ремонтов: список, загрузка, просмотр, удаление."""

from django.http import HttpResponseRedirect
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import ModuleRequired

from . import photos
from .api_maintenance import Base
from .models import Inspection, Photo, ServiceRecord


def _target(params):
    """Цель из параметров: осмотр или ремонт (ровно одно)."""
    ins, rep = params.get("inspection"), params.get("repair")
    if bool(ins) == bool(rep) or not str(ins or rep).isdigit():
        raise ValidationError({"target": "Укажите осмотр или ремонт"})
    if ins:
        return {"inspection": get_object_or_404(Inspection, pk=int(ins))}
    return {"repair": get_object_or_404(ServiceRecord, pk=int(rep), kind=ServiceRecord.REPAIR)}


class PhotosView(Base):
    parser_classes = [MultiPartParser, FormParser]

    def get(self, request):
        qs = Photo.objects.filter(**_target(request.query_params))
        return Response({"results": [photos.photo_json(p) for p in qs]})

    def post(self, request):
        photo = photos.add(
            upload=request.FILES.get("file"), user=request.user, **_target(request.data)
        )
        return Response(photos.photo_json(photo), status=201)


class PhotoDetailView(Base):
    def get(self, request, pk):
        """Файл: из внешнего хранилища - перенаправление на короткую ссылку, иначе копия из базы."""
        photo = get_object_or_404(Photo, pk=pk)
        url = photos.link(photo)
        return HttpResponseRedirect(url) if url else photos.response(photo)

    def delete(self, request, pk):
        photos.remove(get_object_or_404(Photo, pk=pk))
        return Response(status=204)


class DriverInspectionPhotosView(APIView):
    """Водитель добавляет фото к своему осмотру (дефект, одометр)."""

    parser_classes = [MultiPartParser, FormParser]

    def get_permissions(self):
        from apps.drivers.mobile import driver_permissions

        return [*driver_permissions(), ModuleRequired("fleet")()]

    def post(self, request):
        from apps.drivers.mobile import current_driver

        pk = request.data.get("inspection")
        if not str(pk or "").isdigit():
            raise ValidationError({"inspection": "Укажите осмотр"})
        insp = get_object_or_404(Inspection, pk=int(pk), driver=current_driver(request))
        photo = photos.add(upload=request.FILES.get("file"), user=request.user, inspection=insp)
        return Response(photos.photo_json(photo), status=201)
