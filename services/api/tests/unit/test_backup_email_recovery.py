"""Rules of the backup address and the recovery after a lost phone (ADR-0018): the masked
address, the wait, the limit and the notice mails."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from buddy_coach.core import clock
from buddy_coach.identity.domain import (
    CLOSED_RECOVERY_RETENTION,
    CODE_TTL,
    LIMITS,
    MFA_RECOVERY_WAIT,
    MFA_RESET_GRACE,
    UNCONFIRMED_ADDRESS_TTL,
    AttemptAction,
    CodePurpose,
    MfaPurpose,
    mask_email,
)
from buddy_coach.identity.mails import (
    backup_removed_mail,
    backup_set_mail,
    backup_verify_mail,
    mail_time,
    mfa_enabled_mail,
    password_reset_mail,
    recovery_cancelled_mail,
    recovery_completed_mail,
    recovery_started_mail,
)

ELIGIBLE = datetime(2026, 12, 21, 9, 30, tzinfo=UTC)


def test_the_backup_address_is_shown_masked() -> None:
    assert mask_email("athlete@example.com") == "a***@example.com"
    assert mask_email("x@example.ch") == "x***@example.ch"
    assert "thlete" not in mask_email("athlete@example.com")


def test_the_recovery_waits_seven_days_like_the_reset_grace() -> None:
    assert timedelta(days=7) == MFA_RECOVERY_WAIT
    assert timedelta(days=7) == MFA_RESET_GRACE


def test_starting_a_recovery_has_a_tight_per_account_limit() -> None:
    per_ip, per_account = LIMITS[AttemptAction.MFA_RECOVERY]
    assert per_account.count <= 3
    assert per_ip.count >= per_account.count


def test_the_backup_code_has_its_own_purpose_that_fits_the_column() -> None:
    assert CodePurpose.BACKUP.value == "backup"
    assert CodePurpose.RESET_BACKUP is not CodePurpose.RESET
    assert all(len(p.value) <= 8 for p in CodePurpose)
    assert all(len(p.value) <= 8 for p in MfaPurpose)


def test_stale_rows_are_kept_long_enough() -> None:
    assert UNCONFIRMED_ADDRESS_TTL > CODE_TTL
    assert timedelta(days=90) == CLOSED_RECOVERY_RETENTION


@pytest.mark.parametrize("locale", ["en", "de", "mk"])
def test_notices_name_the_masked_backup_address(locale: Any) -> None:
    reset = password_reset_mail("a@example.com", "b***@example.org", locale)
    turned_on = mfa_enabled_mail("a@example.com", "b***@example.org", locale)
    without = password_reset_mail("a@example.com", None, locale)
    assert "b***@example.org" in reset.body
    assert "b***@example.org" in turned_on.body
    assert "***" not in without.body


def test_the_clock_is_utc() -> None:
    now = clock.utcnow()
    assert now.tzinfo is UTC
    assert abs(now - datetime.now(UTC)) < timedelta(seconds=5)


@pytest.mark.parametrize("locale", ["en", "de", "mk"])
def test_the_backup_code_mail_carries_the_code_only_in_the_body(locale: Any) -> None:
    message = backup_verify_mail("b@example.com", "042317", locale)
    assert not any(c.isdigit() for c in message.subject)
    assert "    042317\n" in message.body


@pytest.mark.parametrize("locale", ["en", "de", "mk"])
def test_the_recovery_mail_names_the_date(locale: Any) -> None:
    message = recovery_started_mail("a@example.com", ELIGIBLE, locale)
    assert mail_time(ELIGIBLE) == "2026-12-21 09:30 UTC"
    assert "2026-12-21 09:30 UTC" in message.body
    assert not any(c.isdigit() for c in message.subject)


@pytest.mark.parametrize(
    "make",
    [
        backup_set_mail,
        backup_removed_mail,
        lambda to, locale: password_reset_mail(to, None, locale),
        lambda to, locale: mfa_enabled_mail(to, "a***@example.org", locale),
        recovery_cancelled_mail,
        recovery_completed_mail,
    ],
)
@pytest.mark.parametrize("locale", ["en", "de", "mk"])
def test_notices_have_a_neutral_subject_and_no_code(make: Any, locale: Any) -> None:
    message = make("a@example.com", locale)
    assert message.subject in {
        "Buddy Coach security notice",
        "Buddy-Coach-Sicherheitshinweis",
        "Безбедносно известување од Buddy Coach",
    }
    assert "{" not in message.body
    assert not any(len(word) == 6 and word.isdigit() for word in message.body.split())
