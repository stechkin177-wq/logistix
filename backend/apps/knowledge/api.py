"""База знаний: /api/knowledge/articles/. Права раздела knowledge (view/create/update/delete).

Список - поиск `q` (все слова должны встретиться в заголовке, категории или тексте), фильтр
`category`; `categories/` - категории с числом статей."""

from django.db.models import Count, Q
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.core.api_permissions import SectionPermissionMixin
from apps.core.audit import services as audit
from apps.core.audit.mixins import AuditedMixin
from apps.core.pagination import StandardPagination

from .models import Article

EXCERPT = 240


def _name(user):
    if user is None:
        return None
    return user.full_name or str(user)


class ArticleSerializer(serializers.ModelSerializer):
    author_name = serializers.SerializerMethodField()
    updated_by_name = serializers.SerializerMethodField()
    excerpt = serializers.SerializerMethodField()

    class Meta:
        model = Article
        fields = [
            "id", "title", "category", "body", "excerpt", "author_name", "updated_by_name",
            "created_at", "updated_at",
        ]  # fmt: skip
        read_only_fields = [
            "id",
            "excerpt",
            "author_name",
            "updated_by_name",
            "created_at",
            "updated_at",
        ]

    def get_author_name(self, obj):
        return _name(obj.author)

    def get_updated_by_name(self, obj):
        return _name(obj.updated_by)

    def get_excerpt(self, obj):
        text = " ".join(obj.body.split())
        return text if len(text) <= EXCERPT else text[:EXCERPT].rstrip() + "…"

    def to_internal_value(self, data):
        if hasattr(data, "items"):
            data = {
                k: v.strip() if isinstance(v, str) and k != "body" else v for k, v in data.items()
            }
        return super().to_internal_value(data)

    def validate_title(self, value):
        if not value:
            raise serializers.ValidationError("Напишите заголовок")
        return value

    def validate_body(self, value):
        if len(value) > Article.MAX_BODY:
            raise serializers.ValidationError(f"Текст не длиннее {Article.MAX_BODY} символов")
        return value


class ArticleListSerializer(ArticleSerializer):
    """В списке текста целиком нет: только отрывок (текст открывается в статье)."""

    class Meta(ArticleSerializer.Meta):
        fields = [f for f in ArticleSerializer.Meta.fields if f != "body"]


class ArticleViewSet(AuditedMixin, SectionPermissionMixin, viewsets.ModelViewSet):
    permission_section = "knowledge"
    _action_map = {**SectionPermissionMixin._action_map, "categories": "view"}
    pagination_class = StandardPagination
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_serializer_class(self):
        return ArticleListSerializer if self.action == "list" else ArticleSerializer

    def get_queryset(self):
        qs = Article.objects.select_related("author", "updated_by")
        params = self.request.query_params
        category = params.get("category")
        if category is not None and category != "":
            qs = qs.filter(category=category)
        if params.get("uncategorized") == "1":
            qs = qs.filter(category="")
        for word in (params.get("q") or "").split():
            qs = qs.filter(
                Q(title__icontains=word) | Q(category__icontains=word) | Q(body__icontains=word)
            )
        return qs

    def get_create_kwargs(self, serializer):
        return {"author": self.request.user, "updated_by": self.request.user}

    def perform_update(self, serializer):
        before = audit.snapshot(serializer.instance)
        serializer.save(updated_by=self.request.user)
        self.audit_updated(before, serializer.instance)

    @action(detail=False, methods=["get"])
    def categories(self, request):
        rows = Article.objects.values("category").annotate(count=Count("id")).order_by("category")
        return Response([{"name": r["category"], "count": r["count"]} for r in rows])
