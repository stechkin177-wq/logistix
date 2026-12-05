from django.db import models

from apps.core.models import TenantModel


class Article(TenantModel):
    """Статья базы знаний компании: инструкции, регламенты, ответы на частые вопросы."""

    MAX_BODY = 50000

    title = models.CharField(max_length=200)
    category = models.CharField(max_length=100, blank=True)
    body = models.TextField(blank=True)
    author = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_by = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["category", "title", "id"]
        indexes = [models.Index(fields=["company", "category"], name="article_category_idx")]

    def __str__(self):
        return self.title
