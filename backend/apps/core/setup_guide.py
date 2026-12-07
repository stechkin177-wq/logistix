"""Мастер первого запуска («Настройка компании»): какие шаги нужны компании и какие уже сделаны.

Набор шагов зависит от профиля деятельности (по включённым модулям): экспедитор (модуль forwarding) -
реквизиты, шаблоны, сотрудники, почта, нумерация; перевозчик (fleet или drivers) - реквизиты,
техника, водители, роли, шаблоны. Компания с обоими профилями видит объединение. Признак «готово»
вычисляется по данным компании, ничего отдельно не хранится; личный флаг «начать работу» -
UserInterface.setup_dismissed.
"""

from apps.core.models import LegalEntity, Membership, Role
from apps.core.numbering import services as numbering

FORWARDER = "forwarder"
CARRIER = "carrier"

# (ключ, профили, нужный модуль или None); порядок = порядок показа
STEPS = [
    ("legal_entity", {FORWARDER, CARRIER}, None),
    ("vehicles", {CARRIER}, "fleet"),
    ("drivers", {CARRIER}, "drivers"),
    ("staff", {FORWARDER}, None),
    ("roles", {CARRIER}, None),
    ("templates", {FORWARDER, CARRIER}, "documents"),
    ("mail", {FORWARDER}, None),
    ("numbering", {FORWARDER}, None),
]


def profiles_of(modules) -> set[str]:
    found = set()
    if "forwarding" in modules:
        found.add(FORWARDER)
    if {"fleet", "drivers"} & set(modules):
        found.add(CARRIER)
    return found or {FORWARDER}


def _legal_entity_done() -> bool:
    from apps.core.api.legal_entity import LegalEntitySerializer

    entity = LegalEntity.objects.filter(is_default=True).first() or LegalEntity.objects.first()
    return entity is not None and not LegalEntitySerializer(entity).data["missing"]


def _numbering_done() -> bool:
    from apps.core.numbering.models import NumberingRule

    for rule in NumberingRule.objects.all():
        default = numbering.DEFAULTS.get(rule.kind)
        if default and (rule.template != default["template"] or rule.digits != default["digits"]):
            return True
        if rule.next_value > 1:  # счётчик уже двигался или задан вручную
            return True
    return False


def _done(key: str, company_id: int) -> bool:
    if key == "legal_entity":
        return _legal_entity_done()
    if key == "staff":
        return Membership.objects.filter(company_id=company_id, is_active=True).count() > 1
    if key == "roles":
        return Role.objects.filter(company_id=company_id, is_system=False).exists()
    if key == "templates":
        from apps.documents.models import DocumentTemplate

        return DocumentTemplate.objects.filter(is_active=True, hidden_at__isnull=True).exclude(body_html="").exists()
    if key == "mail":
        from apps.mail.models import MailAccount

        return any(a.is_active for a in MailAccount.objects.all())
    if key == "numbering":
        return _numbering_done()
    if key == "vehicles":
        from apps.fleet.models import Vehicle

        return Vehicle.objects.exists()
    if key == "drivers":
        from apps.drivers.models import Driver

        return Driver.objects.exists()
    return False


def build(company, modules, dismissed: bool) -> dict:
    profiles = profiles_of(modules)
    steps = [
        {"key": key, "done": _done(key, company.pk)}
        for key, step_profiles, module in STEPS
        if step_profiles & profiles and (module is None or module in modules)
    ]
    return {
        "profiles": sorted(profiles),
        "steps": steps,
        "done_count": sum(1 for s in steps if s["done"]),
        "total": len(steps),
        "dismissed": dismissed,
    }
