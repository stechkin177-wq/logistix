from apps.core.module_services import enabled_module_codes
from apps.core.tenancy import tenant_context

from .default_templates import seed_default_templates


def on_company_created(sender, company, **kwargs):
    """Обработчик сигнала core.company_created: готовые шаблоны писем новой компании."""
    forwarding = "forwarding" in enabled_module_codes(company.id)
    with tenant_context(company.id):
        seed_default_templates(company, forwarding=forwarding)
