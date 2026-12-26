from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import OuterRef, Subquery
from django.utils import timezone
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from apps.billing import events, limits
from apps.billing.models import BillingEvent
from apps.core import password_setup
from apps.core.api_permissions import SectionPermissionMixin, permission_required
from apps.core.audit import snapshot
from apps.core.audit.mixins import AuditedMixin
from apps.core.audit.models import AuditLog
from apps.core.audit.services import log_login
from apps.core.handbooks.models import HandbookValue
from apps.core.models import Department, LegalEntity, Membership, Role
from apps.core.permission_guard import ensure_can_grant
from apps.core.permissions_catalog import ADMIN_ROLE_NAME
from apps.core.phone import normalize_phone
from apps.core.tenancy import get_current_company_id

from .auth import LoginThrottle, memberships_of

User = get_user_model()
ATTACH_ERROR = "Пользователь уже зарегистрирован; для добавления нужен его действующий пароль"
FORBIDDEN_FIELDS = ("platform_role", "is_platform_admin", "is_staff", "is_superuser")


class MemberAttachThrottle(UserRateThrottle):
    scope = "member_attach"


class MembershipSerializer(serializers.ModelSerializer):
    email = serializers.EmailField(source="user.email", read_only=True)
    phone = serializers.CharField(source="user.phone", read_only=True)
    full_name = serializers.CharField(source="user.full_name", read_only=True)
    user_id = serializers.IntegerField(read_only=True)
    role_name = serializers.CharField(source="role.name", read_only=True, default=None)
    position_name = serializers.CharField(source="position.name", read_only=True, default=None)
    # состав отделов: id отделов сотрудника (прежнее поле department - первый из них)
    departments = serializers.PrimaryKeyRelatedField(many=True, read_only=True)
    # последний вход в эту компанию (из журнала входов) и признак «это вы»
    last_login = serializers.SerializerMethodField()
    is_me = serializers.SerializerMethodField()
    # сотрудник приглашён и ещё не задал пароль по ссылке
    invite_pending = serializers.SerializerMethodField()

    class Meta:
        model = Membership
        fields = [
            "id",
            "user_id",
            "email",
            "phone",
            "full_name",
            "role",
            "role_name",
            "department",
            "departments",
            "position",
            "position_name",
            "contact_phone",
            "orders_scope",
            "default_legal_entity",
            "is_active",
            "last_login",
            "is_me",
            "invite_pending",
        ]

    def get_invite_pending(self, obj):
        return not obj.user.has_usable_password()

    def get_last_login(self, obj):
        value = getattr(obj, "last_login_at", None)
        return value.isoformat() if value else None

    def get_is_me(self, obj):
        request = self.context.get("request")
        return bool(request and obj.user_id == request.user.pk)


# Менеджеры выбираются лениво (на запросе), чтобы не требовать контекст компании при импорте.
class _RoleField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return Role.objects.all()


class _DepartmentField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return Department.objects.all()


def _reject_forbidden(initial):
    bad = [k for k in FORBIDDEN_FIELDS if k in initial]
    if bad:
        raise serializers.ValidationError({k: "Это поле нельзя менять через API" for k in bad})


class _PositionField(serializers.PrimaryKeyRelatedField):
    """Должность - значение справочника employee_position (активное или прежнее)."""

    def get_queryset(self):
        return HandbookValue.objects.filter(handbook__code="employee_position")


class _LegalEntityField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return LegalEntity.objects.all()


class _DepartmentsField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return Department.objects.all()


class _CardFieldsMixin(serializers.Serializer):
    """Поля карточки сотрудника (одинаковые при создании и правке)."""

    position = _PositionField(queryset=HandbookValue.objects, required=False, allow_null=True)
    contact_phone = serializers.CharField(max_length=32, required=False, allow_blank=True)
    orders_scope = serializers.ChoiceField(choices=["all", "departments"], required=False)
    departments = _DepartmentsField(many=True, required=False, queryset=Department.objects)
    default_legal_entity = _LegalEntityField(
        queryset=LegalEntity.objects, required=False, allow_null=True
    )


class MembershipCreateSerializer(_CardFieldsMixin):
    login = serializers.CharField()
    password = serializers.CharField(required=False, trim_whitespace=False, write_only=True)
    # приглашение: пароль не задаётся, сотрудник выбирает его сам по одноразовой ссылке
    invite = serializers.BooleanField(required=False, default=False)
    full_name = serializers.CharField(required=False, allow_blank=True, default="")
    role = _RoleField(queryset=Role.objects)
    department = _DepartmentField(queryset=Department.objects, required=False, allow_null=True)

    def validate(self, attrs):
        _reject_forbidden(self.initial_data)
        return attrs

    def validate_login(self, value):
        value = value.strip()
        if "@" in value:
            return value.lower()
        try:
            return normalize_phone(value)
        except ValueError:
            raise serializers.ValidationError("Некорректный номер телефона") from None


class MembershipUpdateSerializer(_CardFieldsMixin):
    role = _RoleField(queryset=Role.objects, required=False)
    department = _DepartmentField(queryset=Department.objects, required=False, allow_null=True)
    is_active = serializers.BooleanField(required=False)
    # имя и пароль меняются только у аккаунта, который состоит в одной этой компании
    full_name = serializers.CharField(max_length=255, required=False, allow_blank=True)
    new_password = serializers.CharField(required=False, trim_whitespace=False, write_only=True)

    def validate(self, attrs):
        _reject_forbidden(self.initial_data)
        return attrs


def apply_card_fields(membership, data):
    """Записывает поля карточки сотрудника; первый из отделов остаётся «основным» (department)."""
    for name in ("position", "contact_phone", "orders_scope", "default_legal_entity"):
        if name in data:
            setattr(membership, name, data[name])
    if "departments" in data:
        membership._departments_after = list(data["departments"])
        membership.department = data["departments"][0] if data["departments"] else None
    elif "department" in data:
        membership.department = data["department"]
        membership._departments_after = [data["department"]] if data["department"] else []


def ensure_own_scope(membership, data):
    """Видимость своих заказов и свои отделы меняет другой сотрудник с правом на это; самому
    можно только сузить. Администратора компании ограничение не касается."""
    if _is_admin(membership):
        return
    mine = set(membership.departments.values_list("pk", flat=True))
    wanted = data.get("departments")
    if wanted is None and "department" in data:
        wanted = [data["department"]] if data["department"] else []
    wider = data.get("orders_scope", membership.orders_scope) == "all"
    if (wider and membership.orders_scope != "all") or (
        wanted is not None
        and membership.orders_scope != "all"
        and {d.pk for d in wanted} - mine
    ):
        raise PermissionDenied("Нельзя расширить собственный доступ к заказам")


def save_departments(membership):
    """Состав отделов после сохранения членства (если он менялся)."""
    after = getattr(membership, "_departments_after", None)
    if after is not None:
        membership.departments.set(after)


def enforce_user_limit(company_id):
    """Лимит max_users по активным членствам; блокировка компании против гонок."""
    limits.check(company_id, "max_users")  # +1 к использованию против лимита тарифа


def _is_admin(membership):
    return (
        membership.role is not None
        and membership.role.name == ADMIN_ROLE_NAME
        and (membership.role.is_system)
    )


class MembershipViewSet(
    AuditedMixin,
    SectionPermissionMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    permission_section = "users"
    pagination_class = None

    def get_permissions(self):
        if getattr(self, "action", None) in ("terminate_session", "invite"):
            return [permission_required("users.update")()]
        return super().get_permissions()

    def get_throttles(self):
        # подбор чужого пароля через «добавить существующего» ограничиваем по сотруднику
        if self.action == "create":
            # счётчик по логину общий со входом
            return [MemberAttachThrottle(), LoginThrottle()]
        return super().get_throttles()

    def get_queryset(self):
        # Membership не TenantModel: фильтр по компании токена обязателен
        return (
            Membership.objects.filter(company_id=get_current_company_id())
            .select_related("user", "role", "position")
            .prefetch_related("departments")
            .annotate(
                last_login_at=Subquery(
                    AuditLog.objects.filter(action="login", user_id=OuterRef("user_id"))
                    .order_by("-created_at")
                    .values("created_at")[:1]
                )
            )
            .order_by("id")
        )

    def get_serializer_class(self):
        if self.action == "create":
            return MembershipCreateSerializer
        if self.action in ("update", "partial_update"):
            return MembershipUpdateSerializer
        return MembershipSerializer

    def create(self, request, *args, **kwargs):
        ser = MembershipCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        ensure_can_grant(request.membership, data["role"].permissions)
        login = data["login"]
        field = "email" if "@" in login else "phone"
        company_id = get_current_company_id()
        with transaction.atomic():
            enforce_user_limit(company_id)
            user = User.objects.filter(**{field: login}).first()
            attached = user is not None
            password = data.get("password")
            invite = data["invite"] and user is None
            if not password and not invite:
                raise serializers.ValidationError({"password": "Укажите пароль"})
            if user is None and invite:
                user = User.objects.create_user(
                    password=None, full_name=data["full_name"], **{field: login}
                )
            elif user is None:
                try:
                    validate_password(
                        password,
                        user=User(full_name=data["full_name"], **{field: login}),
                    )
                except DjangoValidationError as exc:
                    raise serializers.ValidationError({"password": list(exc.messages)}) from None
                user = User.objects.create_user(
                    password=password, full_name=data["full_name"], **{field: login}
                )
            elif Membership.objects.filter(user=user, company_id=company_id).exists():
                raise serializers.ValidationError({"login": "Пользователь уже в компании"})
            elif not (user.is_active and user.check_password(password)):
                # согласие владельца аккаунта: нужен его действующий пароль; какая именно
                # проверка не прошла (нет аккаунта/неактивен/пароль) не раскрываем
                first = memberships_of(user).order_by("id").first()
                if first is not None:
                    log_login(
                        request, user, first.company_id,
                        {"reason": "attach_refused"}, action="login_failed",
                    )  # fmt: skip
                # ответом, а не исключением: оно откатило бы запись в журнал
                return Response({"login": [ATTACH_ERROR]}, status=status.HTTP_400_BAD_REQUEST)
            try:
                with transaction.atomic():
                    membership = Membership(
                        user=user,
                        company_id=company_id,
                        role=data["role"],
                        department=data.get("department"),
                    )
                    apply_card_fields(membership, data)
                    membership.save()
                    save_departments(membership)
            except IntegrityError:
                raise serializers.ValidationError(
                    {"login": "Пользователь уже в компании"}
                ) from None
        self.audit_created(membership)
        membership = self.get_queryset().get(pk=membership.pk)
        out = MembershipSerializer(membership, context=self.get_serializer_context()).data
        if invite:
            out["invite"] = self._issue_invite(user)
        if attached:
            # профиль чужого аккаунта (телефон, имя, второй логин) не раскрываем
            out = {
                key: out[key]
                for key in ("id", "user_id", "role", "role_name", "department", "is_active")
            }
            out["login"] = login
        return Response(out, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        with transaction.atomic():
            # блокируем активных администраторов компании, чтобы две правки не обошли защиту
            admins = list(
                Membership.objects.select_for_update()
                .filter(
                    company_id=get_current_company_id(),
                    is_active=True,
                    role__name=ADMIN_ROLE_NAME,
                    role__is_system=True,
                )
                .values_list("pk", flat=True)
            )
            instance = self.get_object()
            ser = MembershipUpdateSerializer(data=request.data, partial=partial)
            ser.is_valid(raise_exception=True)
            data = ser.validated_data
            actor = request.membership
            # управлять можно только сотрудниками, чья ТЕКУЩАЯ роль в пределах своих прав
            if instance.role is not None:
                ensure_can_grant(actor, instance.role.permissions)
            if instance.pk == actor.pk:
                if "role" in data and data["role"] != instance.role:
                    raise PermissionDenied("Нельзя менять собственную роль")
                if data.get("is_active") is False:
                    raise PermissionDenied("Нельзя отключить самого себя")
                ensure_own_scope(instance, data)
            if "role" in data and data["role"] != instance.role:
                ensure_can_grant(actor, data["role"].permissions)
            if data.get("is_active") is True and not instance.is_active:
                if data.get("role", instance.role) is not None:
                    ensure_can_grant(actor, data.get("role", instance.role).permissions)
                enforce_user_limit(instance.company_id)
            was_admin = instance.is_active and _is_admin(instance)
            new_role = data.get("role", instance.role)
            new_active = data.get("is_active", instance.is_active)
            still_admin = (
                new_active
                and new_role is not None
                and (new_role.name == ADMIN_ROLE_NAME and new_role.is_system)
            )
            if was_admin and not still_admin and not [p for p in admins if p != instance.pk]:
                raise serializers.ValidationError(
                    {"detail": "Нельзя отключить или понизить последнего администратора"}
                )
            before = snapshot(instance)
            if "role" in data:
                instance.role = data["role"]
            if "is_active" in data:
                instance.is_active = data["is_active"]
            apply_card_fields(instance, data)
            self._update_account(instance, data)
            instance.save()
            save_departments(instance)
            self.audit_updated(before, instance)
        instance = self.get_queryset().get(pk=instance.pk)
        return Response(MembershipSerializer(instance, context=self.get_serializer_context()).data)

    @staticmethod
    def _update_account(membership, data):
        """Имя и пароль сотрудника: только если аккаунт состоит в одной этой компании (аккаунт
        общий для компаний, чужие данные через карточку не правятся)."""
        if "full_name" not in data and "new_password" not in data:
            return
        user = membership.user
        if user.is_platform_admin or Membership.objects.filter(user=user).count() != 1:
            raise serializers.ValidationError(
                {
                    "detail": "Имя и пароль можно менять только у сотрудника, "
                    "который состоит в одной компании"
                }
            )
        if "full_name" in data:
            user.full_name = data["full_name"].strip()
        if data.get("new_password"):
            try:
                validate_password(data["new_password"], user=user)
            except DjangoValidationError as exc:
                raise serializers.ValidationError({"new_password": list(exc.messages)}) from None
            user.set_password(data["new_password"])  # прежние токены сотрудника отзываются
        user.save()

    @staticmethod
    def _issue_invite(user) -> dict:
        """Части одноразовой ссылки установки пароля; адрес приложения собирает клиент."""
        uid, token = password_setup.make_link_parts(user)
        events.record(BillingEvent.AUTH, user.pk, "password_link_issued", {}, None)
        return {
            "uid": uid,
            "token": token,
            "expires_in_hours": max(1, round(settings.PASSWORD_RESET_TIMEOUT / 3600)),
        }

    @action(detail=True, methods=["post"], url_path="invite")
    def invite(self, request, pk=None):
        """Новая ссылка установки пароля для сотрудника (приглашение или сброс пароля). Только для
        аккаунта, который состоит в одной этой компании: общий аккаунт чужой компании не трогаем.
        Прежний пароль действует, пока сотрудник не задаст новый."""
        instance = self.get_object()
        if instance.role is not None:
            ensure_can_grant(request.membership, instance.role.permissions)
        user = instance.user
        if (
            user.is_platform_admin
            or not user.is_active
            or Membership.objects.filter(user=user).count() != 1
        ):
            raise serializers.ValidationError(
                {"detail": "Ссылку можно выдать только сотруднику, который состоит в одной компании"}
            )
        return Response(self._issue_invite(user))

    @action(detail=True, methods=["post"], url_path="terminate-session")
    def terminate_session(self, request, pk=None):
        """Завершить сессию сотрудника: выданные ему токены перестают действовать, при следующем
        запросе он увидит экран входа. Себя завершать нельзя - для этого есть «Выйти»."""
        instance = self.get_object()
        if instance.pk == request.membership.pk:
            raise PermissionDenied("Нельзя завершить собственную сессию: используйте «Выйти»")
        if instance.role is not None:
            ensure_can_grant(request.membership, instance.role.permissions)
        user = instance.user
        if user.is_platform_admin:
            raise PermissionDenied("Сессию платформенного аккаунта завершить нельзя")
        user.tokens_valid_after = timezone.now()
        user.save(update_fields=["tokens_valid_after"])
        return Response({"detail": "ok"})
