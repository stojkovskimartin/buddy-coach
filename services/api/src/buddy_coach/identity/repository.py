"""Persistence for users and refresh tokens."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.identity.models import AttemptWindow, EmailCode, RefreshToken, User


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
        """Delete expired codes and attempt windows that ended; returns how many rows."""
        codes = await self._session.execute(
            delete(EmailCode).where(EmailCode.expires_at < codes_before)
        )
        windows = await self._session.execute(
            delete(AttemptWindow).where(AttemptWindow.window_start < windows_before)
        )
        return int(getattr(codes, "rowcount", 0) or 0) + int(getattr(windows, "rowcount", 0) or 0)

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete the user's codes, refresh tokens and the account itself."""
        await self._session.execute(delete(EmailCode).where(EmailCode.user_id == user_id))
        await self._session.execute(delete(RefreshToken).where(RefreshToken.user_id == user_id))
        await self._session.execute(delete(User).where(User.id == user_id))
