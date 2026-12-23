"""The apps send the version of the consent text they show; it must be the server's (ADR-0021)."""

from __future__ import annotations

import re
from pathlib import Path

from buddy_coach.consent.domain import CURRENT_VERSIONS

CLIENT = Path(__file__).resolve().parents[4] / "packages" / "api-client" / "src" / "index.ts"


def test_the_apps_show_the_current_consent_texts() -> None:
    block = re.search(
        r"CONSENT_TEXT_VERSIONS: Record<ConsentPurpose, number> = \{(.*?)\};",
        CLIENT.read_text(encoding="utf-8"),
        re.DOTALL,
    )
    assert block, "CONSENT_TEXT_VERSIONS was not found in the API client"
    shown = {name: int(version) for name, version in re.findall(r"(\w+): (\d+)", block.group(1))}
    assert shown == {purpose.value: version for purpose, version in CURRENT_VERSIONS.items()}
