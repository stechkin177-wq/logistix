"""Редактор ролей на сайте знает все права сервера: иначе сохранение роли теряло бы их."""

import re
from pathlib import Path

from apps.core.permissions_catalog import ACTIONS, ALL_PERMISSIONS, SECTIONS

CATALOG = Path(__file__).resolve().parents[4] / "web/src/features/settings/roles/catalog.ts"


def test_role_editor_knows_every_permission():
    source = CATALOG.read_text(encoding="utf8")

    def block(name):
        return re.findall(r"'([a-z_.]+)'", re.search(rf"{name} = \[(.*?)\]", source, re.S)[1])

    assert block("SECTIONS") == SECTIONS
    codes = {f"{s}.{a}" for s in SECTIONS for a in ACTIONS}
    codes |= {c for c in re.findall(r"'([a-z_]+\.[a-z_]+)'", source)}
    assert codes == set(ALL_PERMISSIONS)
