"""Комментарии карточек: /api/comments/<kind>/<id>/.

Чтение - право <раздел>.view объекта, добавление - <раздел>.update (как у меток: пишет тот, кто
правит объект). Удалить комментарий может автор или тот, у кого есть <раздел>.delete."""

from rest_framework import serializers
from rest_framework import status as http_status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import comments as comment_service
from apps.core.api_permissions import permission_required
from apps.core.models import Comment
from apps.core.pagination import StandardPagination


class CommentSerializer(serializers.ModelSerializer):
    author_name = serializers.SerializerMethodField()
    can_delete = serializers.SerializerMethodField()

    class Meta:
        model = Comment
        fields = ["id", "text", "author", "author_name", "created_at", "can_delete"]
        read_only_fields = fields

    def get_author_name(self, obj):
        user = obj.author
        if user is None:
            return None
        return user.full_name or str(user)

    def get_can_delete(self, obj):
        return obj.pk in self.context.get("deletable", set())


def _has(request, view, code: str) -> bool:
    return permission_required(code)().has_permission(request, view)


class SubjectCommentsView(APIView):
    """GET - комментарии объекта (новые сверху, страницами); POST {text} - добавить."""

    def _subject(self, request, kind, pk, need):
        found = comment_service.subject_for(kind, pk, request.membership)
        if found is None:
            raise NotFound("Неизвестный тип объекта")
        model_label, section, obj = found
        if not _has(request, self, f"{section}.{need}"):
            raise PermissionDenied()
        if obj is None:
            raise NotFound("Объект не найден")
        return model_label, section, obj

    def _context(self, request, section, rows):
        can_any = _has(request, self, f"{section}.delete")
        deletable = {c.pk for c in rows if can_any or c.author_id == request.user.pk}
        return {"request": request, "deletable": deletable}

    def get(self, request, kind, pk):
        model_label, section, obj = self._subject(request, kind, pk, "view")
        qs = Comment.objects.filter(subject_type=model_label, subject_id=obj.pk).select_related(
            "author"
        )
        paginator = StandardPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        data = CommentSerializer(page, many=True, context=self._context(request, section, page))
        return paginator.get_paginated_response(data.data)

    def post(self, request, kind, pk):
        model_label, section, obj = self._subject(request, kind, pk, "update")
        text = comment_service.clean_text(request.data.get("text"))
        comment = Comment.objects.create(
            subject_type=model_label, subject_id=obj.pk, author=request.user, text=text
        )
        context = self._context(request, section, [comment])
        return Response(
            CommentSerializer(comment, context=context).data, status=http_status.HTTP_201_CREATED
        )


class CommentDetailView(APIView):
    """DELETE - удалить комментарий (автор или <раздел>.delete)."""

    def delete(self, request, kind, pk, comment_id):
        found = comment_service.subject_for(kind, pk, request.membership)
        if found is None:
            raise NotFound("Неизвестный тип объекта")
        model_label, section, obj = found
        if not _has(request, self, f"{section}.view"):
            raise PermissionDenied()
        comment = Comment.objects.filter(
            pk=comment_id, subject_type=model_label, subject_id=pk
        ).first()
        if obj is None or comment is None:
            raise NotFound("Комментарий не найден")
        if comment.author_id != request.user.pk and not _has(request, self, f"{section}.delete"):
            raise PermissionDenied()
        comment.delete()
        return Response(status=http_status.HTTP_204_NO_CONTENT)
