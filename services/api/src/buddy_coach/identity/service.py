"""Identity use cases: register with e-mail verification, login, refresh with rotation, logout,
password reset by code (ADR-0011), the second factor (ADR-0017) and the change of the address
(ADR-0037)."""

from __future__ import annotations

import hmac
import logging
import secrets
import uuid
from collections import Counter
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core import clock
from buddy_coach.core.config import Settings
from buddy_coach.core.errors import (
    AuthenticationError,
    ConflictError,
    DomainError,
    NotFoundError,
    PermissionDeniedError,
    ValidationFailedError,
)
from buddy_coach.core.events import EventBus
from buddy_coach.core.mail import MailLocale, MailMessage, Outbox
from buddy_coach.core.security import (
    DUMMY_PASSWORD_HASH,
    MFA_TOKEN_TTL,
    TokenType,
    UnsealError,
    create_token,
    decode_token,
    derived_key,
    hash_password,
    keyed_hash,
    media_derived_keyring,
    password_needs_rehash,
    seal,
    sha256_hex,
    unseal,
    unseal_with_id,
    verify_password,
)
from buddy_coach.identity.domain import (
    CLOSED_RECOVERY_RETENTION,
    CODE_DIGITS,
    CODE_MAX_ATTEMPTS,
    CODE_RESEND_COOLDOWN,
    CODE_TTL,
    EMAIL_UNDO_WINDOW,
    EXPIRED_SESSION_RETENTION,
    LONGEST_WINDOW,
    MFA_MAX_ATTEMPTS,
    MFA_RECOVERY_WAIT,
    MFA_RESET_GRACE,
    REFRESH_RECOVERY_WINDOW,
    UNCONFIRMED_ADDRESS_TTL,
    UNCONFIRMED_TOTP_TTL,
    CodePurpose,
    MfaMethod,
    MfaPurpose,
    mask_email,
    normalise_email,
)
from buddy_coach.identity.events import UserRegistered
from buddy_coach.identity.mails import (
    account_exists_mail,
    backup_removed_mail,
    backup_set_mail,
    backup_verify_mail,
    email_change_asked_mail,
    email_changed_mail,
    email_code_mail,
    email_reserved_mail,
    email_taken_mail,
    email_undo_mail,
    email_undone_mail,
    mfa_disabled_mail,
    mfa_enabled_mail,
    password_reset_mail,
    recovery_cancelled_mail,
    recovery_code_used_mail,
    recovery_completed_mail,
    recovery_started_mail,
    reset_mail,
    verify_mail,
)
from buddy_coach.identity.models import EmailChange, MfaChallenge, RefreshToken, User
from buddy_coach.identity.repository import IdentityRepository
from buddy_coach.identity.schemas import (
    AccountRecord,
    BackupEmailRecord,
    BackupEmailStatus,
    ClientKind,
    CurrentUser,
    EmailChangeRecord,
    EmailChangeStatus,
    MfaStatusOut,
    RecoveryRecord,
    RecoveryStatus,
    SessionOut,
    SessionRecord,
    TokenPair,
    TwoFactorRecord,
    UserOut,
)
from buddy_coach.identity.totp import (
    looks_like_totp,
    matching_step,
    new_recovery_codes,
    new_secret,
    normalise_recovery_code,
    otpauth_uri,
    recovery_shaped,
    secret_bytes,
)

logger = logging.getLogger(__name__)

INVALID_CREDENTIALS = "Email or password is incorrect."
# Mobile apps often fire two refreshes at once on resume. A token revoked this recently is
# treated as that race, not as theft (same idea as a "reuse interval" in common IdPs).
REFRESH_REUSE_GRACE = timedelta(seconds=10)
_ENDED_REASONS = ("mfa_changed", "reset")
_NON_THEFT_REASONS = ("revoked", *_ENDED_REASONS)
_NON_THEFT_CHILD_REASONS = (*_NON_THEFT_REASONS, "superseded", "logout")


class InvalidPasswordError(PermissionDeniedError):
    """The password confirming a sensitive action is wrong. 403, not 401: a 401 would make the
    client refresh its token and try again."""

    code = "invalid_password"
    title = "Invalid password"


class RegistrationClosedError(PermissionDeniedError):
    """This server takes no new accounts (``BUDDY_REGISTRATION_OPEN=false``)."""

    code = "registration_closed"
    title = "Registration closed"


class EmailNotVerifiedError(PermissionDeniedError):
    """The password is right, but the e-mail address is not confirmed yet: the client shows the
    code screen. Only given after a correct password, so it reveals nothing to a stranger."""

    code = "email_not_verified"
    title = "E-mail not verified"


class InvalidCodeError(DomainError):
    """The code is wrong, expired, used up or was never sent (one answer for all)."""

    code = "invalid_code"
    title = "Invalid code"


class MfaExpiredError(AuthenticationError):
    """The second step's token is expired, used, burned or for another purpose: start again
    with the password (or the reset code)."""

    code = "mfa_expired"
    title = "Second step expired"


class MfaAlreadyEnabledError(ConflictError):
    """Two-step login is already on; turn it off first to set up another app."""

    code = "mfa_already_enabled"
    title = "Two-step login already on"


class MfaNotEnabledError(ConflictError):
    """Two-step login is off, so there is nothing to turn off or renew."""

    code = "mfa_not_enabled"
    title = "Two-step login is off"


class RecoveryNeedsAccountAddressError(PermissionDeniedError):
    """A reset proven with the code sent to the backup address cannot start a recovery: only
    the account's own address (or the password) can."""

    code = "recovery_needs_account_address"
    title = "Use the account's address"


class BackupEmailSameError(ValidationFailedError):
    """The backup address is the account's own address."""

    code = "backup_email_same"
    title = "Same address"


class EmailSameError(ValidationFailedError):
    """The new address is the account's address already."""

    code = "email_same"
    title = "Same address"


class EmailChangedRecentlyError(ConflictError):
    """The address was changed less than EMAIL_UNDO_WINDOW ago: a second change now would let
    someone who took over the account put the owner's own address out of reach."""

    code = "email_changed_recently"
    title = "Address changed recently"


@dataclass(frozen=True, slots=True)
class _Proof:
    """The second factor was proven in the settings; ``left`` is the recovery codes left when
    one was used."""

    left: int | None


@dataclass(frozen=True, slots=True)
class MfaChallengeIssued:
    """The first step was right; the second factor finishes it with ``mfa_token``."""

    mfa_token: str
    expires_in: int


LoginResult = TokenPair | MfaChallengeIssued
"""Tokens, or a challenge when the account has two-step login."""

# Lock order for one account: every path that makes or ends login sessions takes the account's own
# row before any other (`lock_user`, or `get_user_by_email(lock=True)`), and reads what decides
# about the session (password, blocked, two-step login) only then. So a session in the making is
# either seen and ended, or not made. The nightly clean-up takes no account row.
#
# Next, every path that locks or changes its second factor, waiting
# challenges, recovery codes, recovery or backup address first takes its `identity_totp` row
# (`get_totp`, SELECT ... FOR UPDATE). Holding that row serialises those paths, so the rows they
# touch after it (challenges, recovery codes, the open recovery, the backup address) cannot
# deadlock whatever their order. Without a TOTP row (two-step login never set up) nothing is
# locked first; those paths then change one backup-address row at most (an upsert or a delete)
# and take no other lock that could wait on it. Status and export read without locks.

CODE_KEY_LABEL = "buddy-coach/email-codes/v1"
TOTP_KEY_LABEL = "buddy-coach/totp/v1"
RECOVERY_KEY_LABEL = "buddy-coach/recovery-codes/v1"
INVALID_CODE = "The code is wrong or has expired. Ask for a new one."
INVALID_MFA_CODE = "The code is wrong. Enter the current code from your app or a recovery code."
MFA_EXPIRED = "This step has expired. Log in again."


def _recovery_hmac(key: bytes, user_id: uuid.UUID, normalised: str) -> str:
    return keyed_hash(key, f"{user_id}|{normalised}")


def _client_kind(value: str) -> ClientKind:
    if value == "web":
        return "web"
    if value == "mobile":
        return "mobile"
    return "app"


class IdentityService:
    """Account and token use cases. Commits its own transactions. Mails go through ``outbox``,
    only after a commit."""

    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        events: EventBus,
        outbox: Outbox | None = None,
    ) -> None:
        self._session = session
        self._repo = IdentityRepository(session)
        self._settings = settings
        self._events = events
        self._outbox = outbox
        self._code_key = derived_key(settings, CODE_KEY_LABEL)
        self._totp_keys = media_derived_keyring(settings, TOTP_KEY_LABEL)
        self._recovery_keys = media_derived_keyring(settings, RECOVERY_KEY_LABEL)

    async def register(
        self,
        email: str,
        password: str,
        before_commit: Callable[[uuid.UUID], Awaitable[None]] | None = None,
        locale: MailLocale = "en",
    ) -> None:
        """Start a sign-up. The answer is the same whether or not the address has an account,
        and only the inbox tells: a new account gets a verification code; a verified one an
        "account exists" mail. An unverified account takes the new password and consent and gets
        a code (at most one a minute): whoever registered an address first cannot keep it
        without its inbox. Raises RegistrationClosedError if this server takes no new accounts.

        ``before_commit`` runs with the account's id in the same transaction, so what it stores
        (the consent given at sign-up) exists exactly when the account does.
        """
        if not self._settings.registration_open:
            raise RegistrationClosedError("This server does not take new accounts.")
        normalised = normalise_email(email)
        password_hash = hash_password(password)  # also for a taken address: same timing
        existing = await self._repo.get_user_by_email(normalised)
        if existing is not None:
            await self._register_existing(existing, password_hash, before_commit, locale)
            return
        # After the accounts, never before: a change committed in between is then seen here.
        reserved = await self._repo.change_from(normalised, clock.utcnow() - EMAIL_UNDO_WINDOW)
        if reserved is not None and reserved.changed_at is not None:
            await self._look_up_code_anyway(CodePurpose.VERIFY)
            until = reserved.changed_at + EMAIL_UNDO_WINDOW
            self._send(email_reserved_mail(normalised, until, locale))
            return
        try:
            user = await self._repo.add_user(normalised, password_hash)  # flushes
        except IntegrityError:  # a concurrent sign-up with the same address won
            await self._session.rollback()
            existing = await self._repo.get_user_by_email(normalised)
            if existing is not None:
                await self._register_existing(existing, password_hash, before_commit, locale)
            return
        try:
            if before_commit is not None:
                await before_commit(user.id)
            await self._repo.get_code(user.id, CodePurpose.VERIFY)  # same work as for a taken one
            code = await self._new_code(user.id, CodePurpose.VERIFY)
            await self._session.commit()
        except BaseException:  # nothing of the account stays; the caller sees the real error
            await self._session.rollback()
            raise
        self._send(verify_mail(user.email, code, locale))
        await self._events.publish(UserRegistered(user_id=user.id))
        logger.info("user_registered", extra={"user_id": str(user.id)})

    async def verify_email(
        self, email: str, code: str, password: str, *, client_kind: ClientKind = "app"
    ) -> TokenPair:
        """Confirm the address with its code and the account's password, and log in. Raises
        InvalidCodeError (also for a wrong password: one answer for every failure)."""
        user = await self._repo.get_user_by_email(normalise_email(email), lock=True)
        if user is None or not user.is_active:
            verify_password(password, DUMMY_PASSWORD_HASH)  # equalise timing
            await self._look_up_code_anyway(CodePurpose.VERIFY)
            raise InvalidCodeError(INVALID_CODE)
        if not verify_password(password, user.password_hash):
            await self._repo.get_code(user.id, CodePurpose.VERIFY)
            raise InvalidCodeError(INVALID_CODE)
        if await self._repo.has_confirmed_totp(user.id):
            # Never a way around the second factor (an account with 2FA is verified anyway).
            raise InvalidCodeError(INVALID_CODE)
        if not await self._use_code(user.id, CodePurpose.VERIFY, code):
            await self._session.commit()  # the counted attempt
            raise InvalidCodeError(INVALID_CODE)
        user.email_verified_at = user.email_verified_at or clock.utcnow()
        pair = await self._issue_pair(user.id, client_kind=client_kind)
        await self._session.commit()
        logger.info("email_verified", extra={"user_id": str(user.id)})
        return pair

    async def resend_verification(self, email: str, locale: MailLocale = "en") -> None:
        """Send a new verification code if the address has an unverified account (at most one
        per minute). Says nothing either way."""
        user = await self._repo.get_user_by_email(normalise_email(email))
        if user is None or not user.is_active or user.email_verified_at is not None:
            await self._look_up_code_anyway(CodePurpose.VERIFY)
            return
        code = await self._new_code_after_cooldown(user.id, CodePurpose.VERIFY)
        await self._session.commit()
        if code:
            self._send(verify_mail(user.email, code, locale))

    async def forgot_password(self, email: str, locale: MailLocale = "en") -> None:
        """Send a reset code if the address has an account (at most one per minute); the address
        an account had until a change of the last days gets a code that undoes the change. Says
        nothing either way."""
        # Locked: a change of the address either voids this code or is seen below.
        user = await self._repo.get_user_by_email(normalise_email(email), lock=True)
        if user is None:
            change = await self._change_from(normalise_email(email))
            owner = await self._repo.get_user(change.user_id) if change is not None else None
            if change is not None and owner is not None and owner.is_active:
                self._send(
                    email_undo_mail(
                        normalise_email(email),
                        self._undo_code(change),
                        self._undo_until(change),
                        locale,
                    )
                )
        if user is None or not user.is_active:
            await self._look_up_code_anyway(CodePurpose.RESET)
            return
        code = await self._new_code_after_cooldown(user.id, CodePurpose.RESET)
        backup = await self._repo.verified_backup_email(user.id)
        # The backup address gets a code of its own, so a reset tells which inbox proved itself.
        backup_code = (
            await self._new_code_after_cooldown(user.id, CodePurpose.RESET_BACKUP)
            if backup
            else None
        )
        await self._session.commit()
        if code:
            self._send(reset_mail(user.email, code, locale))
        if backup and backup_code:
            self._send(reset_mail(backup, backup_code, locale))

    async def reset_password(
        self, email: str, code: str, new_password: str, locale: MailLocale = "en"
    ) -> MfaChallengeIssued | None:
        """Set a new password with a reset code. The address counts as verified (the code
        reached it) and every refresh token is revoked. Raises InvalidCodeError.

        With two-step login turned on at least MFA_RESET_GRACE ago, the code is used up but
        nothing changes yet: the new password's hash waits on a challenge, returned here, for
        ``complete_reset``. Turned on more recently, the reset also removes it (and says so by
        mail): someone who took over the account and turned it on cannot lock the owner out.
        After a recovery's wait (``start_recovery``) the reset removes it too. Both need the
        code sent to the account's own address: a code from the backup address always leaves
        two-step login to the second factor. Every reset sends a notice to the account's
        addresses. A long code (``is_undo_code``) is the one of the previous address and also
        undoes the change (``_reset_and_undo``)."""
        if self.is_undo_code(code):
            return await self._reset_and_undo(normalise_email(email), code, new_password, locale)
        user = await self._repo.get_user_by_email(normalise_email(email), lock=True)
        if user is None or not user.is_active:
            await self._look_up_code_anyway(CodePurpose.RESET)
            raise InvalidCodeError(INVALID_CODE)
        via_backup = False
        if await self._use_code(user.id, CodePurpose.RESET, code):
            await self._repo.delete_code(user.id, CodePurpose.RESET_BACKUP)
        elif await self._use_code(user.id, CodePurpose.RESET_BACKUP, code):
            via_backup = True
            await self._repo.delete_code(user.id, CodePurpose.RESET)
        else:
            await self._session.commit()  # the counted attempts
            raise InvalidCodeError(INVALID_CODE)
        new_hash = hash_password(new_password)
        now = clock.utcnow()
        factor = await self._repo.get_totp(user.id)  # before the rows below (lock order above)
        confirmed_at = factor.confirmed_at if factor is not None else None
        if confirmed_at is not None and via_backup:
            # The backup inbox never removes or recovers two-step login: the factor decides.
            challenge = await self._new_challenge(user.id, MfaPurpose.RESET_BACKUP, new_hash)
            await self._session.commit()
            return challenge
        recovery = await self._repo.open_recovery(user.id) if confirmed_at is not None else None
        if confirmed_at is not None and now - confirmed_at >= MFA_RESET_GRACE:
            if recovery is None or now < recovery.eligible_at:
                challenge = await self._new_challenge(user.id, MfaPurpose.RESET, new_hash)
                await self._session.commit()
                return challenge
            # The phone and the codes are lost and the wait is over: the inbox is enough now.
            await self._repo.delete_second_factor(user.id)
            recovery.completed_at = now
            await self._apply_reset(user, new_hash)
            await self._session.commit()
            logger.info("mfa_removed_by_recovery", extra={"user_id": str(user.id)})
            await self._notify(user, lambda to: recovery_completed_mail(to, locale))
            return None
        if factor is not None:  # turned on within the grace period, or never confirmed
            await self._repo.delete_second_factor(user.id)
        if recovery is not None:
            recovery.completed_at = now
        await self._apply_reset(user, new_hash)
        await self._session.commit()
        logger.info("password_reset", extra={"user_id": str(user.id)})
        await self._password_reset_notice(user, locale)
        if confirmed_at is not None:
            logger.info("mfa_removed_by_reset", extra={"user_id": str(user.id)})
            await self._notify(user, lambda to: mfa_disabled_mail(to, locale))
        return None

    async def complete_reset(
        self, mfa_token: str, method: MfaMethod, code: str, locale: MailLocale = "en"
    ) -> None:
        """Finish a password reset with the second factor: sets the password kept on the
        challenge and logs out every device. Raises MfaExpiredError or InvalidCodeError."""
        challenge, user = await self._open_challenge(
            mfa_token, (MfaPurpose.RESET, MfaPurpose.RESET_BACKUP, MfaPurpose.UNDO)
        )
        undo = None
        if challenge.purpose == MfaPurpose.UNDO.value:
            undo = await self._repo.get_email_change(user.id)
            if undo is None or not self._undo_open(undo):
                raise MfaExpiredError(MFA_EXPIRED)
        left = await self._prove_for_challenge(challenge, method, code)
        new_hash = challenge.new_password_hash
        if new_hash is None:  # never stored without one; refuse rather than guess
            raise MfaExpiredError(MFA_EXPIRED)
        cancelled = await self._cancel_open_recovery(user.id)
        replaced = user.email
        if undo is not None:
            await self._put_address_back(user, undo)
        await self._apply_reset(user, new_hash)
        await self._session.commit()
        logger.info("password_reset", extra={"user_id": str(user.id)})
        if undo is not None:
            await self._undone_notice(user, replaced, locale)
        else:
            await self._password_reset_notice(user, locale)
        await self._after_second_factor(user, left, cancelled, locale)

    async def mfa_limit_account(self, mfa_token: str) -> str | None:
        """Whose attempt limit a second-factor code counts for. Undoing a change of the address has
        a limit of its own: only the previous inbox gets that far, so nobody who knows just the
        password can use it up with logins."""
        try:
            claims = decode_token(mfa_token, TokenType.MFA, self._settings)
        except AuthenticationError:
            return None
        purpose = await self._repo.challenge_purpose(sha256_hex(claims.jti))
        undo = purpose == MfaPurpose.UNDO.value
        return f"{claims.subject}|undo" if undo else str(claims.subject)

    def is_undo_code(self, code: str) -> bool:
        """Whether a typed reset code has the long shape of the codes that undo a change of the
        address. Its shape alone decides, never the address: nothing is revealed."""
        return normalise_recovery_code(code) is not None

    def mfa_subject(self, mfa_token: str) -> uuid.UUID | None:
        """The account an ``mfa_token`` names, for its attempt limit; None if it is invalid."""
        try:
            return decode_token(mfa_token, TokenType.MFA, self._settings).subject
        except AuthenticationError:
            return None

    async def complete_login(
        self,
        mfa_token: str,
        method: MfaMethod,
        code: str,
        locale: MailLocale = "en",
        *,
        client_kind: ClientKind = "app",
    ) -> TokenPair:
        """Finish a login with the second factor and issue a token pair. A wrong code counts;
        the challenge is burned after 5. Raises MfaExpiredError or InvalidCodeError."""
        challenge, user = await self._open_challenge(mfa_token, (MfaPurpose.LOGIN,))
        left = await self._prove_for_challenge(challenge, method, code)
        cancelled = await self._cancel_open_recovery(user.id)  # the owner still has the factor
        await self._repo.delete_challenges(user.id)  # other waiting steps are no longer needed
        pair = await self._issue_pair(user.id, client_kind=client_kind)
        await self._session.commit()
        await self._after_second_factor(user, left, cancelled, locale)
        return pair

    async def start_recovery(self, mfa_token: str, locale: MailLocale = "en") -> datetime:
        """The phone and the recovery codes are lost: open a recovery for the account of a
        waiting login or reset step (so only after the password, or a reset code, and a
        confirmed address), and return from when a password reset with the e-mailed code alone
        removes two-step login. Notices with that date go to the account's addresses. An open
        recovery is kept as it is (same date, no new mails). The step is used up either way.
        A reset proven with the backup address's code cannot start one. Raises MfaExpiredError
        or RecoveryNeedsAccountAddressError."""
        challenge, user = await self._open_challenge(mfa_token, None)  # TOTP row locked first
        if not await self._repo.has_confirmed_totp(user.id):
            raise MfaExpiredError(MFA_EXPIRED)
        if challenge.purpose in (MfaPurpose.RESET_BACKUP.value, MfaPurpose.UNDO.value):
            raise RecoveryNeedsAccountAddressError(
                "Ask for a reset code to the account's own address to start this."
            )
        await self._repo.delete_challenge(challenge.jti_hash)
        existing = await self._repo.open_recovery(user.id)
        if existing is not None:
            await self._session.commit()
            return existing.eligible_at
        now = clock.utcnow()
        eligible_at = now + MFA_RECOVERY_WAIT
        if not await self._repo.add_recovery(user.id, now, eligible_at):  # opened meanwhile
            opened = await self._repo.open_recovery(user.id)
            await self._session.commit()
            return opened.eligible_at if opened is not None else eligible_at
        await self._session.commit()
        logger.info("mfa_recovery_started", extra={"user_id": str(challenge.user_id)})
        await self._notify(user, lambda to: recovery_started_mail(to, eligible_at, locale))
        return eligible_at

    async def cancel_recovery(self, user_id: uuid.UUID, locale: MailLocale = "en") -> None:
        """Cancel the account's open recovery, if any (the owner, logged in); notices go to the
        account's addresses."""
        user = await self.get_user(user_id)
        await self._repo.get_totp(user_id)  # lock order: the TOTP row first
        cancelled = await self._cancel_open_recovery(user_id)
        await self._session.commit()
        if cancelled:
            await self._after_second_factor(user, None, True, locale)

    async def mfa_status(self, user_id: uuid.UUID) -> MfaStatusOut:
        """Whether two-step login is on, how many recovery codes are left, the backup address
        (masked) and an open recovery."""
        totp = await self._repo.has_confirmed_totp(user_id)
        codes_left = await self._repo.count_recovery_codes(user_id)
        backup = await self._repo.get_backup_email(user_id, lock=False)
        recovery = await self._repo.open_recovery(user_id, lock=False)
        return MfaStatusOut(
            totp=totp,
            recovery_codes_left=codes_left,
            backup_email=BackupEmailStatus(
                address=mask_email(backup.email), verified=backup.verified_at is not None
            )
            if backup is not None
            else None,
            recovery=RecoveryStatus(
                requested_at=recovery.requested_at, eligible_at=recovery.eligible_at
            )
            if recovery is not None
            else None,
        )

    async def set_backup_email(
        self,
        user_id: uuid.UUID,
        email: str,
        password: str,
        code: str | None,
        locale: MailLocale = "en",
    ) -> None:
        """Add or replace the backup address (the password, and a code from the app or a
        recovery code while two-step login is on). It gets a code to confirm it and no other
        mail until then; the account's addresses get a notice. Raises InvalidPasswordError,
        InvalidCodeError or BackupEmailSameError."""
        user = await self._user_with_password(user_id, password)
        normalised = normalise_email(email)
        if normalised == user.email:
            raise BackupEmailSameError("The backup address must differ from the account's.")
        proof = await self._prove_if_enabled(user_id, code)
        cancelled = proof is not None and await self._cancel_open_recovery(user_id)
        previous = await self._repo.verified_backup_email(user_id)
        await self._repo.put_backup_email(user_id, normalised, clock.utcnow())
        new_code = await self._new_code(user_id, CodePurpose.BACKUP)
        await self._session.commit()
        logger.info("backup_email_set", extra={"user_id": str(user_id)})
        self._send(backup_verify_mail(normalised, new_code, locale))
        for address in (user.email, previous):
            if address:
                self._send(backup_set_mail(address, locale))
        await self._after_second_factor(user, proof.left if proof else None, cancelled, locale)

    async def verify_backup_email(
        self, user_id: uuid.UUID, session_id: uuid.UUID | None, code: str
    ) -> None:
        """Confirm the backup address with the code sent to it, from a session that has not
        ended. Raises AuthenticationError or InvalidCodeError."""
        await self._lock_with_live_session(user_id, session_id)
        await self._repo.get_totp(user_id)  # lock order: the TOTP row first
        backup = await self._repo.get_backup_email(user_id)
        if backup is None or backup.verified_at is not None:
            raise InvalidCodeError(INVALID_CODE)
        if not await self._use_code(user_id, CodePurpose.BACKUP, code):
            await self._session.commit()  # the counted attempt
            raise InvalidCodeError(INVALID_CODE)
        backup.verified_at = clock.utcnow()
        await self._session.commit()
        logger.info("backup_email_verified", extra={"user_id": str(user_id)})

    async def remove_backup_email(
        self, user_id: uuid.UUID, password: str, code: str | None, locale: MailLocale = "en"
    ) -> None:
        """Remove the backup address (the password, and a code while two-step login is on);
        the account's address and the removed one, if it was confirmed, get a notice. Raises
        InvalidPasswordError or InvalidCodeError."""
        user = await self._user_with_password(user_id, password)
        proof = await self._prove_if_enabled(user_id, code)
        cancelled = proof is not None and await self._cancel_open_recovery(user_id)
        backup = await self._repo.get_backup_email(user_id)
        removed = backup.email if backup is not None and backup.verified_at is not None else None
        if backup is not None:
            await self._forget_backup_email(user_id)
        await self._session.commit()
        if backup is not None:
            logger.info("backup_email_removed", extra={"user_id": str(user_id)})
            for address in (user.email, removed):
                if address:
                    self._send(backup_removed_mail(address, locale))
        await self._after_second_factor(user, proof.left if proof else None, cancelled, locale)

    async def account(self, user_id: uuid.UUID) -> UserOut:
        """The account as its owner sees it, with a change of the address that waits for its code
        or can still be undone."""
        user = await self.get_user(user_id)
        change = await self._repo.get_email_change(user_id)
        status = None
        if change is not None and (change.changed_at is None or self._undo_open(change)):
            status = EmailChangeStatus(
                new_address=mask_email(change.new_email),
                undo_until=change.changed_at + EMAIL_UNDO_WINDOW if change.changed_at else None,
            )
        return UserOut(
            id=user.id,
            email=user.email,
            is_active=user.is_active,
            created_at=user.created_at,
            email_change=status,
        )

    async def request_email_change(
        self,
        user_id: uuid.UUID,
        email: str,
        password: str,
        code: str | None,
        locale: MailLocale = "en",
    ) -> None:
        """Ask for another address of the account (the password, and a code from the app or a
        recovery code while two-step login is on). Nothing changes until ``confirm_email_change``;
        the account's addresses get a notice. An address of another account, or reserved for one,
        gets a mail that says so instead of the code, and the answer is the same: only its inbox
        tells. Raises InvalidPasswordError, EmailSameError, EmailChangedRecentlyError or
        InvalidCodeError."""
        user = await self._user_with_password(user_id, password)
        normalised = normalise_email(email)
        if normalised == user.email:
            raise EmailSameError("This is already the address of the account.")
        change = await self._repo.get_email_change(user_id)
        if change is not None and self._undo_open(change):
            raise EmailChangedRecentlyError("The address was changed less than 7 days ago.")
        proof = await self._prove_if_enabled(user_id, code)
        cancelled = proof is not None and await self._cancel_open_recovery(user_id)
        now = clock.utcnow()
        taken = await self._repo.address_in_use(normalised, now - EMAIL_UNDO_WINDOW)
        # Stored and given a code also when it is taken: the same work and the same status.
        await self._repo.put_email_change(user_id, normalised, now)
        new_code = await self._new_code(user_id, CodePurpose.EMAIL)
        await self._session.commit()
        logger.info("email_change_requested", extra={"user_id": str(user_id)})
        masked = mask_email(normalised)
        await self._notify(user, lambda to: email_change_asked_mail(to, masked, locale))
        self._send(
            email_taken_mail(normalised, locale)
            if taken
            else email_code_mail(normalised, new_code, locale)
        )
        await self._after_second_factor(user, proof.left if proof else None, cancelled, locale)

    async def confirm_email_change(
        self,
        user_id: uuid.UUID,
        session_id: uuid.UUID | None,
        code: str,
        locale: MailLocale = "en",
    ) -> None:
        """Change the address with the code sent to the new one. Every other session ends, codes
        and waiting steps from before stop working (the previous inbox may have them), and an open
        recovery is cancelled. The previous address and the confirmed backup address get a notice;
        for EMAIL_UNDO_WINDOW the code in the previous address's notice undoes it. Raises
        AuthenticationError when this session has ended, and InvalidCodeError, also when another
        account took the address in the meantime."""
        user, session = await self._lock_with_live_session(user_id, session_id)
        await self._repo.get_totp(user_id)
        change = await self._repo.get_email_change(user_id)
        if change is None or change.changed_at is not None:
            raise InvalidCodeError(INVALID_CODE)
        if not await self._use_code(user_id, CodePurpose.EMAIL, code):
            await self._session.commit()  # the counted attempt
            raise InvalidCodeError(INVALID_CODE)
        now = clock.utcnow()
        old, new = user.email, change.new_email
        if await self._repo.address_in_use(
            new, now - EMAIL_UNDO_WINDOW
        ) or not await self._repo.set_user_email(user_id, new):
            await self._session.commit()  # the code is used up; asking again tells the inbox
            raise InvalidCodeError(INVALID_CODE)
        user.email_verified_at = now
        change.old_email = old
        change.changed_at = now
        cancelled = await self._cancel_open_recovery(user_id)
        backup = await self._repo.get_backup_email(user_id)
        told_backup = None
        if backup is not None and backup.email == new:  # no second address any more
            await self._forget_backup_email(user_id)
        elif backup is not None and backup.verified_at is not None:
            told_backup = backup.email
        await self._repo.delete_code(user_id, CodePurpose.RESET)
        await self._repo.delete_code(user_id, CodePurpose.RESET_BACKUP)
        await self._repo.delete_challenges(user_id)
        await self._repo.revoke_other_sessions(user_id, session, now)
        await self._session.commit()
        logger.info("email_changed", extra={"user_id": str(user_id)})
        masked, until = (mask_email(new), mask_email(old)), now + EMAIL_UNDO_WINDOW
        self._send(email_changed_mail(old, *masked, until, self._undo_code(change), locale))
        if told_backup is not None:
            self._send(email_changed_mail(told_backup, *masked, until, None, locale))
        await self._after_second_factor(user, None, cancelled, locale)

    async def start_totp(self, user_id: uuid.UUID, password: str) -> tuple[str, str]:
        """Make a new authenticator secret (replacing an unconfirmed one) after checking the
        password; returns it with its ``otpauth://`` link. Two-step login is on only after
        ``confirm_totp``. Raises InvalidPasswordError or MfaAlreadyEnabledError."""
        user = await self._user_with_password(user_id, password)
        existing = await self._repo.get_totp(user_id)
        if existing is not None and existing.confirmed_at is not None:
            raise MfaAlreadyEnabledError("Two-step login is already on.")
        secret = new_secret()
        sealed = seal(self._totp_keys, secret.encode(), user_id.bytes)
        if not await self._repo.put_totp(
            user_id, sealed, clock.utcnow()
        ):  # confirmed in the meantime
            raise MfaAlreadyEnabledError("Two-step login is already on.")
        await self._session.commit()
        logger.info("mfa_enrolment_started", extra={"user_id": str(user_id)})
        return secret, otpauth_uri(secret, user.email)

    async def confirm_totp(
        self,
        user_id: uuid.UUID,
        session_id: uuid.UUID | None,
        code: str,
        locale: MailLocale = "en",
    ) -> list[str]:
        """Turn two-step login on with the first code from the app; returns ten new recovery
        codes, shown only this once. Every refresh token of the account is revoked, so every
        device (this one too) logs in again, now with the second factor. Raises
        AuthenticationError (this session has ended), InvalidCodeError or
        MfaAlreadyEnabledError."""
        user, _ = await self._lock_with_live_session(user_id, session_id)
        factor = await self._repo.get_totp(user_id)
        if factor is not None and factor.confirmed_at is not None:
            raise MfaAlreadyEnabledError("Two-step login is already on.")
        now = clock.utcnow()
        step = None
        if factor is not None:
            step = matching_step(self._open_secret(user_id, factor.secret_sealed), code, now)
        if factor is None or step is None:
            raise InvalidCodeError(INVALID_MFA_CODE)
        factor.confirmed_at = now
        factor.last_used_step = step
        codes = await self._new_recovery_codes(user_id)
        await self._drop_waiting_change(user_id)
        await self._repo.revoke_all_for_user(user_id, now, "mfa_changed")
        # A backup address confirmed before must be confirmed again: whoever turned two-step
        # login on may not be the one who added it, and the owner sees it named in the notice.
        backup = await self._repo.get_backup_email(user_id)
        backup_code = None
        if backup is not None and backup.verified_at is not None:
            backup.verified_at = None
            backup.created_at = now  # the clean-up counts from this new code
            backup_code = await self._new_code(user_id, CodePurpose.BACKUP)
            await self._repo.delete_code(user_id, CodePurpose.RESET_BACKUP)
        await self._session.commit()
        logger.info("mfa_enabled", extra={"user_id": str(user_id)})
        masked = mask_email(backup.email) if backup is not None else None
        self._send(mfa_enabled_mail(user.email, masked, locale))
        if backup is not None and backup_code is not None:
            self._send(backup_verify_mail(backup.email, backup_code, locale))
        return codes

    async def disable_totp(
        self, user_id: uuid.UUID, password: str, code: str, locale: MailLocale = "en"
    ) -> None:
        """Turn two-step login off with the password and a code from the app (or a recovery
        code); every refresh token is revoked, so every device logs in again. Raises
        InvalidPasswordError, MfaNotEnabledError or InvalidCodeError."""
        user = await self._user_with_password(user_id, password)
        left = await self._prove_for_change(user_id, code)  # locks the TOTP row first
        await self._cancel_open_recovery(user_id)  # nothing left to recover
        await self._repo.delete_second_factor(user_id)
        await self._drop_waiting_change(user_id)
        await self._repo.revoke_all_for_user(user_id, clock.utcnow(), "mfa_changed")
        await self._session.commit()
        logger.info("mfa_disabled", extra={"user_id": str(user_id)})
        await self._after_second_factor(user, left, False, locale)
        await self._notify(user, lambda to: mfa_disabled_mail(to, locale))

    async def renew_recovery_codes(
        self, user_id: uuid.UUID, password: str, code: str, locale: MailLocale = "en"
    ) -> list[str]:
        """Replace every recovery code with ten new ones (the old ones stop working). Needs the
        password and a code from the app (or a recovery code); proving the factor cancels an
        open recovery."""
        user = await self._user_with_password(user_id, password)
        used = await self._prove_for_change(user_id, code)
        cancelled = await self._cancel_open_recovery(user_id)
        codes = await self._new_recovery_codes(user_id)
        await self._session.commit()
        logger.info("mfa_recovery_codes_renewed", extra={"user_id": str(user_id)})
        # A recovery code used here: the notice counts the new codes.
        await self._after_second_factor(
            user, len(codes) if used is not None else None, cancelled, locale
        )
        return codes

    async def login(
        self, email: str, password: str, *, client_kind: ClientKind = "app"
    ) -> LoginResult:
        """Verify credentials and issue a token pair, or a challenge for the second factor when
        the account has two-step login. An unverified address fails with
        EmailNotVerifiedError, but only after a correct password."""
        user = await self._repo.get_user_by_email(normalise_email(email), lock=True)
        if user is None:
            verify_password(password, DUMMY_PASSWORD_HASH)  # equalise timing
            raise AuthenticationError(INVALID_CREDENTIALS)
        if not verify_password(password, user.password_hash) or not user.is_active:
            raise AuthenticationError(INVALID_CREDENTIALS)
        if user.email_verified_at is None:
            raise EmailNotVerifiedError("Confirm your e-mail address with the code we sent.")
        if password_needs_rehash(user.password_hash):
            user.password_hash = hash_password(password)
        if await self._repo.has_confirmed_totp(user.id):
            challenge = await self._new_challenge(user.id, MfaPurpose.LOGIN)
            await self._session.commit()
            return challenge
        pair = await self._issue_pair(user.id, client_kind=client_kind)
        await self._session.commit()
        return pair

    async def refresh(self, refresh_token: str) -> TokenPair:
        """Rotate a refresh token. A rotated token whose answer was lost may be used once more
        within ``REFRESH_RECOVERY_WINDOW`` while all of its successors are still unused (ADR-0031).
        A token revoked remotely from the device list, or by a password reset or two-step login
        change, fails as ``session_ended`` without ending other sessions. Any other reuse revokes
        the whole family."""
        claims = decode_token(refresh_token, TokenType.REFRESH, self._settings)
        user = await self._repo.lock_user(claims.subject)  # lock order: the account first
        stored = await self._repo.get_refresh_token(sha256_hex(claims.jti))
        now = clock.utcnow()
        if stored is None or stored.user_id != claims.subject:
            raise AuthenticationError("Refresh token is not recognised.")
        if stored.revoked_at is None:
            if stored.expires_at <= now:
                raise AuthenticationError("Refresh token has expired.")
            if user is None or not user.is_active:
                raise AuthenticationError("Account is not active.")
            stored.revoked_at = now
            stored.revoked_reason = "rotated"
            pair = await self._issue_pair(user.id, replaces=stored)
            await self._session.commit()
            return pair
        if stored.revoked_reason in _NON_THEFT_REASONS:
            logger.info(
                "session_ended",
                extra={"user_id": str(stored.user_id), "reason": stored.revoked_reason},
            )
            raise AuthenticationError("Refresh token has been revoked.")
        if stored.revoked_reason == "rotated":
            children = await self._repo.get_refresh_token_children(stored.id)
            all_active = bool(children) and all(c.revoked_at is None for c in children)
            since_rotated = now - stored.revoked_at
            in_grace = since_rotated <= REFRESH_REUSE_GRACE and all_active
            can_recover = not in_grace and since_rotated <= REFRESH_RECOVERY_WINDOW and all_active
            superseded = [c for c in children if c.revoked_reason == "superseded"]
            active = [c for c in children if c.revoked_at is None]
            all_revoked_non_theft = all(
                c.revoked_reason in _NON_THEFT_CHILD_REASONS for c in children
            )
            has_revoked_child = any(c.revoked_reason == "revoked" for c in children)
            has_ended_child = any(c.revoked_reason in _ENDED_REASONS for c in children)
            if children and (
                (has_ended_child and all_revoked_non_theft)
                or (
                    not has_ended_child
                    and has_revoked_child
                    and all(
                        c.revoked_reason in _NON_THEFT_CHILD_REASONS or c.revoked_at is None
                        for c in children
                    )
                )
            ):
                reasons = {c.revoked_reason for c in children}
                reason = next(r for r in ("reset", "mfa_changed", "revoked") if r in reasons)
                logger.info(
                    "session_ended", extra={"user_id": str(stored.user_id), "reason": reason}
                )
                raise AuthenticationError("Refresh token has been revoked.")
            in_recovery_grace = (
                not in_grace
                and not can_recover
                and bool(superseded)
                and bool(active)
                and len(superseded) + len(active) == len(children)
                and all(
                    c.revoked_at is not None and now - c.revoked_at <= REFRESH_REUSE_GRACE
                    for c in superseded
                )
            )
            if in_grace or can_recover or in_recovery_grace:
                if stored.expires_at <= now:
                    raise AuthenticationError("Refresh token has expired.")
                if user is None or not user.is_active:
                    raise AuthenticationError("Account is not active.")
                if can_recover:
                    for child in children:
                        child.revoked_at = now
                        child.revoked_reason = "superseded"
                    logger.info("refresh_token_recovered", extra={"user_id": str(stored.user_id)})
                pair = await self._issue_pair(user.id, replaces=stored)
                await self._session.commit()
                return pair
        # Release the token rows before revoking every active one, so this cannot deadlock with the
        # nightly clean-up, which takes no account lock.
        user_id = stored.user_id
        await self._session.rollback()
        await self._repo.revoke_all_for_user(user_id, now)
        await self._session.commit()
        logger.warning("refresh_token_reuse", extra={"user_id": str(user_id)})
        raise AuthenticationError("Refresh token has been revoked.")

    async def logout(self, refresh_token: str) -> None:
        """Revoke a refresh token (and any unused successor left behind by a lost refresh
        answer). Unknown or already revoked tokens without active children are ignored."""
        try:
            claims = decode_token(refresh_token, TokenType.REFRESH, self._settings)
        except AuthenticationError:
            return
        await self._repo.lock_user(claims.subject)  # lock order: the account first
        stored = await self._repo.get_refresh_token(sha256_hex(claims.jti))
        now = clock.utcnow()
        if stored is not None and stored.revoked_at is None:
            stored.revoked_at = now
            stored.revoked_reason = "logout"
        elif stored is not None and stored.revoked_reason == "rotated":
            for child in await self._repo.get_refresh_token_children(stored.id):
                if child.revoked_at is None:
                    child.revoked_at = now
                    child.revoked_reason = "logout"
        await self._session.commit()  # also without a change: releases the locks

    async def authenticate_access_token(self, token: str) -> CurrentUser:
        """Resolve an access token to the current user."""
        claims = decode_token(token, TokenType.ACCESS, self._settings)
        user = await self._repo.get_user(claims.subject)
        if user is None or not user.is_active:
            raise AuthenticationError("Account is not active.")
        return CurrentUser(id=user.id, email=user.email, session_id=claims.session_id)

    async def list_sessions(
        self, user_id: uuid.UUID, current_session_id: uuid.UUID | None
    ) -> list[SessionOut]:
        """List active, unexpired sessions for an account, newest first. One with several unused
        tokens (parallel refreshes) is listed once, by its newest."""
        if current_session_id is not None:
            current_session_id = await self._repo.session_of(user_id, current_session_id)
        newest: dict[uuid.UUID, tuple[RefreshToken, datetime]] = {}
        for token, issued_at in await self._repo.list_active_sessions(
            user_id, clock.utcnow(), self._refresh_ttl
        ):
            newest.setdefault(token.session_id, (token, issued_at))
        return [
            SessionOut(
                id=row.session_id,
                client_kind=_client_kind(row.client_kind),
                created_at=issued_at,
                expires_at=row.expires_at,
                is_current=row.session_id == current_session_id,
            )
            for row, issued_at in newest.values()
        ]

    async def revoke_session(self, user_id: uuid.UUID, session_id: uuid.UUID) -> None:
        """Remotely log out one active session owned by ``user_id``; a new address that waits for
        its code goes too, as that session may have asked for it. Raises NotFoundError when
        missing, expired, already revoked or owned by another user."""
        session_id = await self._repo.session_of(user_id, session_id)
        revoked = await self._repo.revoke_session(user_id, session_id, clock.utcnow())
        if not revoked:
            raise NotFoundError("Session not found.")
        await self._drop_waiting_change(user_id)
        await self._session.commit()
        logger.info("session_revoked", extra={"user_id": str(user_id)})

    async def revoke_other_sessions(
        self, user_id: uuid.UUID, keep_session_id: uuid.UUID | None
    ) -> None:
        """Remotely log out every other active session of ``user_id``; a new address that waits for
        its code goes too. Raises ConflictError when
        the current access token predates session IDs."""
        if keep_session_id is None:
            raise ConflictError("Refresh your session before logging out other devices.")
        keep_session_id = await self._repo.session_of(user_id, keep_session_id)
        ended = await self._repo.revoke_other_sessions(user_id, keep_session_id, clock.utcnow())
        await self._drop_waiting_change(user_id)
        await self._session.commit()
        if ended:
            logger.info("other_sessions_revoked", extra={"user_id": str(user_id)})

    async def get_user(self, user_id: uuid.UUID) -> User:
        """Return a user or raise NotFoundError."""
        user = await self._repo.get_user(user_id)
        if user is None:
            raise NotFoundError("User not found.")
        return user

    async def existing_user_ids(self, user_ids: Sequence[uuid.UUID]) -> set[uuid.UUID]:
        """Those of the given ids that belong to an account (blocked ones included)."""
        return await self._repo.existing_ids(user_ids) if user_ids else set()

    async def last_seen(self, user_id: uuid.UUID) -> datetime | None:
        """When the athlete last used an app, to within the 15 minutes or so an access token
        lives: a login or refresh issues a refresh token, whose expiry tells when. None for a
        blocked account or without a session. A changed ``refresh_token_ttl_days`` moves it until
        the next refresh."""
        expires_at = await self._repo.newest_session_expiry(user_id)
        if expires_at is None:
            return None
        return expires_at - self._refresh_ttl

    @property
    def _refresh_ttl(self) -> timedelta:
        return timedelta(days=self._settings.refresh_token_ttl_days)

    async def reseal_totp_secrets(self) -> Counter[str]:
        """Bring every authenticator secret to the current media key (ADR-0020), one account per
        transaction with its row locked. Returns counts: ``resealed``, ``already``,
        ``unreadable`` (opens with no configured key) and ``wrong_id`` (no previous key is
        configured, but the secret names another id than the current key that opens it: the id
        setting is wrong); the last two are left as they are. Safe to repeat.

        A secret that names the current id but was sealed by the previous key shows that this id
        was reused or swapped. The account's recovery codes cannot tell, so they get the id of
        the key that opened the secret; else they would count as done and stop working with the
        previous key."""
        counts: Counter[str] = Counter()
        current = self._totp_keys.current_id
        for user_id in await self._repo.totp_user_ids():
            factor = await self._repo.get_totp(user_id)
            if factor is not None:  # else turned off in the meantime
                sealed = factor.secret_sealed
                try:
                    opened_by, secret = unseal_with_id(self._totp_keys, sealed, user_id.bytes)
                except UnsealError:
                    counts["unreadable"] += 1
                else:
                    if sealed[0] == opened_by == current:
                        counts["already"] += 1
                    elif len(self._totp_keys.keys) == 1:
                        counts["wrong_id"] += 1
                    else:
                        if sealed[0] == current:
                            await self._repo.relabel_recovery_codes(user_id, current, opened_by)
                        factor.secret_sealed = seal(self._totp_keys, secret, user_id.bytes)
                        counts["resealed"] += 1
            await self._session.commit()
        return counts

    async def recovery_code_accounts(self) -> dict[int, int]:
        """How many accounts have unused recovery codes, per id of the media key behind them."""
        accounts = await self._repo.recovery_code_accounts()
        return {key_id: len(users) for key_id, users in accounts.items()}

    async def drop_old_recovery_codes(self) -> tuple[int, int]:
        """Delete the recovery codes made with the previous media key, one account per
        transaction; returns how many codes were deleted and how many accounts were skipped.
        An account is skipped (nothing deleted) unless its authenticator secret is already under
        the current key, so nobody loses both ways in, and when its codes name a key that is not
        configured: then a key or id is missing from the settings, and the codes may be good."""
        current = self._recovery_keys.current_id
        removed = skipped = 0
        for key_id, users in (await self._repo.recovery_code_accounts()).items():
            if key_id == current:
                continue
            for user_id in users:
                factor = await self._repo.get_totp(user_id)  # lock order: the TOTP row first
                if (
                    key_id in self._recovery_keys.keys
                    and factor is not None
                    and self._sealed_with_current_key(user_id, factor.secret_sealed)
                ):
                    removed += await self._repo.delete_recovery_codes_under(user_id, key_id)
                else:
                    skipped += 1
                await self._session.commit()
        return removed, skipped

    def _sealed_with_current_key(self, user_id: uuid.UUID, sealed: bytes) -> bool:
        """True when the secret names the current media key and that key opens it."""
        try:
            opened_by, _ = unseal_with_id(self._totp_keys, sealed, user_id.bytes)
        except UnsealError:
            return False
        return sealed[0] == opened_by == self._totp_keys.current_id

    async def export_user(self, user_id: uuid.UUID) -> AccountRecord:
        """The account (email, creation time, whether two-step login is on, the backup address,
        a change of the address, the recoveries' dates and the login sessions), for the data
        export; never a secret, a token or a code."""
        user = await self.get_user(user_id)
        backup = await self._repo.get_backup_email(user_id, lock=False)
        change = await self._repo.get_email_change(user_id)
        return AccountRecord(
            email=user.email,
            created_at=user.created_at,
            email_verified_at=user.email_verified_at,
            two_factor=TwoFactorRecord(
                totp=await self._repo.has_confirmed_totp(user_id),
                recovery_codes_left=await self._repo.count_recovery_codes(user_id),
            ),
            backup_email=BackupEmailRecord(
                email=backup.email, verified_at=backup.verified_at, created_at=backup.created_at
            )
            if backup is not None
            else None,
            email_change=EmailChangeRecord(
                new_email=change.new_email,
                requested_at=change.requested_at,
                old_email=change.old_email,
                changed_at=change.changed_at,
            )
            if change is not None
            else None,
            mfa_recoveries=[
                RecoveryRecord(
                    requested_at=r.requested_at,
                    eligible_at=r.eligible_at,
                    cancelled_at=r.cancelled_at,
                    completed_at=r.completed_at,
                )
                for r in await self._repo.recoveries(user_id)
            ],
            sessions=[
                SessionRecord.model_validate(dict(row))
                for row in await self._repo.session_records(user_id, self._refresh_ttl)
            ],
        )

    async def deactivate(
        self, user_id: uuid.UUID, session_id: uuid.UUID | None, password: str
    ) -> None:
        """First step of account deletion: check that the session has not ended and the password,
        block the account and revoke every refresh token. Joins the caller's transaction (no
        commit)."""
        user, _ = await self._lock_with_live_session(user_id, session_id)
        if not verify_password(password, user.password_hash):
            raise InvalidPasswordError("The password is incorrect.")
        user.is_active = False
        await self._repo.revoke_all_for_user(user_id, clock.utcnow(), "deleted")

    async def reactivate(self, user_id: uuid.UUID) -> None:
        """Undo ``deactivate`` after a failed deletion; revoked refresh tokens stay revoked, so
        the user logs in again. Joins the caller's transaction (no commit)."""
        user = await self.get_user(user_id)
        user.is_active = True

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete the account and its refresh tokens; call it after every other module's
        ``erase_user``. Joins the caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    async def unverified_before(self, cutoff: datetime) -> list[uuid.UUID]:
        """Accounts created before ``cutoff`` that never confirmed their address."""
        return await self._repo.unverified_before(cutoff)

    async def delete_if_unverified(self, user_id: uuid.UUID) -> bool:
        """Delete an account (with its codes and tokens) only if it is still unverified; False
        when it was confirmed in the meantime. Joins the caller's transaction (no commit)."""
        return await self._repo.delete_if_unverified(user_id)

    async def purge_expired_records(self, now: datetime) -> int:
        """Delete expired codes and challenges, ended attempt windows, backup addresses, new
        addresses and authenticator enrolments left unconfirmed, changes of address past their
        undo window, long-closed recoveries and refresh tokens that
        expired (revoked or not); commits. Returns how many rows."""
        return await self._repo.purge_expired(
            now,
            now - LONGEST_WINDOW,
            now - UNCONFIRMED_ADDRESS_TTL,
            now - UNCONFIRMED_TOTP_TTL,
            now - CLOSED_RECOVERY_RETENTION,
            now - EXPIRED_SESSION_RETENTION,
            now - EMAIL_UNDO_WINDOW,
        )

    async def _register_existing(
        self,
        user: User,
        password_hash: str,
        before_commit: Callable[[uuid.UUID], Awaitable[None]] | None,
        locale: MailLocale,
    ) -> None:
        if not user.is_active:
            await self._look_up_code_anyway(CodePurpose.VERIFY)
            return
        if user.email_verified_at is None:
            await self._repo.lock_user(user.id)  # it may be confirmed at this moment
        if user.email_verified_at is not None:
            await self._repo.get_code(user.id, CodePurpose.VERIFY)  # same work as the others
            await self._session.commit()  # nothing to save: releases the locks before the mail
            self._send(account_exists_mail(user.email, locale))
            return
        # Unverified: the newest sign-up's password and consent count, so someone who signed up
        # with another person's address first cannot take the account over after it is verified.
        user.password_hash = password_hash
        if before_commit is not None:
            await before_commit(user.id)
        code = await self._new_code_after_cooldown(user.id, CodePurpose.VERIFY)
        await self._session.commit()
        if code:
            self._send(verify_mail(user.email, code, locale))

    def _undo_open(self, change: EmailChange) -> bool:
        """Whether the address was changed, and recently enough to be changed back."""
        return (
            change.changed_at is not None and clock.utcnow() - change.changed_at < EMAIL_UNDO_WINDOW
        )

    def _undo_until(self, change: EmailChange) -> datetime:
        return (change.changed_at or change.requested_at) + EMAIL_UNDO_WINDOW

    def _undo_code(self, change: EmailChange) -> str:
        """The code that undoes a change: 50 bits derived from it with the server's key, so it is
        stored nowhere, every mail has the same one and nobody can replace it by asking again."""
        moment = change.changed_at.astimezone(UTC).isoformat() if change.changed_at else ""
        value = f"{change.user_id}|undo|{moment}|{change.old_email}"
        return recovery_shaped(bytes.fromhex(keyed_hash(self._code_key, value)))

    async def _change_from(self, old_email: str) -> EmailChange | None:
        """The change that can still be undone with this previous address."""
        return await self._repo.change_from(old_email, clock.utcnow() - EMAIL_UNDO_WINDOW)

    async def _reset_and_undo(
        self, old_email: str, code: str, new_password: str, locale: MailLocale
    ) -> MfaChallengeIssued | None:
        """A password reset with the long code sent to the address the account had before a change:
        that address comes back too. Two-step login is judged as it was at the change: turned on
        at least MFA_RESET_GRACE before it, the second factor must finish this
        (``complete_reset``); turned on later, it may be a stranger's and is removed.

        Wrong codes are neither counted nor burn anything: 50 bits cannot be guessed, and a count
        would let a stranger use up the owner's attempts."""
        typed = normalise_recovery_code(code) or ""
        change = await self._change_from(old_email)
        expected = self._undo_code(change).replace("-", "") if change is not None else "-"
        if change is None or not hmac.compare_digest(typed, expected):
            raise InvalidCodeError(INVALID_CODE)
        user = await self._repo.lock_user(change.user_id)
        change = await self._change_from(old_email)  # it may just have been undone
        if user is None or not user.is_active or change is None or change.changed_at is None:
            raise InvalidCodeError(INVALID_CODE)
        new_hash = hash_password(new_password)
        factor = await self._repo.get_totp(user.id)
        confirmed_at = factor.confirmed_at if factor is not None else None
        if confirmed_at is not None and change.changed_at - confirmed_at >= MFA_RESET_GRACE:
            challenge = await self._new_challenge(user.id, MfaPurpose.UNDO, new_hash)
            await self._session.commit()
            return challenge
        if factor is not None:
            await self._cancel_open_recovery(user.id)  # nothing left to recover
            await self._repo.delete_second_factor(user.id)
        replaced = user.email
        await self._put_address_back(user, change)
        await self._apply_reset(user, new_hash)
        await self._session.commit()
        await self._undone_notice(user, replaced, locale)
        if confirmed_at is not None:
            logger.info("mfa_removed_by_reset", extra={"user_id": str(user.id)})
            await self._notify(user, lambda to: mfa_disabled_mail(to, locale))
        return None

    async def _put_address_back(self, user: User, change: EmailChange) -> None:
        """Undo a change of the address. A backup address added or confirmed since it, or less than
        EMAIL_UNDO_WINDOW before it, goes too: it could be a stranger's, and it gets reset codes.
        No commit."""
        if (
            change.old_email is None
            or change.changed_at is None
            or not await self._repo.set_user_email(user.id, change.old_email)
        ):  # only if the reservation ended at this very moment
            raise InvalidCodeError(INVALID_CODE)
        user.email_verified_at = clock.utcnow()
        backup = await self._repo.get_backup_email(user.id)
        if backup is not None and (
            max(backup.created_at, backup.verified_at or backup.created_at)
            > change.changed_at - EMAIL_UNDO_WINDOW
            or backup.email == change.old_email
        ):
            await self._forget_backup_email(user.id)
        await self._repo.delete_code(user.id, CodePurpose.RESET)
        await self._repo.delete_code(user.id, CodePurpose.RESET_BACKUP)
        await self._repo.delete_email_change(user.id)

    async def _undone_notice(self, user: User, replaced: str, locale: MailLocale) -> None:
        """To the account's addresses, naming the backup address that is left, and to the address
        that was replaced, without it."""
        logger.info("email_change_undone", extra={"user_id": str(user.id)})
        backup = await self._repo.get_backup_email(user.id, lock=False)
        masked = mask_email(backup.email) if backup is not None else None
        self._send(email_undone_mail(replaced, None, locale, replaced=True))
        await self._notify(user, lambda to: email_undone_mail(to, masked, locale))

    async def _forget_backup_email(self, user_id: uuid.UUID) -> None:
        """Delete the backup address and the codes sent to it. No commit."""
        await self._repo.delete_backup_email(user_id)
        await self._repo.delete_code(user_id, CodePurpose.BACKUP)
        await self._repo.delete_code(user_id, CodePurpose.RESET_BACKUP)

    async def _look_up_code_anyway(self, purpose: CodePurpose) -> None:
        """The database read a real account would cost, so timing tells little."""
        await self._repo.get_code(uuid.uuid4(), purpose)

    def _code_hmac(self, user_id: uuid.UUID, purpose: CodePurpose, code: str) -> str:
        return keyed_hash(self._code_key, f"{user_id}|{purpose.value}|{code}")

    async def _new_code(self, user_id: uuid.UUID, purpose: CodePurpose) -> str:
        """Replace the user's code for a purpose with a new one. No commit."""
        code = f"{secrets.randbelow(10**CODE_DIGITS):0{CODE_DIGITS}d}"
        await self._repo.replace_code(
            user_id, purpose, self._code_hmac(user_id, purpose, code), clock.utcnow(), CODE_TTL
        )
        return code

    async def _new_code_after_cooldown(
        self, user_id: uuid.UUID, purpose: CodePurpose
    ) -> str | None:
        """Like ``_new_code``, but None (nothing changes) while the last code is younger than
        the resend cooldown. No commit."""
        current = await self._repo.get_code(user_id, purpose)
        if current is not None and clock.utcnow() - current.created_at < CODE_RESEND_COOLDOWN:
            return None
        return await self._new_code(user_id, purpose)

    async def _use_code(self, user_id: uuid.UUID, purpose: CodePurpose, code: str) -> bool:
        """True and the code is gone if it matches; a wrong guess counts, and the code is
        burned after CODE_MAX_ATTEMPTS. No commit."""
        stored = await self._repo.get_code(user_id, purpose)
        if stored is None:
            return False
        if stored.expires_at <= clock.utcnow() or stored.attempts >= CODE_MAX_ATTEMPTS:
            await self._repo.delete_code(user_id, purpose)
            return False
        if hmac.compare_digest(stored.code_hmac, self._code_hmac(user_id, purpose, code.strip())):
            await self._repo.delete_code(user_id, purpose)
            return True
        stored.attempts += 1
        if stored.attempts >= CODE_MAX_ATTEMPTS:
            await self._repo.delete_code(user_id, purpose)
        return False

    async def _apply_reset(self, user: User, new_hash: str) -> None:
        """Set the new password: the address counts as verified; every refresh token, every
        waiting second-factor challenge and a new address waiting for its code go. No commit."""
        now = clock.utcnow()
        user.password_hash = new_hash
        user.email_verified_at = user.email_verified_at or now
        await self._repo.delete_code(user.id, CodePurpose.VERIFY)
        await self._drop_waiting_change(user.id)
        await self._repo.delete_challenges(user.id)
        await self._repo.revoke_all_for_user(user.id, now, "reset")

    async def _drop_waiting_change(self, user_id: uuid.UUID) -> None:
        """Forget a new address that waits for its code, and the code. A done change stays. No
        commit."""
        await self._repo.delete_email_change(user_id, waiting_only=True)
        await self._repo.delete_code(user_id, CodePurpose.EMAIL)

    async def _lock_with_live_session(
        self, user_id: uuid.UUID, session_id: uuid.UUID | None
    ) -> tuple[User, uuid.UUID]:
        """The account, locked, and the caller's session, if that has not ended: an access token
        outlives its session by up to 15 minutes. Raises AuthenticationError."""
        user = await self._repo.lock_user(user_id)
        if session_id is not None:
            session_id = await self._repo.session_of(user_id, session_id)
        if (
            user is None
            or not user.is_active
            or session_id is None
            or not await self._repo.session_active(user_id, session_id, clock.utcnow())
        ):
            raise AuthenticationError("This session has ended. Log in again.")
        return user, session_id

    async def _user_with_password(self, user_id: uuid.UUID, password: str) -> User:
        """The account, locked (the password or the address may be changing at this moment).
        Raises InvalidPasswordError."""
        await self._repo.lock_user(user_id)
        user = await self.get_user(user_id)
        if not verify_password(password, user.password_hash):
            raise InvalidPasswordError("The password is incorrect.")
        return user

    async def _new_challenge(
        self, user_id: uuid.UUID, purpose: MfaPurpose, new_password_hash: str | None = None
    ) -> MfaChallengeIssued:
        token, claims = create_token(user_id, TokenType.MFA, self._settings)
        await self._repo.add_challenge(
            sha256_hex(claims.jti), user_id, purpose.value, claims.expires_at, new_password_hash
        )
        return MfaChallengeIssued(token, int(MFA_TOKEN_TTL.total_seconds()))

    async def _open_challenge(
        self, mfa_token: str, purposes: tuple[MfaPurpose, ...] | None
    ) -> tuple[MfaChallenge, User]:
        """The waiting challenge of a token (locked), and its account. Anything off (signature,
        expiry, used or burned, another purpose, a blocked account) is MfaExpiredError.
        ``purposes`` of None takes any (starting a recovery)."""
        try:
            claims = decode_token(mfa_token, TokenType.MFA, self._settings)
        except AuthenticationError as exc:
            raise MfaExpiredError(MFA_EXPIRED) from exc
        user = await self._repo.lock_user(claims.subject)  # lock order: account, TOTP, challenge
        await self._repo.get_totp(claims.subject)
        challenge = await self._repo.get_challenge(sha256_hex(claims.jti))
        if (
            challenge is None
            or challenge.user_id != claims.subject
            or (purposes is not None and challenge.purpose not in {p.value for p in purposes})
            or challenge.expires_at <= clock.utcnow()
        ):
            raise MfaExpiredError(MFA_EXPIRED)
        if user is None or not user.is_active:
            raise MfaExpiredError(MFA_EXPIRED)
        return challenge, user

    async def _prove_for_challenge(
        self, challenge: MfaChallenge, method: MfaMethod, code: str
    ) -> int | None:
        """Check the second factor for a challenge and use the challenge up; returns how many
        recovery codes are left when one was used. A wrong code counts (committed) and burns
        the challenge after MFA_MAX_ATTEMPTS; raises InvalidCodeError."""
        proven, left = await self._prove(challenge.user_id, method, code)
        if not proven:
            challenge.attempts += 1
            if challenge.attempts >= MFA_MAX_ATTEMPTS:
                await self._repo.delete_challenge(challenge.jti_hash)
            await self._session.commit()
            logger.info("mfa_code_refused", extra={"user_id": str(challenge.user_id)})
            raise InvalidCodeError(INVALID_MFA_CODE)
        await self._repo.delete_challenge(challenge.jti_hash)
        return left

    async def _prove_for_change(self, user_id: uuid.UUID, code: str) -> int | None:
        """A code from the app or a recovery code, for changes in the settings; returns how
        many recovery codes are left when one was used. Raises MfaNotEnabledError or
        InvalidCodeError."""
        factor = await self._repo.get_totp(user_id)  # lock order: the TOTP row first
        if factor is None or factor.confirmed_at is None:
            raise MfaNotEnabledError("Two-step login is off.")
        method = MfaMethod.TOTP if looks_like_totp(code) else MfaMethod.RECOVERY_CODE
        proven, left = await self._prove(user_id, method, code)
        if not proven:
            raise InvalidCodeError(INVALID_MFA_CODE)
        return left

    async def _prove(
        self, user_id: uuid.UUID, method: MfaMethod, code: str
    ) -> tuple[bool, int | None]:
        """(proven, recovery codes left if one was used). An accepted app code's step is stored
        so it never works twice; a recovery code is deleted. No commit."""
        if method is MfaMethod.TOTP:
            return await self._use_totp(user_id, code), None
        left = await self._use_recovery_code(user_id, code)
        return left is not None, left

    async def _use_totp(self, user_id: uuid.UUID, code: str) -> bool:
        factor = await self._repo.get_totp(user_id)  # locked: two requests cannot both use it
        if factor is None or factor.confirmed_at is None:
            return False
        step = matching_step(
            self._open_secret(user_id, factor.secret_sealed),
            code,
            clock.utcnow(),
            after=factor.last_used_step,
        )
        if step is None:
            return False
        factor.last_used_step = step
        return True

    async def _use_recovery_code(self, user_id: uuid.UUID, code: str) -> int | None:
        """Use up a matching recovery code; how many are left, or None if none matched. Raises
        UnsealError (a server fault, never "wrong code") when none matched and the account's
        codes or authenticator secret need a media key that is not configured."""
        stored = await self._repo.recovery_codes(user_id)
        normalised = normalise_recovery_code(code)
        if normalised is None:
            return None
        # Under every configured key, not only the one the row names: a key that was changed
        # without a new id has labelled its codes with the wrong one.
        keys = self._recovery_keys.keys
        expected = [_recovery_hmac(key, user_id, normalised) for key in keys.values()]
        match = None
        for row in stored:  # every row compared with every key in constant time
            for candidate in expected:
                if hmac.compare_digest(row.code_hmac, candidate):
                    match = row
        if match is None:
            if any(row.key_id not in keys for row in stored):
                logger.error("recovery_codes_unreadable", extra={"user_id": str(user_id)})
                raise UnsealError
            factor = await self._repo.get_totp(user_id)
            if factor is not None:  # a media key changed without a new id fails here too
                self._open_secret(user_id, factor.secret_sealed)
            return None
        await self._repo.delete_recovery_code(match.id)
        return len(stored) - 1

    async def _new_recovery_codes(self, user_id: uuid.UUID) -> list[str]:
        codes = new_recovery_codes()
        await self._repo.replace_recovery_codes(
            user_id,
            [
                _recovery_hmac(
                    self._recovery_keys.current, user_id, normalise_recovery_code(c) or ""
                )
                for c in codes
            ],
            self._recovery_keys.current_id,
        )
        return codes

    def _open_secret(self, user_id: uuid.UUID, sealed: bytes) -> bytes:
        """The raw TOTP key. A secret that does not open (another media key) is a server fault,
        logged with the user id only."""
        try:
            return secret_bytes(unseal(self._totp_keys, sealed, user_id.bytes).decode())
        except UnsealError:
            logger.error("totp_secret_unreadable", extra={"user_id": str(user_id)})
            raise

    async def _prove_if_enabled(self, user_id: uuid.UUID, code: str | None) -> _Proof | None:
        """While two-step login is on, a change to the backup address also needs a code from the
        app or a recovery code; returns the proof then (None while it is off). Locks the TOTP
        row first. Raises InvalidCodeError."""
        factor = await self._repo.get_totp(user_id)
        if factor is None or factor.confirmed_at is None:
            return None
        if not code:
            raise InvalidCodeError(INVALID_MFA_CODE)
        return _Proof(left=await self._prove_for_change(user_id, code))

    async def _password_reset_notice(self, user: User, locale: MailLocale) -> None:
        """The "password changed" notice to both addresses, naming the backup address."""
        backup = await self._repo.get_backup_email(user.id, lock=False)
        masked = mask_email(backup.email) if backup is not None else None
        await self._notify(user, lambda to: password_reset_mail(to, masked, locale))

    async def _cancel_open_recovery(self, user_id: uuid.UUID) -> bool:
        """Cancel the account's open recovery; True if there was one. No commit; the caller
        holds the TOTP row."""
        recovery = await self._repo.open_recovery(user_id)
        if recovery is None:
            return False
        recovery.cancelled_at = clock.utcnow()
        logger.info("mfa_recovery_cancelled", extra={"user_id": str(user_id)})
        return True

    async def _after_second_factor(
        self, user: User, left: int | None, cancelled: bool, locale: MailLocale
    ) -> None:
        """Notices after the second factor was proven: a recovery code used, a recovery
        cancelled."""
        if left is not None:
            logger.info("mfa_recovery_code_used", extra={"user_id": str(user.id)})
            await self._notify(user, lambda to: recovery_code_used_mail(to, left, locale))
        if cancelled:
            await self._notify(user, lambda to: recovery_cancelled_mail(to, locale))

    async def _notify(self, user: User, make: Callable[[str], MailMessage]) -> None:
        """A security notice to the account's address and its confirmed backup address."""
        backup = await self._repo.verified_backup_email(user.id)
        for address in (user.email, backup):
            if address:
                self._send(make(address))

    def _send(self, message: MailMessage) -> None:
        if self._outbox is None:
            msg = "IdentityService needs an outbox to send mail"
            raise RuntimeError(msg)
        self._outbox.send(message)

    async def _issue_pair(
        self,
        user_id: uuid.UUID,
        *,
        client_kind: str = "app",
        replaces: RefreshToken | None = None,
    ) -> TokenPair:
        """New tokens: the first of a new session, or the next of the session of ``replaces``.
        The caller holds the account's lock. No commit."""
        token_id = uuid.uuid4()
        session_id = replaces.session_id if replaces is not None else token_id
        access, _ = create_token(user_id, TokenType.ACCESS, self._settings, session_id=session_id)
        refresh, refresh_claims = create_token(user_id, TokenType.REFRESH, self._settings)
        await self._repo.add_refresh_token(
            user_id,
            sha256_hex(refresh_claims.jti),
            refresh_claims.expires_at,
            token_id=token_id,
            session_id=session_id,
            parent_id=replaces.id if replaces is not None else None,
            created_at=clock.utcnow(),
            client_kind=replaces.client_kind if replaces is not None else client_kind,
        )
        return TokenPair(
            access_token=access,
            refresh_token=refresh,
            expires_in=self._settings.access_token_ttl_minutes * 60,
        )
