"""Rules of the identity module: e-mail codes, attempt limits (ADR-0011) and the second factor
(ADR-0017)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from enum import StrEnum

CODE_DIGITS = 6
CODE_TTL = timedelta(minutes=15)
CODE_MAX_ATTEMPTS = 5  # wrong guesses before a code is burned
CODE_RESEND_COOLDOWN = timedelta(seconds=60)
UNVERIFIED_ACCOUNT_TTL = timedelta(days=7)  # then the nightly job deletes the account
MFA_MAX_ATTEMPTS = 5  # wrong second-factor codes before a login or reset challenge is burned
# Two-step login turned on less than this long ago is removed by a password reset with the
# e-mailed code alone (someone who took over the account cannot lock the owner out); older,
# the reset needs the second factor (owner decision, ADR-0017).
MFA_RESET_GRACE = timedelta(days=7)
# Lost phone and recovery codes: a recovery started on the second-factor step lets a password
# reset with the e-mailed code alone remove two-step login after this wait, during which notices
# go to both addresses and a login with the second factor cancels it (owner decision, ADR-0018).
MFA_RECOVERY_WAIT = timedelta(days=7)
# After a change of the account's address the old one stays reserved for the account this long, and
# a password reset with a code sent to it brings it back; the account cannot change its address
# again meanwhile, so nobody can push the owner's address out of reach (ADR-0037).
EMAIL_UNDO_WINDOW = timedelta(days=7)
# An unconfirmed backup or new address goes with the nightly clean-up once its code is long gone;
# unconfirmed authenticator enrolments go after a day; cancelled and completed recoveries stay
# this long for the export, then go too.
UNCONFIRMED_ADDRESS_TTL = CODE_TTL + timedelta(days=1)
UNCONFIRMED_TOTP_TTL = timedelta(days=1)
CLOSED_RECOVERY_RETENTION = timedelta(days=90)
# A refresh token's row goes this long after the token expired, never sooner, also when it was
# revoked: until then a rotated token that comes back must be recognised as stolen (ADR-0024).
# The day covers a server clock that was set back.
EXPIRED_SESSION_RETENTION = timedelta(days=1)
# How long after a rotation an unused successor may be replaced once if the refresh answer was
# lost (e.g. phone killed before saving to Keychain, ADR-0031). Covers overnight plus a skipped day
# while bounding resurrection of an old rotated token on an idle device.
REFRESH_RECOVERY_WINDOW = timedelta(hours=48)


class CodePurpose(StrEnum):
    """What an e-mailed code is for."""

    VERIFY = "verify"
    RESET = "reset"
    BACKUP = "backup"  # confirms the backup address; sent to that address
    # A reset code sent to the backup address: its own code, so the server knows which inbox
    # proved itself (the backup inbox never removes or recovers two-step login, ADR-0018).
    RESET_BACKUP = "reset_bk"
    EMAIL = "email"  # confirms a new address of the account; sent to that address
    # A reset code sent to the address the account had before a change: using it undoes the change.
    UNDO = "undo"


class MfaPurpose(StrEnum):
    """What a second-factor challenge finishes: a login, or a password reset."""

    LOGIN = "login"
    RESET = "reset"
    # A reset proven with the code sent to the backup address: it cannot start a recovery.
    RESET_BACKUP = "reset_bk"
    # A reset proven with the code sent to the previous address: it also undoes the change.
    UNDO = "undo"


class MfaMethod(StrEnum):
    """How the second factor is proven."""

    TOTP = "totp"
    RECOVERY_CODE = "recovery_code"


class AttemptAction(StrEnum):
    """Endpoints with attempt limits."""

    LOGIN = "login"
    REGISTER = "register"
    VERIFY = "verify"
    RESEND = "resend"
    FORGOT = "forgot"
    RESET = "reset"
    DELETE_ACCOUNT = "delete_account"
    MFA = "mfa"
    MFA_MANAGE = "mfa_manage"
    MFA_RECOVERY = "mfa_recovery"
    BACKUP_EMAIL = "backup_email"
    EMAIL_CHANGE = "email_change"
    EXPORT_ARCHIVE = "export_archive"
    COACH_MESSAGE = "coach_message"
    COACH_RED_FLAG = "coach_red_flag"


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
    # A second-factor code after a correct password; the account is the user id in the token.
    AttemptAction.MFA: (Limit(30, _QUARTER), Limit(10, _QUARTER)),
    # Turning 2FA on or off and new recovery codes (each also needs the password).
    AttemptAction.MFA_MANAGE: (Limit(10, _QUARTER), Limit(5, _QUARTER)),
    # Adding, confirming and removing the backup address (each also needs the password or a
    # mailed code).
    AttemptAction.BACKUP_EMAIL: (Limit(10, _QUARTER), Limit(5, _QUARTER)),
    # Asking for a new address of the account and confirming it.
    AttemptAction.EMAIL_CHANGE: (Limit(10, _QUARTER), Limit(5, _QUARTER)),
    # Starting a recovery after a lost phone (each start mails both addresses).
    AttemptAction.MFA_RECOVERY: (Limit(10, _HOUR), Limit(3, _HOUR)),
    # The ZIP data export decrypts every photo of the account (ADR-0019).
    AttemptAction.EXPORT_ARCHIVE: (Limit(10, _HOUR), Limit(3, _HOUR)),
    # A message to the coach: each one is a paid or slow model call (ADR-0021).
    AttemptAction.COACH_MESSAGE: (Limit(120, _QUARTER), Limit(30, _QUARTER)),
    # Messages the Safety Guard answers without a model. Beyond it they are still answered, but
    # only stored when they raise a new flag. Both daily limits together stay below the 500
    # exchanges kept, so repeated replies cannot push a flag in force out of the conversation.
    AttemptAction.COACH_RED_FLAG: (Limit(400, _QUARTER), Limit(100, _QUARTER)),
}
# A second, daily limit per account where guessing pays most: a reset code sets the password,
# and a second-factor code is all that stands between a known password and the account. For the
# coach it bounds the model's cost.
DAILY_ACCOUNT_LIMITS: dict[AttemptAction, Limit] = {
    AttemptAction.RESET: Limit(20, timedelta(days=1)),
    AttemptAction.MFA: Limit(20, timedelta(days=1)),
    AttemptAction.COACH_MESSAGE: Limit(200, timedelta(days=1)),
    AttemptAction.COACH_RED_FLAG: Limit(200, timedelta(days=1)),
}
# Actions whose daily limit counts only failures (``AttemptLimiter.record_failure``), so a user
# who logs in many times a day with the right code is never locked out of a day.
DAILY_COUNTS_FAILURES_ONLY = frozenset({AttemptAction.MFA})
LONGEST_WINDOW = max(
    [limit.window for pair in LIMITS.values() for limit in pair]
    + [limit.window for limit in DAILY_ACCOUNT_LIMITS.values()]
)


def normalise_email(email: str) -> str:
    """Emails are compared case-insensitively and without surrounding spaces."""
    return email.strip().lower()


def mask_email(email: str) -> str:
    """An address shown to its owner without spelling it out: first letter of the name, then
    the domain (``a***@example.com``)."""
    name, _, domain = email.partition("@")
    return f"{name[:1]}***@{domain}"
