"""Persistence for users, refresh tokens, e-mail codes, attempt windows, the second factor, the
backup address, changes of address and recoveries."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import (
    ColumnElement,
    RowMapping,
    case,
    delete,
    exists,
    func,
    or_,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.identity.models import (
    AttemptWindow,
    BackupEmail,
    EmailChange,
    EmailCode,
    MfaChallenge,
    MfaRecovery,
    RecoveryCode,
    RefreshToken,
    TotpFactor,
    User,
)


def _issued_at(ttl: timedelta) -> ColumnElement[datetime]:
    """When a refresh token was issued. Migration 0023 gave the tokens of that day its own time and
    the kind ``app``, which no login stores: their expiry still tells when they were issued."""
    return case(
        (
            RefreshToken.client_kind == "app",
            func.least(RefreshToken.created_at, RefreshToken.expires_at - ttl),
        ),
        else_=RefreshToken.created_at,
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

    async def lock_user(self, user_id: uuid.UUID) -> User | None:
        """Return a user as it is now, locked until the transaction ends. Whoever makes or ends
        sessions takes this lock before any other of the account, so neither misses the other.
        (``NO KEY UPDATE``: rows that only refer to the account can still be added.)"""
        result = await self._session.execute(
            select(User)
            .where(User.id == user_id)
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def get_user_by_email(self, email: str, *, lock: bool = False) -> User | None:
        """Return a user by normalised email, with ``lock`` locked like ``lock_user``."""
        statement = select(User).where(User.email == email)
        if lock:
            statement = statement.with_for_update(key_share=True).execution_options(
                populate_existing=True
            )
        result = await self._session.execute(statement)
        return result.scalar_one_or_none()

    async def add_user(self, email: str, password_hash: str) -> User:
        """Insert a user and flush to get its id."""
        user = User(email=email, password_hash=password_hash)
        self._session.add(user)
        await self._session.flush()
        return user

    async def add_refresh_token(
        self,
        user_id: uuid.UUID,
        jti_hash: str,
        expires_at: datetime,
        *,
        token_id: uuid.UUID,
        session_id: uuid.UUID,
        parent_id: uuid.UUID | None = None,
        created_at: datetime | None = None,
        client_kind: str = "app",
    ) -> None:
        """Store a newly issued refresh token. The caller holds ``lock_user``."""
        token = RefreshToken(
            id=token_id,
            user_id=user_id,
            session_id=session_id,
            jti_hash=jti_hash,
            expires_at=expires_at,
            parent_id=parent_id,
            client_kind=client_kind,
        )
        if created_at is not None:
            token.created_at = created_at
        self._session.add(token)
        await self._session.flush()

    async def session_of(self, user_id: uuid.UUID, named_id: uuid.UUID) -> uuid.UUID:
        """The session an id names: a session's id, or the id of one of its refresh tokens
        (access tokens from before migration 0027 carry that)."""
        result = await self._session.execute(
            select(RefreshToken.session_id).where(
                RefreshToken.user_id == user_id, RefreshToken.id == named_id
            )
        )
        return result.scalar_one_or_none() or named_id

    async def session_active(
        self, user_id: uuid.UUID, session_id: uuid.UUID, now: datetime
    ) -> bool:
        """Whether a session still has a usable refresh token."""
        result = await self._session.execute(
            select(
                exists().where(
                    RefreshToken.user_id == user_id,
                    RefreshToken.session_id == session_id,
                    RefreshToken.revoked_at.is_(None),
                    RefreshToken.expires_at > now,
                )
            )
        )
        return bool(result.scalar_one())

    async def session_records(self, user_id: uuid.UUID, ttl: timedelta) -> Sequence[RowMapping]:
        """Every stored session of a user as ``SessionRecord`` fields, the one used last first."""
        issued = _issued_at(ttl)
        last_used = func.max(issued)
        result = await self._session.execute(
            select(
                func.min(RefreshToken.client_kind).label("client_kind"),
                func.min(issued).label("first_used_at"),
                last_used.label("last_used_at"),
                func.max(RefreshToken.expires_at).label("expires_at"),
                case(
                    (
                        func.bool_and(RefreshToken.revoked_at.is_not(None)),
                        func.max(RefreshToken.revoked_at),
                    )
                ).label("ended_at"),
            )
            .where(RefreshToken.user_id == user_id)
            .group_by(RefreshToken.session_id)
            .order_by(last_used.desc(), RefreshToken.session_id)
        )
        return result.mappings().all()

    async def list_active_sessions(
        self, user_id: uuid.UUID, now: datetime, ttl: timedelta
    ) -> list[tuple[RefreshToken, datetime]]:
        """Return active, unexpired refresh tokens of a user and when each was issued, newest
        first."""
        issued = _issued_at(ttl)
        result = await self._session.execute(
            select(RefreshToken, issued)
            .where(
                RefreshToken.user_id == user_id,
                RefreshToken.revoked_at.is_(None),
                RefreshToken.expires_at > now,
            )
            .order_by(issued.desc(), RefreshToken.id.desc())
        )
        return [(token, at) for token, at in result.all()]

    async def revoke_session(
        self, user_id: uuid.UUID, session_id: uuid.UUID, at: datetime, reason: str = "revoked"
    ) -> bool:
        """Revoke every active, unexpired refresh token of one session of ``user_id``. Returns
        False when there is none: unknown, another account's, expired or already ended."""
        return await self._revoke(
            user_id,
            at,
            reason,
            RefreshToken.session_id == session_id,
            RefreshToken.expires_at > at,
        )

    async def revoke_other_sessions(
        self, user_id: uuid.UUID, keep_session_id: uuid.UUID, at: datetime, reason: str = "revoked"
    ) -> bool:
        """Revoke every active, unexpired refresh token of a user outside ``keep_session_id``;
        False when there was none."""
        return await self._revoke(
            user_id,
            at,
            reason,
            RefreshToken.session_id != keep_session_id,
            RefreshToken.expires_at > at,
        )

    async def get_refresh_token(self, jti_hash: str) -> RefreshToken | None:
        """Return a refresh token by the hash of its id, locked for update."""
        result = await self._session.execute(
            select(RefreshToken)
            .where(RefreshToken.jti_hash == jti_hash)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def get_refresh_token_children(self, parent_id: uuid.UUID) -> list[RefreshToken]:
        """Return all refresh tokens issued from ``parent_id``, locked in id order."""
        result = await self._session.execute(
            select(RefreshToken)
            .where(RefreshToken.parent_id == parent_id)
            .order_by(RefreshToken.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return list(result.scalars().all())

    async def newest_session_expiry(self, user_id: uuid.UUID) -> datetime | None:
        """When the newest refresh token of an active account expires (revoked or not)."""
        result = await self._session.execute(
            select(func.max(RefreshToken.expires_at))
            .join(User, User.id == RefreshToken.user_id)
            .where(RefreshToken.user_id == user_id, User.is_active.is_(True))
        )
        return result.scalar_one()

    async def revoke_all_for_user(
        self, user_id: uuid.UUID, at: datetime, reason: str = "reuse"
    ) -> None:
        """Revoke every active refresh token of a user (token reuse, password reset, two-step
        login changed, account deletion)."""
        await self._revoke(user_id, at, reason)

    async def _revoke(
        self, user_id: uuid.UUID, at: datetime, reason: str, *which: ColumnElement[bool]
    ) -> bool:
        """Revoke the user's active refresh tokens that match; False when there was none. The
        account is locked in a statement of its own first: the UPDATE then sees the token of a
        refresh or login that was in flight, which its own snapshot would miss."""
        await self.lock_user(user_id)
        result = await self._session.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None), *which)
            .values(revoked_at=at, revoked_reason=reason)
            .returning(RefreshToken.id)
        )
        return bool(result.scalars().all())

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

    async def purge_expired(
        self,
        codes_before: datetime,
        windows_before: datetime,
        unconfirmed_address_before: datetime,
        unconfirmed_totp_before: datetime,
        closed_recoveries_before: datetime,
        sessions_expired_before: datetime,
        changed_before: datetime,
    ) -> int:
        """Delete what no longer counts, each thing older than its moment: unconfirmed authenticator
        secrets, changes of address (done ones free the previous address; unconfirmed ones like
        unconfirmed backup addresses), codes and second-factor challenges, attempt windows,
        closed recoveries and expired refresh tokens; returns how many rows.

        Commits after each table, so it never holds one table's rows while it waits for
        another's and cannot deadlock with a request, whatever the order there.

        Being revoked is no reason to delete a refresh token: only its row can tell that it was
        used again."""
        removed = 0
        for statement in (
            delete(TotpFactor).where(
                TotpFactor.confirmed_at.is_(None),
                TotpFactor.created_at < unconfirmed_totp_before,
            ),
            delete(EmailChange).where(
                or_(
                    EmailChange.changed_at <= changed_before,
                    EmailChange.changed_at.is_(None)
                    & (EmailChange.requested_at < unconfirmed_address_before),
                )
            ),
            delete(EmailCode).where(EmailCode.expires_at < codes_before),
            delete(MfaChallenge).where(MfaChallenge.expires_at < codes_before),
            delete(AttemptWindow).where(AttemptWindow.window_start < windows_before),
            delete(BackupEmail).where(
                BackupEmail.verified_at.is_(None),
                BackupEmail.created_at < unconfirmed_address_before,
            ),
            delete(MfaRecovery).where(
                func.coalesce(MfaRecovery.cancelled_at, MfaRecovery.completed_at)
                < closed_recoveries_before
            ),
            delete(RefreshToken).where(RefreshToken.expires_at < sessions_expired_before),
        ):
            result = await self._session.execute(statement)
            await self._session.commit()
            removed += int(getattr(result, "rowcount", 0) or 0)
        return removed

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

    async def put_totp(self, user_id: uuid.UUID, secret_sealed: bytes, at: datetime) -> bool:
        """Store a new, unconfirmed secret, replacing an earlier unconfirmed one and refreshing
        ``created_at``; False (nothing changes) when the user's secret is already confirmed."""
        values = {
            "secret_sealed": secret_sealed,
            "confirmed_at": None,
            "last_used_step": None,
            "created_at": at,
        }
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

    async def totp_user_ids(self) -> list[uuid.UUID]:
        """Every account with an authenticator secret, confirmed or waiting."""
        return list((await self._session.execute(select(TotpFactor.user_id))).scalars().all())

    async def recovery_code_accounts(self) -> dict[int, set[uuid.UUID]]:
        """The accounts with unused recovery codes, by the id of the media key behind them."""
        result = await self._session.execute(
            select(RecoveryCode.key_id, RecoveryCode.user_id).distinct()
        )
        accounts: dict[int, set[uuid.UUID]] = {}
        for key_id, user_id in result:
            accounts.setdefault(key_id, set()).add(user_id)
        return accounts

    async def relabel_recovery_codes(self, user_id: uuid.UUID, wrong_id: int, key_id: int) -> None:
        """Correct the media key id on the user's recovery codes that name ``wrong_id``."""
        await self._session.execute(
            update(RecoveryCode)
            .where(RecoveryCode.user_id == user_id, RecoveryCode.key_id == wrong_id)
            .values(key_id=key_id)
        )

    async def delete_recovery_codes_under(self, user_id: uuid.UUID, key_id: int) -> int:
        """Delete the user's recovery codes made with this media key; returns how many."""
        result = await self._session.execute(
            delete(RecoveryCode)
            .where(RecoveryCode.user_id == user_id, RecoveryCode.key_id == key_id)
            .returning(RecoveryCode.id)
        )
        return len(result.scalars().all())

    async def replace_recovery_codes(
        self, user_id: uuid.UUID, code_hmacs: list[str], key_id: int
    ) -> None:
        """Replace every recovery code of the user with new ones, made with media key
        ``key_id``."""
        await self._session.execute(delete(RecoveryCode).where(RecoveryCode.user_id == user_id))
        self._session.add_all(
            RecoveryCode(user_id=user_id, code_hmac=h, key_id=key_id) for h in code_hmacs
        )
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

    async def challenge_purpose(self, jti_hash: str) -> str | None:
        """What a waiting challenge finishes; not locked."""
        result = await self._session.execute(
            select(MfaChallenge.purpose).where(MfaChallenge.jti_hash == jti_hash)
        )
        return result.scalar_one_or_none()

    async def delete_challenges(self, user_id: uuid.UUID) -> None:
        """Delete every waiting challenge of the user (after a password reset)."""
        await self._session.execute(delete(MfaChallenge).where(MfaChallenge.user_id == user_id))

    async def delete_challenge(self, jti_hash: str) -> None:
        """Use up or burn a challenge."""
        await self._session.execute(delete(MfaChallenge).where(MfaChallenge.jti_hash == jti_hash))

    async def get_backup_email(
        self, user_id: uuid.UUID, *, lock: bool = True
    ) -> BackupEmail | None:
        """The user's backup address (confirmed or waiting for its code), locked for update
        unless ``lock`` is False (reads that change nothing)."""
        statement = select(BackupEmail).where(BackupEmail.user_id == user_id)
        if lock:
            statement = statement.with_for_update()
        result = await self._session.execute(statement.execution_options(populate_existing=True))
        return result.scalar_one_or_none()

    async def verified_backup_email(self, user_id: uuid.UUID) -> str | None:
        """The user's backup address if it is confirmed (only then does it get mail)."""
        result = await self._session.execute(
            select(BackupEmail.email).where(
                BackupEmail.user_id == user_id, BackupEmail.verified_at.is_not(None)
            )
        )
        return result.scalar_one_or_none()

    async def put_backup_email(self, user_id: uuid.UUID, email: str, at: datetime) -> None:
        """Store a new, unconfirmed backup address, replacing the user's earlier one."""
        values = {"email": email, "verified_at": None, "created_at": at}
        await self._session.execute(
            insert(BackupEmail)
            .values(user_id=user_id, **values)
            .on_conflict_do_update(index_elements=[BackupEmail.user_id], set_=values)
        )

    async def delete_backup_email(self, user_id: uuid.UUID) -> None:
        """Remove the user's backup address, if any."""
        await self._session.execute(delete(BackupEmail).where(BackupEmail.user_id == user_id))

    async def address_in_use(self, email: str, changed_after: datetime) -> bool:
        """Whether an address is an account's (confirmed or still signing up) or reserved for the
        account that had it until a change after ``changed_after``. One statement, so a change
        committed meanwhile is seen whole or not at all."""
        result = await self._session.execute(
            select(
                or_(
                    exists().where(User.email == email),
                    exists().where(
                        EmailChange.old_email == email, EmailChange.changed_at > changed_after
                    ),
                )
            )
        )
        return bool(result.scalar_one())

    async def get_email_change(self, user_id: uuid.UUID) -> EmailChange | None:
        """The user's change of address, waiting or done. Not locked: whoever changes one holds
        the account's row, and the clean-up only takes rows that no longer count."""
        result = await self._session.execute(
            select(EmailChange)
            .where(EmailChange.user_id == user_id)
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def change_from(self, old_email: str, changed_after: datetime) -> EmailChange | None:
        """The change that took an account away from this address after ``changed_after``."""
        result = await self._session.execute(
            select(EmailChange)
            .where(EmailChange.old_email == old_email, EmailChange.changed_at > changed_after)
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def put_email_change(self, user_id: uuid.UUID, new_email: str, at: datetime) -> None:
        """Store an address waiting for its code, replacing the user's earlier change."""
        values = {
            "new_email": new_email,
            "requested_at": at,
            "old_email": None,
            "changed_at": None,
        }
        await self._session.execute(
            insert(EmailChange)
            .values(user_id=user_id, **values)
            .on_conflict_do_update(index_elements=[EmailChange.user_id], set_=values)
        )

    async def delete_email_change(self, user_id: uuid.UUID, *, waiting_only: bool = False) -> None:
        """Forget the user's change of address; with ``waiting_only`` a done one stays."""
        statement = delete(EmailChange).where(EmailChange.user_id == user_id)
        if waiting_only:
            statement = statement.where(EmailChange.changed_at.is_(None))
        await self._session.execute(statement)

    async def set_user_email(self, user_id: uuid.UUID, email: str) -> bool:
        """Give the account another address; False (nothing changes) when another account has it,
        also one that took it at this moment."""
        try:
            async with self._session.begin_nested():
                await self._session.execute(
                    update(User).where(User.id == user_id).values(email=email)
                )
        except IntegrityError:
            return False
        return True

    async def open_recovery(self, user_id: uuid.UUID, *, lock: bool = True) -> MfaRecovery | None:
        """The user's recovery that is neither cancelled nor completed, locked for update unless
        ``lock`` is False (reads that change nothing)."""
        statement = select(MfaRecovery).where(
            MfaRecovery.user_id == user_id,
            MfaRecovery.cancelled_at.is_(None),
            MfaRecovery.completed_at.is_(None),
        )
        if lock:
            statement = statement.with_for_update()
        result = await self._session.execute(statement.execution_options(populate_existing=True))
        return result.scalar_one_or_none()

    async def add_recovery(
        self, user_id: uuid.UUID, requested_at: datetime, eligible_at: datetime
    ) -> bool:
        """Open a recovery; False (nothing changes) when one is open already (the partial
        unique index decides, so two requests at once open one)."""
        result = await self._session.execute(
            insert(MfaRecovery)
            .values(
                id=uuid.uuid4(),
                user_id=user_id,
                requested_at=requested_at,
                eligible_at=eligible_at,
            )
            .on_conflict_do_nothing(
                index_elements=[MfaRecovery.user_id],
                index_where=MfaRecovery.cancelled_at.is_(None) & MfaRecovery.completed_at.is_(None),
            )
            .returning(MfaRecovery.id)
        )
        return result.scalar_one_or_none() is not None

    async def recoveries(self, user_id: uuid.UUID) -> list[MfaRecovery]:
        """Every recovery of the user, oldest first (for the export)."""
        result = await self._session.execute(
            select(MfaRecovery)
            .where(MfaRecovery.user_id == user_id)
            .order_by(MfaRecovery.requested_at)
        )
        return list(result.scalars().all())

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete the user's codes, second factor, backup address, change of address, recoveries,
        refresh tokens and the account itself."""
        await self.lock_user(user_id)
        await self.delete_second_factor(user_id)
        await self._session.execute(delete(MfaRecovery).where(MfaRecovery.user_id == user_id))
        await self.delete_backup_email(user_id)
        await self.delete_email_change(user_id)
        await self._session.execute(delete(EmailCode).where(EmailCode.user_id == user_id))
        await self._session.execute(delete(RefreshToken).where(RefreshToken.user_id == user_id))
        await self._session.execute(delete(User).where(User.id == user_id))
