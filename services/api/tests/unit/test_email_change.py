"""Rules and mails of changing the account's address (ADR-0037)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import pytest

from buddy_coach.identity.domain import (
    EMAIL_UNDO_WINDOW,
    LIMITS,
    MFA_RECOVERY_WAIT,
    AttemptAction,
)
from buddy_coach.identity.mails import (
    email_change_asked_mail,
    email_changed_mail,
    email_code_mail,
    email_reserved_mail,
    email_taken_mail,
    email_undo_mail,
    email_undone_mail,
)

TO = "athlete@example.com"
UNTIL = datetime(2027, 1, 8, 9, 30, tzinfo=UTC)


def test_the_limits_are_those_of_the_backup_address() -> None:
    assert LIMITS[AttemptAction.EMAIL_CHANGE] == LIMITS[AttemptAction.BACKUP_EMAIL]


def test_a_recovery_started_after_a_change_cannot_outrun_the_undo() -> None:
    """A recovery needs at least as long as the previous address can undo the change."""
    assert MFA_RECOVERY_WAIT >= EMAIL_UNDO_WINDOW


@pytest.mark.parametrize("locale", ["en", "de", "mk"])
def test_the_mails_say_what_to_do_and_never_spell_out_an_address(locale: Any) -> None:
    code = email_code_mail(TO, "042317", locale)
    undo = email_undo_mail(TO, "042317", locale)
    asked = email_change_asked_mail(TO, "n***@example.org", locale)
    changed = email_changed_mail(TO, "n***@example.org", "a***@example.com", UNTIL, locale)
    reserved = email_reserved_mail(TO, UNTIL, locale)
    mails = [code, undo, asked, changed, reserved]
    mails += [email_taken_mail(TO, locale), email_undone_mail(TO, locale)]

    assert "    042317\n" in code.body
    assert "    042317\n" in undo.body
    assert "n***@example.org" in asked.body
    assert "n***@example.org" in changed.body
    assert "a***@example.com" in changed.body
    assert "2027-01-08 09:30 UTC" in changed.body
    assert "2027-01-08 09:30 UTC" in reserved.body
    for mail in mails:
        assert not any(c.isdigit() for c in mail.subject)
        assert "{" not in mail.body
        assert TO not in mail.body
        assert "ß" not in mail.body
