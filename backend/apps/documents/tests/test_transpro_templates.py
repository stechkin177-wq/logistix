"""Шаблоны, перенесённые из TransPRO (apps/documents/imports/transpro/*.json).

Каждый ключ шаблона есть в каталоге меток своего вида, шаблон чистый и собирается на
тестовом контексте без пропусков; значения, для которых добавлены поля, подставляются.
"""

import json
from pathlib import Path

import pytest

from apps.documents import catalog, editing, htmlrender
from apps.documents.models import KINDS

SOURCE = Path(__file__).resolve().parents[1] / "imports" / "transpro"
FILES = {p.stem: json.loads(p.read_text()) for p in sorted(SOURCE.glob("*.json"))}
PARTS = ("body_html", "header_html", "footer_html")

# ключи, ради которых добавлены поля (реквизиты юрлица, дата договора, условия, прицеп)
EXPECTED = {
    "contract": {"company.city", "company.signer_name", "company.signer_genitive", "company.bic"},
    "order_request": {
        "order.contract_date", "order.transport_condition", "company.signer_name",
        "company.signer_position",
    },
    "carrier_order": {"company.signer_name", "company.signer_position"},
    "act": {"company.signer_name", "company.signer_position"},
    "invoice_print": {
        "company.bic", "company.kbe", "company.payment_code", "company.phone",
        "company.signer_name", "company.signer_position",
    },
    "cmr": {"trip.trailer_plate"},
    "letter": {"company.phone", "company.email", "company.signer_name", "company.signer_position"},
}  # fmt: skip


def _keys(src: dict) -> set[str]:
    return set().union(*(htmlrender.used_keys(src[p]) for p in PARTS))


def test_every_kind_has_template():
    # акт сверки - собственный вид (поставщик finance), в TransPRO его нет
    assert set(FILES) == set(KINDS) - {"reconcile_act"}
    assert all(FILES[k]["kind"] == k for k in FILES)


@pytest.mark.parametrize("kind", sorted(FILES))
def test_template_keys_are_in_catalog(kind):
    names = {p["name"] for p in catalog.placeholders(kind)}
    names |= {n.rsplit("[]", 1)[0] for n in names if "[]" in n}  # списки data-repeat
    keys = _keys(FILES[kind])
    # внутри повтора used_keys даёт и короткое имя поля ({{name}}), и полное (a.list[].name);
    # служебные поля строки (@n, @index) в каталог не входят
    full = {k for k in keys if ("." in k or k in names) and "@" not in k}
    missing = {k for k in full if k not in names}
    assert missing == set(), (kind, missing)


@pytest.mark.parametrize("kind", sorted(FILES))
def test_new_requisite_keys_are_used(kind):
    assert EXPECTED[kind] <= _keys(FILES[kind]), kind


@pytest.mark.parametrize("kind", sorted(FILES))
def test_template_renders_with_sample_context(kind):
    # как при загрузке командой import_transpro_templates: содержимое проходит очистку
    content = editing.clean_content({k: FILES[kind][k] for k in (*PARTS, "css", "page")})
    missing: set = set()
    page = htmlrender.build_page(
        content, catalog.sample_context(kind, "ru"), language="ru", missing=missing
    )
    assert missing == set(), (kind, missing)
    assert "{{" not in page
    if "company.signer_name" in EXPECTED[kind]:
        assert "Иванов И. И." in page
