"""Мастер первого запуска: GET /api/company/setup/ и POST /api/company/setup/dismiss/ (company.update)."""

from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.permissions import subscription_state
from apps.core import setup_guide
from apps.core.api.session import effective_modules
from apps.core.api_permissions import permission_required
from apps.core.models import UserInterface


def _dismissed(request) -> bool:
    return UserInterface.objects.filter(
        user=request.user, company_id=request.membership.company_id, setup_dismissed=True
    ).exists()


def _payload(request) -> dict:
    sub, _ = subscription_state(request)
    company = request.membership.company
    return setup_guide.build(company, effective_modules(company, sub.plan), _dismissed(request))


class CompanySetupView(APIView):
    def get_permissions(self):
        return [permission_required("company.update")()]

    def get(self, request):
        return Response(_payload(request))


class CompanySetupDismissView(APIView):
    def get_permissions(self):
        return [permission_required("company.update")()]

    def post(self, request):
        row, _ = UserInterface.objects.get_or_create(
            user=request.user, company_id=request.membership.company_id
        )
        if not row.setup_dismissed:
            row.setup_dismissed = True
            row.save(update_fields=["setup_dismissed", "updated_at"])
        return Response(_payload(request))
