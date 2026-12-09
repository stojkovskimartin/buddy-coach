"""Persistence for users, refresh tokens, e-mail codes, attempt windows and the second factor."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.identity.models import (
    AttemptWindow,
    EmailCode,
    MfaChallenge,
    RecoveryCode,
    RefreshToken,
    TotpFactor,
    User,
)


class IdentityRepository:
    """Data access for the identity module. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_user(self, user_id: uuid.UUID) -> User | None:
        """Return a user by id."""
        return await self._session.get(User, user_id)

    async def existing_ids(self, user_ids: Sequence[uuid.UUID]) -> set[uuid.UUID]:
        """Those of the given ids that belong to an account."""
        result = await self._session.execute(select(User.id).where(User.id.in_(user_ids)))
        return set(result.scalars().all())

    async def get_user_by_email(self, email: str) -> User | None:
        """Return a user by normalised email."""
        result = await self._session.execute(select(User).where(User.email == email))
        return result.scalar_one_or_none()

    async def add_user(self, email: str, password_hash: str) -> User:
        """Insert a user and flush to get its id."""
        user = User(email=email, password_hash=password_hash)
        self._session.add(user)
        await self._session.flush()
        return user

    async def add_refresh_token(
        self, user_id: uuid.UUID, jti_hash: str, expires_at: datetime
    ) -> None:
        """Store a newly issued refresh token."""
        self._session.add(RefreshToken(user_id=user_id, jti_hash=jti_hash, expires_at=expires_at))
        await self._session.flush()

    async def get_refresh_token(self, jti_hash: str) -> RefreshToken | None:
        """Return a refresh token by the hash of its id, locked for update."""
        result = await self._session.execute(
            select(RefreshToken).where(RefreshToken.jti_hash == jti_hash).with_for_update()
        )
        return result.scalar_one_or_none()

    async def revoke_all_for_user(
        self, user_id: uuid.UUID, at: datetime, reason: str = "reuse"
    ) -> None:
        """Revoke every active refresh token of a user (token reuse, account deletion)."""
        await self._session.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=at, revoked_reason=reason)
        )

    async def get_code(self, user_id: uuid.UUID, purpose: str) -> EmailCode | None:
        """The user's active code for a purpose, locked for update."""
        result = await self._session.execute(
            select(EmailCode)
            .where(EmailCode.user_id == user_id, EmailCode.purpose == purpose)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def replace_code(
        self, user_id: uuid.UUID, purpose: str, code_hmac: str, created_at: datetime, ttl: timedelta
    ) -> None:
        """Store a new code for a purpose, replacing the old one (one active code each; an
        upsert, so two requests at once cannot collide)."""
        values = {
            "code_hmac": code_hmac,
            "expires_at": created_at + ttl,
            "attempts": 0,
            "created_at": created_at,
        }
        await self._session.execute(
            insert(EmailCode)
            .values(id=uuid.uuid4(), user_id=user_id, purpose=purpose, **values)
            .on_conflict_do_update(
                index_elements=[EmailCode.user_id, EmailCode.purpose], set_=values
            )
        )

    async def delete_code(self, user_id: uuid.UUID, purpose: str) -> None:
        """Delete the user's code for a purpose, if any."""
        await self._session.execute(
            delete(EmailCode).where(EmailCode.user_id == user_id, EmailCode.purpose == purpose)
        )

    async def attempt_count(self, key_hmac: str, window_start: datetime) -> int:
        """A key's count in a window, without adding to it (0 when none)."""
        result = await self._session.execute(
            select(AttemptWindow.count).where(
                AttemptWindow.key_hmac == key_hmac, AttemptWindow.window_start == window_start
            )
        )
        return int(result.scalar_one_or_none() or 0)

    async def count_attempt(self, key_hmac: str, window_start: datetime) -> int:
        """Add one attempt to a key's window (atomically) and return the window's count."""
        statement = (
            insert(AttemptWindow)
            .values(key_hmac=key_hmac, window_start=window_start, count=1)
            .on_conflict_do_update(
                index_elements=[AttemptWindow.key_hmac, AttemptWindow.window_start],
                set_={"count": AttemptWindow.count + 1},
            )
            .returning(AttemptWindow.count)
        )
        result = await self._session.execute(statement)
        return int(result.scalar_one())

    async def delete_if_unverified(self, user_id: uuid.UUID) -> bool:
        """Delete the account only if it is still unverified (its codes and tokens go with it by
        the foreign keys); False when it was verified in the meantime or is gone."""
        result = await self._session.execute(
            delete(User)
            .where(User.id == user_id, User.email_verified_at.is_(None))
            .returning(User.id)
        )
        return result.scalar_one_or_none() is not None

    async def unverified_before(self, cutoff: datetime) -> list[uuid.UUID]:
        """Accounts created before ``cutoff`` whose e-mail was never verified."""
        result = await self._session.execute(
            select(User.id).where(User.email_verified_at.is_(None), User.created_at < cutoff)
        )
        return list(result.scalars().all())

    async def purge_expired(self, codes_before: datetime, windows_before: datetime) -> int:
        """Delete expired codes and second-factor challenges and attempt windows that ended;
        returns how many rows."""
        codes = await self._session.execute(
            delete(EmailCode).where(EmailCode.expires_at < codes_before)
        )
        challenges = await self._session.execute(
            delete(MfaChallenge).where(MfaChallenge.expires_at < codes_before)
        )
        windows = await self._session.execute(
            delete(AttemptWindow).where(AttemptWindow.window_start < windows_before)
        )
        return sum(
            int(getattr(result, "rowcount", 0) or 0) for result in (codes, challenges, windows)
        )

    async def get_totp(self, user_id: uuid.UUID) -> TotpFactor | None:
        """The user's authenticator secret (confirmed or waiting), locked for update."""
        result = await self._session.execute(
            select(TotpFactor)
            .where(TotpFactor.user_id == user_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def has_confirmed_totp(self, user_id: uuid.UUID) -> bool:
        """Whether the account has two-step login."""
        result = await self._session.execute(
            select(TotpFactor.user_id).where(
                TotpFactor.user_id == user_id, TotpFactor.confirmed_at.is_not(None)
            )
        )
        return result.scalar_one_or_none() is not None

    async def put_totp(self, user_id: uuid.UUID, secret_sealed: bytes) -> bool:
        """Store a new, unconfirmed secret, replacing an earlier unconfirmed one; False (nothing
        changes) when the user's secret is already confirmed."""
        values = {"secret_sealed": secret_sealed, "confirmed_at": None, "last_used_step": None}
        result = await self._session.execute(
            insert(TotpFactor)
            .values(user_id=user_id, **values)
            .on_conflict_do_update(
                index_elements=[TotpFactor.user_id],
                set_=values,
                where=TotpFactor.confirmed_at.is_(None),
            )
            .returning(TotpFactor.user_id)
        )
        return result.scalar_one_or_none() is not None

    async def delete_second_factor(self, user_id: uuid.UUID) -> None:
        """Remove waiting challenges, the recovery codes and the secret (2FA off), in the lock
        order of the identity service (the caller has locked the TOTP row first)."""
        for model in (MfaChallenge, RecoveryCode, TotpFactor):
            await self._session.execute(delete(model).where(model.user_id == user_id))

    async def replace_recovery_codes(self, user_id: uuid.UUID, code_hmacs: list[str]) -> None:
        """Replace every recovery code of the user with new ones."""
        await self._session.execute(delete(RecoveryCode).where(RecoveryCode.user_id == user_id))
        self._session.add_all(RecoveryCode(user_id=user_id, code_hmac=h) for h in code_hmacs)
        await self._session.flush()

    async def recovery_codes(self, user_id: uuid.UUID) -> list[RecoveryCode]:
        """The user's unused recovery codes, locked for update."""
        result = await self._session.execute(
            select(RecoveryCode).where(RecoveryCode.user_id == user_id).with_for_update()
        )
        return list(result.scalars().all())

    async def count_recovery_codes(self, user_id: uuid.UUID) -> int:
        """How many unused recovery codes the user has."""
        result = await self._session.execute(
            select(func.count()).select_from(RecoveryCode).where(RecoveryCode.user_id == user_id)
        )
        return int(result.scalar_one())

    async def delete_recovery_code(self, code_id: uuid.UUID) -> None:
        """Use up one recovery code."""
        await self._session.execute(delete(RecoveryCode).where(RecoveryCode.id == code_id))

    async def add_challenge(
        self,
        jti_hash: str,
        user_id: uuid.UUID,
        purpose: str,
        expires_at: datetime,
        new_password_hash: str | None = None,
    ) -> None:
        """Store a login or reset waiting for its second factor."""
        self._session.add(
            MfaChallenge(
                jti_hash=jti_hash,
                user_id=user_id,
                purpose=purpose,
                expires_at=expires_at,
                new_password_hash=new_password_hash,
                attempts=0,
            )
        )
        await self._session.flush()

    async def get_challenge(self, jti_hash: str) -> MfaChallenge | None:
        """A waiting challenge by the hash of its token's id, locked for update."""
        result = await self._session.execute(
            select(MfaChallenge)
            .where(MfaChallenge.jti_hash == jti_hash)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def delete_challenges(self, user_id: uuid.UUID) -> None:
        """Delete every waiting challenge of the user (after a password reset)."""
        await self._session.execute(delete(MfaChallenge).where(MfaChallenge.user_id == user_id))

    async def delete_challenge(self, jti_hash: str) -> None:
        """Use up or burn a challenge."""
        await self._session.execute(delete(MfaChallenge).where(MfaChallenge.jti_hash == jti_hash))

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete the user's codes, second factor, refresh tokens and the account itself."""
        await self.delete_second_factor(user_id)
        await self._session.execute(delete(EmailCode).where(EmailCode.user_id == user_id))
        await self._session.execute(delete(RefreshToken).where(RefreshToken.user_id == user_id))
        await self._session.execute(delete(User).where(User.id == user_id))
