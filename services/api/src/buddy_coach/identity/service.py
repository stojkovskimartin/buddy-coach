"""Identity use cases: register with e-mail verification, login, refresh with rotation, logout,
password reset by code (ADR-0011)."""

from __future__ import annotations

import hmac
import logging
import secrets
import uuid
from collections.abc import Awaitable, Callable, Sequence
from datetime import UTC, datetime, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.config import Settings
from buddy_coach.core.errors import (
    AuthenticationError,
    DomainError,
    NotFoundError,
    PermissionDeniedError,
)
from buddy_coach.core.events import EventBus
from buddy_coach.core.mail import MailLocale, MailMessage, Outbox
from buddy_coach.core.security import (
    DUMMY_PASSWORD_HASH,
    TokenType,
    create_token,
    decode_token,
    derived_key,
    hash_password,
    keyed_hash,
    password_needs_rehash,
    sha256_hex,
    verify_password,
)
from buddy_coach.identity.domain import (
    CODE_DIGITS,
    CODE_MAX_ATTEMPTS,
    CODE_RESEND_COOLDOWN,
    CODE_TTL,
    LONGEST_WINDOW,
    CodePurpose,
    normalise_email,
)
from buddy_coach.identity.events import UserRegistered
from buddy_coach.identity.mails import account_exists_mail, reset_mail, verify_mail
from buddy_coach.identity.models import User
from buddy_coach.identity.repository import IdentityRepository
from buddy_coach.identity.schemas import AccountRecord, CurrentUser, TokenPair

logger = logging.getLogger(__name__)

INVALID_CREDENTIALS = "Email or password is incorrect."
# Mobile apps often fire two refreshes at once on resume. A token revoked this recently is
# treated as that race, not as theft (same idea as a "reuse interval" in common IdPs).
REFRESH_REUSE_GRACE = timedelta(seconds=10)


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


CODE_KEY_LABEL = "buddy-coach/email-codes/v1"
INVALID_CODE = "The code is wrong or has expired. Ask for a new one."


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

    async def verify_email(self, email: str, code: str, password: str) -> TokenPair:
        """Confirm the address with its code and the account's password, and log in. Raises
        InvalidCodeError (also for a wrong password: one answer for every failure)."""
        user = await self._repo.get_user_by_email(normalise_email(email))
        if user is None or not user.is_active:
            verify_password(password, DUMMY_PASSWORD_HASH)  # equalise timing
            await self._look_up_code_anyway(CodePurpose.VERIFY)
            raise InvalidCodeError(INVALID_CODE)
        if not verify_password(password, user.password_hash):
            await self._repo.get_code(user.id, CodePurpose.VERIFY)
            raise InvalidCodeError(INVALID_CODE)
        if not await self._use_code(user.id, CodePurpose.VERIFY, code):
            await self._session.commit()  # the counted attempt
            raise InvalidCodeError(INVALID_CODE)
        user.email_verified_at = user.email_verified_at or datetime.now(UTC)
        pair = await self._issue_pair(user.id)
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
        """Send a reset code if the address has an account (at most one per minute). Says
        nothing either way."""
        user = await self._repo.get_user_by_email(normalise_email(email))
        if user is None or not user.is_active:
            await self._look_up_code_anyway(CodePurpose.RESET)
            return
        code = await self._new_code_after_cooldown(user.id, CodePurpose.RESET)
        await self._session.commit()
        if code:
            self._send(reset_mail(user.email, code, locale))

    async def reset_password(self, email: str, code: str, new_password: str) -> None:
        """Set a new password with a reset code. The address counts as verified (the code
        reached it) and every refresh token is revoked. Raises InvalidCodeError."""
        user = await self._repo.get_user_by_email(normalise_email(email))
        if user is None or not user.is_active:
            await self._look_up_code_anyway(CodePurpose.RESET)
            raise InvalidCodeError(INVALID_CODE)
        if not await self._use_code(user.id, CodePurpose.RESET, code):
            await self._session.commit()
            raise InvalidCodeError(INVALID_CODE)
        now = datetime.now(UTC)
        user.password_hash = hash_password(new_password)
        user.email_verified_at = user.email_verified_at or now
        await self._repo.delete_code(user.id, CodePurpose.VERIFY)
        await self._repo.revoke_all_for_user(user.id, now, "reset")
        await self._session.commit()
        logger.info("password_reset", extra={"user_id": str(user.id)})

    async def login(self, email: str, password: str) -> TokenPair:
        """Verify credentials and issue a token pair. An unverified address fails with
        EmailNotVerifiedError, but only after a correct password."""
        user = await self._repo.get_user_by_email(normalise_email(email))
        if user is None:
            verify_password(password, DUMMY_PASSWORD_HASH)  # equalise timing
            raise AuthenticationError(INVALID_CREDENTIALS)
        if not verify_password(password, user.password_hash) or not user.is_active:
            raise AuthenticationError(INVALID_CREDENTIALS)
        if user.email_verified_at is None:
            raise EmailNotVerifiedError("Confirm your e-mail address with the code we sent.")
        if password_needs_rehash(user.password_hash):
            user.password_hash = hash_password(password)
        pair = await self._issue_pair(user.id)
        await self._session.commit()
        return pair

    async def refresh(self, refresh_token: str) -> TokenPair:
        """Rotate a refresh token. Reusing a revoked token revokes the whole family."""
        claims = decode_token(refresh_token, TokenType.REFRESH, self._settings)
        stored = await self._repo.get_refresh_token(sha256_hex(claims.jti))
        now = datetime.now(UTC)
        if stored is None or stored.user_id != claims.subject:
            raise AuthenticationError("Refresh token is not recognised.")
        in_grace = (
            stored.revoked_reason == "rotated"
            and stored.revoked_at is not None
            and now - stored.revoked_at <= REFRESH_REUSE_GRACE
        )
        if stored.revoked_at is not None and not in_grace:
            # A revoked token being used again later means it was probably stolen.
            await self._repo.revoke_all_for_user(stored.user_id, now)
            await self._session.commit()
            logger.warning("refresh_token_reuse", extra={"user_id": str(stored.user_id)})
            raise AuthenticationError("Refresh token has been revoked.")
        if stored.expires_at <= now:
            raise AuthenticationError("Refresh token has expired.")
        user = await self._repo.get_user(stored.user_id)
        if user is None or not user.is_active:
            raise AuthenticationError("Account is not active.")
        if stored.revoked_at is None:
            stored.revoked_at = now
            stored.revoked_reason = "rotated"
        pair = await self._issue_pair(user.id)
        await self._session.commit()
        return pair

    async def logout(self, refresh_token: str) -> None:
        """Revoke a refresh token. Unknown or already revoked tokens are ignored."""
        try:
            claims = decode_token(refresh_token, TokenType.REFRESH, self._settings)
        except AuthenticationError:
            return
        stored = await self._repo.get_refresh_token(sha256_hex(claims.jti))
        if stored is not None and stored.revoked_at is None:
            stored.revoked_at = datetime.now(UTC)
            stored.revoked_reason = "logout"
            await self._session.commit()

    async def authenticate_access_token(self, token: str) -> CurrentUser:
        """Resolve an access token to the current user."""
        claims = decode_token(token, TokenType.ACCESS, self._settings)
        user = await self._repo.get_user(claims.subject)
        if user is None or not user.is_active:
            raise AuthenticationError("Account is not active.")
        return CurrentUser(id=user.id, email=user.email)

    async def get_user(self, user_id: uuid.UUID) -> User:
        """Return a user or raise NotFoundError."""
        user = await self._repo.get_user(user_id)
        if user is None:
            raise NotFoundError("User not found.")
        return user

    async def existing_user_ids(self, user_ids: Sequence[uuid.UUID]) -> set[uuid.UUID]:
        """Those of the given ids that belong to an account (blocked ones included)."""
        return await self._repo.existing_ids(user_ids) if user_ids else set()

    async def export_user(self, user_id: uuid.UUID) -> AccountRecord:
        """The account (email and creation time), for the data export."""
        return AccountRecord.model_validate(await self.get_user(user_id))

    async def deactivate(self, user_id: uuid.UUID, password: str) -> None:
        """First step of account deletion: check the password, block the account and revoke
        every refresh token. Joins the caller's transaction (no commit)."""
        user = await self.get_user(user_id)
        if not verify_password(password, user.password_hash):
            raise InvalidPasswordError("The password is incorrect.")
        user.is_active = False
        await self._repo.revoke_all_for_user(user_id, datetime.now(UTC), "deleted")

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
        """Delete expired codes and ended attempt windows; commits. Returns how many rows."""
        removed = await self._repo.purge_expired(now, now - LONGEST_WINDOW)
        await self._session.commit()
        return removed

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
        if user.email_verified_at is not None:
            await self._repo.get_code(user.id, CodePurpose.VERIFY)  # same work as the others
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

    async def _look_up_code_anyway(self, purpose: CodePurpose) -> None:
        """The database read a real account would cost, so timing tells little."""
        await self._repo.get_code(uuid.uuid4(), purpose)

    def _code_hmac(self, user_id: uuid.UUID, purpose: CodePurpose, code: str) -> str:
        return keyed_hash(self._code_key, f"{user_id}|{purpose.value}|{code}")

    async def _new_code(self, user_id: uuid.UUID, purpose: CodePurpose) -> str:
        """Replace the user's code for a purpose with a new one. No commit."""
        code = f"{secrets.randbelow(10**CODE_DIGITS):0{CODE_DIGITS}d}"
        await self._repo.replace_code(
            user_id, purpose, self._code_hmac(user_id, purpose, code), datetime.now(UTC), CODE_TTL
        )
        return code

    async def _new_code_after_cooldown(
        self, user_id: uuid.UUID, purpose: CodePurpose
    ) -> str | None:
        """Like ``_new_code``, but None (nothing changes) while the last code is younger than
        the resend cooldown. No commit."""
        current = await self._repo.get_code(user_id, purpose)
        if current is not None and datetime.now(UTC) - current.created_at < CODE_RESEND_COOLDOWN:
            return None
        return await self._new_code(user_id, purpose)

    async def _use_code(self, user_id: uuid.UUID, purpose: CodePurpose, code: str) -> bool:
        """True and the code is gone if it matches; a wrong guess counts, and the code is
        burned after CODE_MAX_ATTEMPTS. No commit."""
        stored = await self._repo.get_code(user_id, purpose)
        if stored is None:
            return False
        if stored.expires_at <= datetime.now(UTC) or stored.attempts >= CODE_MAX_ATTEMPTS:
            await self._repo.delete_code(user_id, purpose)
            return False
        if hmac.compare_digest(stored.code_hmac, self._code_hmac(user_id, purpose, code.strip())):
            await self._repo.delete_code(user_id, purpose)
            return True
        stored.attempts += 1
        if stored.attempts >= CODE_MAX_ATTEMPTS:
            await self._repo.delete_code(user_id, purpose)
        return False

    def _send(self, message: MailMessage) -> None:
        if self._outbox is None:
            msg = "IdentityService needs an outbox to send mail"
            raise RuntimeError(msg)
        self._outbox.send(message)

    async def _issue_pair(self, user_id: uuid.UUID) -> TokenPair:
        access, _ = create_token(user_id, TokenType.ACCESS, self._settings)
        refresh, refresh_claims = create_token(user_id, TokenType.REFRESH, self._settings)
        await self._repo.add_refresh_token(
            user_id, sha256_hex(refresh_claims.jti), refresh_claims.expires_at
        )
        return TokenPair(
            access_token=access,
            refresh_token=refresh,
            expires_in=self._settings.access_token_ttl_minutes * 60,
        )
