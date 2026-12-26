from copy import copy

from django.db import transaction
from django.db.models import Count, ProtectedError
from rest_framework import serializers, status, viewsets
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.core.api_permissions import SectionPermissionMixin
from apps.core.audit.mixins import AuditedMixin
from apps.core.models import Department, Membership, Role
from apps.core.permission_guard import ensure_can_grant
from apps.core.permissions_catalog import ALL_PERMISSIONS, MAIL_RESTRICTION_PERMISSIONS
from apps.core.tenancy import get_current_company_id


class RoleSerializer(serializers.ModelSerializer):
    permissions = serializers.ListField(child=serializers.CharField(), allow_empty=True)
    # сколько активных сотрудников компании имеют роль (для списка ролей)
    members_count = serializers.SerializerMethodField()

    class Meta:
        model = Role
        fields = ["id", "name", "is_system", "permissions", "members_count"]
        read_only_fields = ["id", "is_system", "members_count"]

    def get_members_count(self, obj):
        counts = self.context.get("members_counts")
        if counts is not None:
            return counts.get(obj.pk, 0)
        return obj.memberships.filter(is_active=True).count()

    def validate_name(self, value):
        value = value.strip()
        qs = Role.objects.filter(name=value)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Роль с таким названием уже есть")
        return value

    def validate_permissions(self, value):
        unknown = sorted(set(value) - set(ALL_PERMISSIONS))
        if unknown:
            raise serializers.ValidationError(f"Неизвестные права: {', '.join(unknown)}")
        return list(dict.fromkeys(value))

    def validate(self, attrs):
        if self.instance is not None and self.instance.is_system:
            raise serializers.ValidationError("Системную роль изменять нельзя")
        return attrs


class RoleViewSet(AuditedMixin, SectionPermissionMixin, viewsets.ModelViewSet):
    permission_section = "roles"
    serializer_class = RoleSerializer
    pagination_class = None

    def get_queryset(self):
        return Role.objects.order_by("id")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        if getattr(self, "action", None) == "list":
            counts = (
                Membership.objects.filter(company_id=get_current_company_id(), is_active=True)
                .values("role_id")
                .annotate(n=Count("pk"))
            )
            context["members_counts"] = {row["role_id"]: row["n"] for row in counts}
        return context

    def create(self, request, *args, **kwargs):
        ser = self.get_serializer(data=request.data)
        ser.is_valid(raise_exception=True)
        ensure_can_grant(request.membership, ser.validated_data["permissions"])
        # company берётся из контекста токена, is_system - всегда False
        ser.save(company_id=get_current_company_id(), is_system=False)
        self.audit_created(ser.instance)
        return Response(ser.data, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer):
        # править можно только роль, права которой целиком входят в свои
        ensure_can_grant(self.request.membership, serializer.instance.permissions)
        if "permissions" in serializer.validated_data:
            ensure_can_grant(self.request.membership, serializer.validated_data["permissions"])
            mine = self.request.membership.role_id == serializer.instance.pk
            left = set(serializer.validated_data["permissions"])
            limits = set(serializer.instance.permissions) & set(MAIL_RESTRICTION_PERMISSIONS)
            if mine and limits - left:
                raise PermissionDenied("Нельзя снять ограничение с собственной роли")
        super().perform_update(serializer)

    def destroy(self, request, *args, **kwargs):
        conflict = Response(
            {"detail": "Роль назначена сотрудникам, сначала переназначьте их"},
            status=status.HTTP_409_CONFLICT,
        )
        try:
            return self._destroy(conflict)
        except ProtectedError:
            return conflict

    def _destroy(self, conflict):
        request_membership = self.request.membership
        with transaction.atomic():
            role = self.get_object()
            if role.is_system:
                raise ValidationError({"detail": "Системную роль удалять нельзя"})
            ensure_can_grant(request_membership, role.permissions)
            if role.memberships.exists():
                return conflict
            snapshot = copy(role)
            role.delete()
            self.audit_deleted(snapshot)
        return Response(status=status.HTTP_204_NO_CONTENT)


class DepartmentSerializer(serializers.ModelSerializer):
    # состав отдела: id сотрудников (членств); при записи список заменяет состав целиком
    members = serializers.PrimaryKeyRelatedField(
        many=True, required=False, queryset=Membership.objects.none()
    )
    members_count = serializers.SerializerMethodField()

    class Meta:
        model = Department
        fields = ["id", "name", "members", "members_count"]
        read_only_fields = ["id", "members_count"]

    def get_fields(self):
        fields = super().get_fields()
        fields["members"].child_relation.queryset = Membership.objects.filter(
            company_id=get_current_company_id(), is_active=True
        )
        return fields

    def get_members_count(self, obj):
        return obj.members.filter(is_active=True).count()

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["members"] = list(instance.members.filter(is_active=True).values_list("pk", flat=True))
        return data

    def create(self, validated_data):
        members = validated_data.pop("members", None)
        instance = super().create(validated_data)
        self._set_members(instance, members, self.context["request"].membership)
        return instance

    def update(self, instance, validated_data):
        members = validated_data.pop("members", None)
        instance = super().update(instance, validated_data)
        self._set_members(instance, members, self.context["request"].membership)
        return instance

    @staticmethod
    def _set_members(department, members, actor=None):
        """Состав отдела: сотрудники из списка входят в отдел, остальные выходят из него."""
        if members is None:
            return
        if actor is not None and any(m.pk == actor.pk for m in members):
            from .users import ensure_own_scope

            ensure_own_scope(actor, {"departments": [*actor.departments.all(), department]})
        keep = {m.pk for m in members}
        for membership in Membership.objects.filter(
            company_id=department.company_id, departments=department
        ).exclude(pk__in=keep):
            membership.departments.remove(department)
            if membership.department_id == department.pk:
                first = membership.departments.first()
                membership.department = first
                membership.save(update_fields=["department"])
        for membership in members:
            membership.departments.add(department)
            if membership.department_id is None:
                membership.department = department
                membership.save(update_fields=["department"])

    def validate_name(self, value):
        value = value.strip()
        qs = Department.objects.filter(name=value)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Отдел с таким названием уже есть")
        return value


class DepartmentViewSet(AuditedMixin, SectionPermissionMixin, viewsets.ModelViewSet):
    permission_section = "users"
    serializer_class = DepartmentSerializer
    pagination_class = None

    def get_queryset(self):
        return Department.objects.order_by("id")

    def get_create_kwargs(self, serializer):
        return {"company_id": get_current_company_id()}
