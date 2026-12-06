"""Стартовые HTML-шаблоны: все виды × ru/kk рендерятся, чистые, чеклист выполнен."""

import pytest

from apps.core.services import create_company_with_defaults
from apps.core.tenancy import tenant_context
from apps.documents import catalog, checklist, htmlrender
from apps.documents.models import KINDS, DocumentTemplate
from apps.documents.sanitize import check_css, sanitize_html
from apps.documents.starters import DISCLAIMER, STARTER_NAMES, starter_content

KEY_VALUES = {
    "contract": ["ДОК-2026-001", "123456789012"],
    "order_request": ["З-2026-0042", "Д-15/2026", "20000"],
    "carrier_order": ["ДОК-2026-001", "Р-2026-0017", "123ABC02", "900000.00"],
    "act": ["ДОК-2026-001", "СЧ-2026-0100", "1250000.50"],
    "invoice_print": ["СЧ-2026-0100", "KZ12722S000012345678", "133928.62"],
    "cmr": ["ДОК-2026-001", "Р-2026-0017", "123ABC02", "33"],
    "letter": ["ДОК-2026-001"],
    "reconcile_act": ["ДОК-2026-001", "1250000.50"],
}
PARAMS = [(k, lang) for k in sorted(KINDS) for lang in ("ru", "kk")]


@pytest.mark.parametrize(("kind", "lang"), PARAMS)
def test_starter_renders_with_sample_context(kind, lang):
    content = starter_content(kind, lang)
    missing = set()
    page = htmlrender.build_page(
        content, catalog.sample_context(kind, lang), language=lang, missing=missing
    )
    assert missing == set(), missing
    assert "{{" not in page and "data-repeat" not in page
    for value in KEY_VALUES[kind]:
        assert value in page, (kind, lang, value)
    assert DISCLAIMER[lang] in page
    assert f'lang="{lang}"' in page


@pytest.mark.parametrize(("kind", "lang"), PARAMS)
def test_starter_is_clean_and_complete(kind, lang):
    content = starter_content(kind, lang)
    for field in ("body_html", "header_html", "footer_html"):
        assert sanitize_html(content[field]) == content[field]
    assert check_css(content["css"]) == content["css"]
    result = checklist.evaluate(
        kind, content["body_html"], content["header_html"], content["footer_html"]
    )
    assert result["ok_count"] == result["total"], result


@pytest.mark.parametrize("kind", sorted(KINDS))
def test_kazakh_differs_from_russian(kind):
    assert starter_content(kind, "kk")["body_html"] != starter_content(kind, "ru")["body_html"]
    assert set(STARTER_NAMES[kind]) == {"ru", "kk"}
    assert starter_content(kind, "en") == starter_content(kind, "ru")  # запасной - русский


def test_repeat_rows_render_all_items():
    ctx = catalog.sample_context("act")
    ctx["invoice"]["items"] = [
        {"n": str(i), "title": f"Услуга-{i}", "amount_net": str(i * 100)} for i in range(1, 6)
    ]
    page = htmlrender.build_page(starter_content("act"), ctx)
    assert all(f"Услуга-{i}" in page for i in range(1, 6))


@pytest.mark.django_db
def test_kazakh_company_gets_both_sets(django_user_model):
    owner = django_user_model.objects.create_user(email="kk@example.com", password="pw-12345-xyz")
    company = create_company_with_defaults("Қазақ", owner, ["forwarding"])
    company.language = "kk"
    company.save()
    from apps.documents.starter import seed_starter_templates

    seed_starter_templates(company)
    with tenant_context(company.id):
        assert DocumentTemplate.objects.filter(language="ru", is_active=True).count() == 8
        kk = DocumentTemplate.objects.filter(language="kk", is_active=True)
        assert kk.count() == 8
        assert all(t.current_version.format == "html" for t in kk)
        assert kk.get(kind="act").name == "Орындалған жұмыстар актісі"
