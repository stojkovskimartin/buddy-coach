"""Rules of the identity module: e-mail codes and attempt limits (ADR-0011)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from enum import StrEnum

CODE_DIGITS = 6
CODE_TTL = timedelta(minutes=15)
CODE_MAX_ATTEMPTS = 5  # wrong guesses before a code is burned
CODE_RESEND_COOLDOWN = timedelta(seconds=60)
UNVERIFIED_ACCOUNT_TTL = timedelta(days=7)  # then the nightly job deletes the account


class CodePurpose(StrEnum):
    """What an e-mailed code is for."""

    VERIFY = "verify"
    RESET = "reset"


class AttemptAction(StrEnum):
    """Endpoints with attempt limits."""

    LOGIN = "login"
    REGISTER = "register"
    VERIFY = "verify"
    RESEND = "resend"
    FORGOT = "forgot"
    RESET = "reset"
    DELETE_ACCOUNT = "delete_account"


@dataclass(frozen=True, slots=True)
class Limit:
    """At most ``count`` attempts per fixed window of ``window``."""

    count: int
    window: timedelta


_QUARTER = timedelta(minutes=15)
_HOUR = timedelta(hours=1)

# (per IP address, per account). An account is the normalised e-mail, or the user id once
# logged in. Generous for people, small against guessing: a 6-digit code also burns after 5
# wrong tries, so about 40 guesses an hour reach one account (1 in 25,000).
LIMITS: dict[AttemptAction, tuple[Limit, Limit]] = {
    AttemptAction.LOGIN: (Limit(30, _QUARTER), Limit(10, _QUARTER)),
    AttemptAction.REGISTER: (Limit(10, _HOUR), Limit(5, _HOUR)),
    AttemptAction.VERIFY: (Limit(30, _QUARTER), Limit(10, _QUARTER)),
    AttemptAction.RESEND: (Limit(10, _HOUR), Limit(5, _HOUR)),
    AttemptAction.FORGOT: (Limit(10, _HOUR), Limit(5, _HOUR)),
    AttemptAction.RESET: (Limit(30, _QUARTER), Limit(10, _QUARTER)),
    AttemptAction.DELETE_ACCOUNT: (Limit(10, _QUARTER), Limit(5, _QUARTER)),
}
# A second, daily limit per account where guessing pays most: a reset code sets the password.
DAILY_ACCOUNT_LIMITS: dict[AttemptAction, Limit] = {
    AttemptAction.RESET: Limit(20, timedelta(days=1)),
}
LONGEST_WINDOW = max(
    [limit.window for pair in LIMITS.values() for limit in pair]
    + [limit.window for limit in DAILY_ACCOUNT_LIMITS.values()]
)


def normalise_email(email: str) -> str:
    """Emails are compared case-insensitively and without surrounding spaces."""
    return email.strip().lower()
