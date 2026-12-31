"""Connection use cases: connect with OAuth, sync, choose what to import, history, disconnect.

Tokens are encrypted at rest. A sync claims the connection under a row lock (so two syncs never
refresh the same token), commits the claim and any rotated token at once, and saves the cursor
only after every page was imported. Every sync leaves a run with counts and an error code only
(ADR-0015). The health-data consent is checked before a sync and again right before each batch
is stored (ADR-0016): a withdrawal during a slow pull stops the sync.
"""

from __future__ import annotations

import asyncio
import logging
import secrets
import uuid
from collections.abc import Awaitable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Protocol

import jwt
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.body.domain import MAX_IMPORT_BATCH as MAX_WEIGHTS
from buddy_coach.body.schemas import ImportedWeight, WeightImportResult
from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.core.config import Settings
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import (
    ConsentRequiredError,
    DomainError,
    NotFoundError,
    ValidationFailedError,
)
from buddy_coach.core.jobs import enqueue
from buddy_coach.core.security import sha256_hex
from buddy_coach.integrations.clients import ProviderClient, PulledNights, Tokens
from buddy_coach.integrations.domain import (
    AUTO_ACTIVE_DAYS,
    AUTO_CALL_LIMIT,
    OPT_IN_KINDS,
    PROVIDER_KINDS,
    REFRESH_MARGIN,
    SYNC_ACCOUNT_JOB,
    SYNC_INTERVAL,
    DataKind,
    Provider,
    ProviderBusyError,
    ProviderError,
    ReconnectRequiredError,
    RecoveryFailedError,
    RecoveryNotAllowedError,
    SyncCounts,
    SyncOutcome,
    SyncTrigger,
    auto_sync_due,
    chosen_kinds,
    connection_status,
    in_use,
    rereads_on_resume,
)
from buddy_coach.integrations.models import Connection, SyncRun
from buddy_coach.integrations.repository import ConnectionRepository
from buddy_coach.integrations.schemas import (
    AutoSync,
    ConnectionRecord,
    ProviderOut,
    SyncOut,
    SyncRunOut,
)
from buddy_coach.recovery.domain import Night, RecoverySource
from buddy_coach.recovery.schemas import RecoveryImportResult
from buddy_coach.workouts.domain import MAX_IMPORT_BATCH as MAX_WORKOUTS
from buddy_coach.workouts.schemas import ImportedWorkout, ImportResult

STATE_AUDIENCE = "buddy-coach-oauth-state"
STATE_TTL = timedelta(minutes=10)
NOT_SYNCED = SyncOut(synced=False, last_sync_at=None, created=0, updated=0, skipped=0)

logger = logging.getLogger(__name__)


class WeightImporter(Protocol):
    """What the integrations module needs from the body module."""

    async def import_weights(
        self, user_id: uuid.UUID, weights: Sequence[ImportedWeight]
    ) -> WeightImportResult: ...


class WorkoutImporter(Protocol):
    """What the integrations module needs from the workouts module."""

    async def import_workouts(
        self, user_id: uuid.UUID, workouts: Sequence[ImportedWorkout]
    ) -> ImportResult: ...


class RecoveryStore(Protocol):
    """What the integrations module needs from the recovery module."""

    async def import_nights(
        self,
        user_id: uuid.UUID,
        source: RecoverySource,
        nights: Sequence[Night],
        window_start: datetime | None = None,
    ) -> RecoveryImportResult: ...

    async def forget(self, user_id: uuid.UUID, source: RecoverySource) -> None: ...


@dataclass(frozen=True, slots=True)
class _Access:
    """What revoking needs, read before the session is released for the network call."""

    provider: Provider
    access_token: str
    refresh_token: str
    expires_at: datetime
    provider_user_id: str | None
    needs_reauth: bool

    @classmethod
    def of(cls, connection: Connection) -> _Access:
        return cls(
            connection.provider,
            connection.access_token,
            connection.refresh_token,
            connection.access_expires_at,
            connection.provider_user_id,
            connection.needs_reauth,
        )


class ConsentCheck(Protocol):
    """Whether the user allowed a purpose (implemented by the consent module)."""

    async def has_consent(self, user_id: uuid.UUID, purpose: ConsentPurpose) -> bool: ...


class IntegrationsService:
    """Commits its own transactions."""

    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        clients: Mapping[Provider, ProviderClient],
        weights: WeightImporter,
        workouts: WorkoutImporter,
        recovery: RecoveryStore,
        consents: ConsentCheck,
        now: Clock,
    ) -> None:
        self._session = session
        self._repo = ConnectionRepository(session)
        self._settings = settings
        self._clients = clients
        self._weights = weights
        self._workouts = workouts
        self._recovery = recovery
        self._consents = consents
        self._now = now
        key = settings.integrations_key
        self._fernet = Fernet(key.get_secret_value()) if key else None

    async def providers(self, user_id: uuid.UUID) -> list[ProviderOut]:
        """Every provider: offered on this server, its status, data kinds and import choices."""
        connected = {c.provider: c for c in await self._repo.list(user_id)}
        latest = await self._repo.latest_runs([c.id for c in connected.values()])
        result = []
        for p in Provider:
            connection = connected.get(p)
            run = latest.get(connection.id) if connection else None
            status = connection_status(
                connected=connection is not None,
                needs_reauth=bool(connection and connection.needs_reauth),
                last_outcome=run.outcome if run else None,
            )
            imports = _chosen(connection) if connection else chosen_kinds(p, None)
            lacking = connection is not None and _lacks_permission(connection)
            result.append(
                ProviderOut(
                    provider=p,
                    available=self._available(p) is not None,
                    connected=status in {"connected", "error"},
                    status=status,
                    last_sync_at=connection.last_sync_at if connection else None,
                    last_error=run.error_code if run and status == "error" else None,
                    kinds=list(PROVIDER_KINDS[p]),
                    imports=imports,
                    needs_permission=[DataKind.RECOVERY] if lacking else [],
                    auto_sync=self._auto_sync(p),
                )
            )
        return result

    async def authorize_url(
        self, user_id: uuid.UUID, provider: Provider, *, recovery: bool = False
    ) -> str:
        """The provider's consent page; ``state`` binds the answer to this user for 10 minutes and
        can be used once. Sleep and recovery are asked for only when the athlete has switched them
        on: ``recovery`` for an account not connected yet, else the stored choice. The signed
        ``state`` keeps it."""
        await self._check_consent(user_id)
        client = self._client(provider)
        connection = await self._repo.get(user_id, provider)
        if connection is not None:
            recovery = DataKind.RECOVERY in _chosen(connection)
        recovery = recovery and DataKind.RECOVERY in PROVIDER_KINDS[provider]
        state, nonce, expires_at = self._state(user_id, provider, recovery=recovery)
        await self._repo.put_state(user_id, provider, sha256_hex(nonce), expires_at)
        await self._session.commit()
        return client.authorize_url(state, recovery=recovery)

    async def finish(
        self, user_id: uuid.UUID, provider: Provider, code: str, state: str
    ) -> SyncOut:
        """Store the tokens for the code the provider sent back, then run the first sync. A new
        connection starts with sleep and recovery on if this sign-in was started with them, also
        when the provider did not allow them (the hub then asks to sign in again). When
        the provider names another account than the stored one, the old one's access is ended;
        when it names the same one, the sync goes on where it was, so records deleted in the app
        do not come back."""
        asked_recovery, nonce = self._check_state(state, user_id, provider)
        await self._check_consent(user_id)
        now = self._now()
        client = self._client(provider)
        consumed = await self._repo.consume_state(user_id, provider, sha256_hex(nonce), now)
        await self._session.commit()  # burn the state before calling the provider
        if not consumed:
            raise ValidationFailedError(
                "The sign-in took too long or is invalid.", reason="connection_expired"
            )
        tokens = await client.exchange(code, now)
        granted = not client.recovery_scopes or (
            asked_recovery and (tokens.scopes is None or client.recovery_scopes <= tokens.scopes)
        )
        old = await self._repo.get(user_id, provider)
        if (
            old is not None
            and old.provider_user_id is not None
            and old.provider_user_id != tokens.provider_user_id
        ):
            stale = _Access.of(old)
            await self._session.rollback()
            await self._revoke(stale)
        for attempt in range(2):  # a second tab may insert the same connection at the same time
            connection = await self._repo.get(user_id, provider, lock=True)
            if connection is None:
                connection = Connection(
                    user_id=user_id,
                    provider=provider,
                    excluded_kinds=[],
                    opted_in_kinds=[DataKind.RECOVERY.value] if asked_recovery else [],
                )
                self._repo.add(connection)
            if (
                tokens.provider_user_id is None
                or connection.provider_user_id != tokens.provider_user_id
            ):
                connection.cursor = None  # possibly another account: start over
            connection.last_sync_at = None
            connection.needs_reauth = False
            connection.provider_user_id = tokens.provider_user_id
            connection.recovery_granted = granted
            self._store(connection, tokens)
            try:
                await self._session.commit()
                break
            except IntegrityError:
                await self._session.rollback()
                if attempt:
                    raise
        try:
            return await self.sync(user_id, provider, SyncTrigger.CONNECT)
        except ProviderError:  # connected; the athlete can sync again at once
            return NOT_SYNCED

    async def sync(
        self, user_id: uuid.UUID, provider: Provider, trigger: SyncTrigger = SyncTrigger.MANUAL
    ) -> SyncOut:
        """Bring in what changed since the last sync, of the kinds the athlete chose; each kind at
        most once every 10 minutes, so one just switched on comes in at once. An automatic sync
        gives each step at the provider a time limit and raises ``ProviderBusyError`` also when
        only the sleep was refused for too many requests. After the claim, the connection is
        changed again only while it holds the same tokens (a reconnect in between wins)."""
        await self._check_consent(user_id)
        client = self._client(provider)
        now = self._now()
        connection = await self._repo.get(user_id, provider, lock=True)
        if connection is None:
            raise NotFoundError("This account is not connected.")
        if connection.needs_reauth:
            await self._session.rollback()
            raise ReconnectRequiredError("Connect the account again.")
        previous = connection.last_sync_at
        recent = previous is not None and now - previous < SYNC_INTERVAL
        read_before = connection.recent_kinds if recent else []
        kinds = [k for k in _readable(connection) if k not in read_before]
        if recent and not kinds:
            await self._session.rollback()
            return SyncOut(synced=False, last_sync_at=previous, created=0, updated=0, skipped=0)
        cursor = connection.cursor
        limit = AUTO_CALL_LIMIT if trigger is SyncTrigger.AUTO else None
        busy: ProviderBusyError | None = None
        others = any(k is not DataKind.RECOVERY for k in kinds)
        recovery_refused = recovery_failed = False
        try:
            if connection.access_expires_at - now < REFRESH_MARGIN:
                refresh_token = self._decrypt(connection.refresh_token)
                tokens = await _within(limit, client.refresh(refresh_token, now))
                self._store(connection, tokens)
                if connection.provider_user_id is None:  # connected before it was stored
                    connection.provider_user_id = tokens.provider_user_id
            access_token = self._decrypt(connection.access_token)
        except ReconnectRequiredError:
            await self._needs_reauth(connection, now, trigger)
            raise
        except ProviderError as exc:  # a passing failure: the account stays as it was
            await self._session.rollback()
            if connection := await self._repo.get(user_id, provider, lock=True):
                await self._run(connection, now, trigger, SyncOutcome.FAILED, error_code=exc.code)
            await self._session.commit()
            raise
        claimed = connection.access_token
        connection.last_sync_at = now  # claims this sync; the lock ends with the commit
        connection.recent_kinds = [*read_before, *(k.value for k in kinds)]
        await self._session.commit()
        try:
            result, new_cursor = await self._import(
                client, user_id, access_token, now, cursor, kinds, limit
            )
            if DataKind.RECOVERY in kinds:
                # What came in is done, whatever happens to the sleep: reading it again would
                # bring back weigh-ins deleted in the app.
                if others and (connection := await self._claimed(user_id, provider, claimed)):
                    connection.cursor = new_cursor
                await self._session.commit()
                try:
                    pulled = await _within(limit, client.pull_recovery(access_token, now))
                except RecoveryNotAllowedError:  # the rest came in; the hub asks to sign in again
                    recovery_refused = True
                except ProviderError as exc:
                    if not others:
                        raise
                    busy = exc if isinstance(exc, ProviderBusyError) else None
                    recovery_failed = True
                else:
                    result = await self._import_nights(user_id, provider, claimed, pulled, result)
        except ReconnectRequiredError:
            await self._session.rollback()
            if connection := await self._claimed(user_id, provider, claimed):
                await self._needs_reauth(connection, now, trigger)
            raise
        except Exception as exc:
            # Release the claim, so "Sync now" works again at once.
            await self._session.rollback()
            if connection := await self._claimed(user_id, provider, claimed):
                # Only its own: another sync may have claimed other kinds meanwhile.
                mine = {k.value for k in kinds}
                connection.recent_kinds = [k for k in connection.recent_kinds if k not in mine]
                if connection.last_sync_at == now:
                    connection.last_sync_at = previous
                code = exc.code if isinstance(exc, DomainError) else "internal_error"
                await self._run(connection, now, trigger, SyncOutcome.FAILED, error_code=code)
            await self._session.commit()
            raise
        if connection := await self._claimed(user_id, provider, claimed):
            if DataKind.RECOVERY not in kinds:  # else saved before the sleep
                connection.cursor = new_cursor
            if recovery_refused:
                connection.recovery_granted = False
            outcome = SyncOutcome.FAILED if recovery_failed else SyncOutcome.OK
            await self._run(
                connection,
                now,
                trigger,
                outcome,
                counts=result,
                error_code=RecoveryFailedError.code if recovery_failed else None,
            )
        await self._session.commit()
        if busy is not None and trigger is SyncTrigger.AUTO:
            raise busy  # everything is saved; the caller leaves the provider alone
        missing = [DataKind.RECOVERY] if recovery_failed else []
        return SyncOut(synced=True, last_sync_at=now, missing=missing, **result.as_dict())

    async def auto_candidates(self) -> Sequence[tuple[uuid.UUID, Provider]]:
        """User and provider of the connections that may sync by themselves on this server, the
        ones tried longest ago first; ``sync_if_due`` decides on each."""
        providers = [p for p in Provider if self._auto_sync(p)]
        return await self._repo.with_tokens(providers)

    async def queue_webhook_syncs(self, provider: Provider, provider_user_id: str) -> None:
        """Queue a sync of every usable connection of the account that a verified webhook names.
        Nothing is queued where the provider does not sync by itself (ADR-0029). Commits."""
        if self._auto_sync(provider) is None:
            return
        for connection in await self._repo.by_provider_id(provider, provider_user_id):
            await self._queue_sync(connection)
        await self._session.commit()

    async def _queue_sync(self, connection: Connection) -> None:
        """Queue a sync for as soon as the 10-minute rule allows it; a job already waiting for
        this connection covers it. Nothing for a connection deleted in the meantime: the job would
        outlive the account."""
        if not await self._repo.keep(connection.id):
            return
        run_at = now = self._now()
        if connection.last_sync_at is not None:
            run_at = max(now, connection.last_sync_at + SYNC_INTERVAL)
        user_id, provider = str(connection.user_id), connection.provider.value
        await enqueue(
            self._session,
            SYNC_ACCOUNT_JOB,
            {"user_id": user_id, "provider": provider},
            now=now,
            run_at=run_at,
            dedupe_key=f"{SYNC_ACCOUNT_JOB}:{provider}:{user_id}",
        )

    async def sync_from_webhook(
        self, user_id: uuid.UUID, provider: Provider, last_seen: datetime | None
    ) -> bool:
        """The sync a webhook asked for, under the rules of the automatic sync except its
        interval. After a failure the hourly automatic sync tries again, so a webhook never
        shortens that wait. When another sync has just run, this one is queued again for the end
        of the 10 minutes. False without a sync; raises like ``sync``."""
        if self._auto_sync(provider) is None:
            return False
        if not await self._may_auto_sync(user_id, provider, last_seen, timedelta(0)):
            return False
        connection = await self._repo.get(user_id, provider)
        last = connection.last_sync_at if connection else None
        # Within the 10 minutes ``sync`` would read only kinds chosen since, not what is new.
        if last is None or self._now() - last >= SYNC_INTERVAL:
            if (await self.sync(user_id, provider, SyncTrigger.AUTO)).synced:
                return True
            connection = await self._repo.get(user_id, provider)
        if connection is not None:
            await self._queue_sync(connection)
            await self._session.commit()
        return False

    async def sync_if_due(
        self, user_id: uuid.UUID, provider: Provider, last_seen: datetime | None
    ) -> bool:
        """The automatic sync of one account. False, without asking the provider, when it is not
        due, the athlete has not used the app lately, the current health-data consent is missing,
        nothing is chosen or the account must be signed in to again. Raises like ``sync``."""
        interval = timedelta(hours=self._settings.auto_sync_hours)
        if not await self._may_auto_sync(user_id, provider, last_seen, interval):
            return False
        return (await self.sync(user_id, provider, SyncTrigger.AUTO)).synced

    async def _may_auto_sync(
        self,
        user_id: uuid.UUID,
        provider: Provider,
        last_seen: datetime | None,
        interval: timedelta,
    ) -> bool:
        """Whether the account may sync without the athlete asking: usable, in use, allowed, and
        ``interval`` (or the longer wait after failures) since its last sync."""
        now = self._now()
        connection = await self._repo.get(user_id, provider)
        if (
            connection is None
            or connection.needs_reauth
            or not _readable(connection)
            or not in_use(provider, last_seen, now)
            or not await self._consents.has_consent(user_id, ConsentPurpose.HEALTH_DATA)
        ):
            return False
        history = await self._repo.runs([connection.id])
        runs = [(r.started_at, r.outcome, r.error_code) for r in history]
        return auto_sync_due(runs, interval, now)

    async def set_imports(
        self, user_id: uuid.UUID, provider: Provider, imports: Sequence[DataKind]
    ) -> ProviderOut:
        """Choose the kinds to import from now on. A kind switched on again is read from the
        start of the provider's window only when another kind kept the cursor moving meanwhile
        (``rereads_on_resume``); otherwise nothing was skipped, and records deleted in the app
        must not come back. Switching sleep and recovery off deletes the device values at once;
        saved check-ins keep theirs."""
        supported = PROVIDER_KINDS[provider]
        if any(kind not in supported for kind in imports):
            raise ValidationFailedError("This account cannot bring in that kind of data.")
        connection = await self._repo.get(user_id, provider, lock=True)
        if connection is None:
            raise NotFoundError("This account is not connected.")
        before = _chosen(connection)
        if rereads_on_resume(before, imports):
            connection.cursor = None
        connection.excluded_kinds = [
            k.value for k in supported if k not in imports and k not in OPT_IN_KINDS
        ]
        connection.opted_in_kinds = [k.value for k in OPT_IN_KINDS if k in imports]
        if DataKind.RECOVERY in before and DataKind.RECOVERY not in imports:
            await self._recovery.forget(user_id, RecoverySource(provider.value))
        await self._session.commit()
        return next(p for p in await self.providers(user_id) if p.provider == provider)

    async def runs(self, user_id: uuid.UUID, provider: Provider) -> list[SyncRunOut]:
        """The connection's recent syncs, newest first (none when not connected)."""
        connection = await self._repo.get(user_id, provider)
        if connection is None:
            return []
        return [SyncRunOut.model_validate(r) for r in await self._repo.runs([connection.id])]

    async def disconnect(self, user_id: uuid.UUID, provider: Provider) -> None:
        """End the access at the provider where it offers that (outside the row lock), forget
        the tokens and the history. Weights, workouts and saved check-ins stay; the device
        values offered to the check-in go."""
        connection = await self._repo.get(user_id, provider)
        if connection is None:
            raise NotFoundError("This account is not connected.")
        access = _Access.of(connection)
        await self._session.rollback()
        await self._revoke(access)
        if connection := await self._repo.get(user_id, provider, lock=True):
            await self._repo.remove(connection)
            await self._recovery.forget(user_id, RecoverySource(provider.value))
        await self._repo.delete_state(user_id, provider)
        await self._session.commit()

    async def revoke_user(self, user_id: uuid.UUID) -> None:
        """End the access at the provider for every connection of the user, before the account
        is erased (best effort, never raises; Polar's terms ask for it). Commits nothing."""
        accesses = [_Access.of(c) for c in await self._repo.list(user_id)]
        await self._session.rollback()
        for access in accesses:
            await self._revoke(access)

    async def export_user(self, user_id: uuid.UUID) -> list[ConnectionRecord]:
        """Every connection of the user with its sync history, for the data export."""
        connections = await self._repo.list(user_id)
        runs = await self._repo.runs([c.id for c in connections])
        return [
            ConnectionRecord(
                provider=c.provider,
                created_at=c.created_at,
                last_sync_at=c.last_sync_at,
                needs_reauth=c.needs_reauth,
                provider_user_id=c.provider_user_id,
                imports=_chosen(c),
                runs=[SyncRunOut.model_validate(r) for r in runs if r.connection_id == c.id],
            )
            for c in connections
        ]

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every connection of the user and, with them, their sync history. Joins the
        caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    async def _import(
        self,
        client: ProviderClient,
        user_id: uuid.UUID,
        access_token: str,
        now: datetime,
        cursor: int | None,
        kinds: Sequence[DataKind],
        limit: timedelta | None,
    ) -> tuple[SyncCounts, int | None]:
        if not set(kinds) - {DataKind.RECOVERY}:  # paused: the provider is not asked for these
            return SyncCounts(), cursor
        pulled = await _within(limit, client.pull(access_token, now, cursor))
        counts = SyncCounts(skipped=pulled.skipped)
        chosen_weights = pulled.weights if DataKind.WEIGHTS in kinds else []
        chosen_workouts = pulled.workouts if DataKind.WORKOUTS in kinds else []
        for start in range(0, len(chosen_weights), MAX_WEIGHTS):
            weights = chosen_weights[start : start + MAX_WEIGHTS]
            await self._check_consent(user_id)  # each batch commits; the consent may be gone
            result = await self._weights.import_weights(user_id, weights)
            counts = counts.add(result.created, result.updated, result.skipped)
        for start in range(0, len(chosen_workouts), MAX_WORKOUTS):
            workouts = chosen_workouts[start : start + MAX_WORKOUTS]
            await self._check_consent(user_id)
            done = await self._workouts.import_workouts(user_id, workouts)
            counts = counts.add(done.created, done.updated, done.skipped)
        return counts, pulled.cursor

    async def _import_nights(
        self,
        user_id: uuid.UUID,
        provider: Provider,
        claimed: str,
        pulled: PulledNights,
        counts: SyncCounts,
    ) -> SyncCounts:
        """Store the nights unless the athlete switched them off, disconnected or withdrew the
        consent while they were read (the connection stays locked until they are stored)."""
        await self._check_consent(user_id)
        connection = await self._claimed(user_id, provider, claimed)
        if connection is None or DataKind.RECOVERY not in _chosen(connection):
            await self._session.rollback()
            return counts
        done = await self._recovery.import_nights(
            user_id, RecoverySource(provider.value), pulled.nights, pulled.since
        )
        return counts.add(done.created, done.updated, done.skipped + pulled.skipped)

    async def _claimed(
        self, user_id: uuid.UUID, provider: Provider, claimed: str
    ) -> Connection | None:
        """The connection, locked, if it still holds the tokens the sync claimed it with."""
        connection = await self._repo.get(user_id, provider, lock=True)
        return connection if connection and connection.access_token == claimed else None

    async def _revoke(self, access: _Access) -> None:
        client = self._available(access.provider)
        if client is None:
            return
        if not client.revoke_needs_token:  # Withings: the provider user id is enough
            token = ""
        elif access.needs_reauth:  # the tokens were blanked: nothing to revoke with
            return
        try:
            if client.revoke_needs_token:
                token = self._decrypt(access.access_token)
                now = self._now()
                if access.expires_at <= now:  # never revoke with a token known to be expired
                    refresh_token = self._decrypt(access.refresh_token)
                    token = (await client.refresh(refresh_token, now)).access_token
            await client.revoke(token, access.provider_user_id)
        except (ProviderError, ReconnectRequiredError) as exc:
            # Our copy goes anyway; the provider's side is left to the athlete.
            logger.warning(
                "integration_revoke_failed",
                extra={"provider": access.provider.value, "error": type(exc).__name__},
            )

    async def _needs_reauth(
        self, connection: Connection, now: datetime, trigger: SyncTrigger
    ) -> None:
        """The provider refused the tokens: blank them, keep the connection and its history,
        and ask for a new sign-in. Commits."""
        connection.needs_reauth = True
        connection.access_token = ""
        connection.refresh_token = ""
        await self._run(
            connection, now, trigger, SyncOutcome.REAUTH, error_code=ReconnectRequiredError.code
        )
        await self._session.commit()

    async def _run(
        self,
        connection: Connection,
        now: datetime,
        trigger: SyncTrigger,
        outcome: SyncOutcome,
        *,
        counts: SyncCounts | None = None,
        error_code: str | None = None,
    ) -> None:
        counts = counts or SyncCounts()
        run = SyncRun(
            connection_id=connection.id,
            started_at=now,
            trigger=trigger,
            outcome=outcome,
            created=counts.created,
            updated=counts.updated,
            skipped=counts.skipped,
            error_code=error_code,
        )
        await self._repo.add_run(run, now)

    async def _check_consent(self, user_id: uuid.UUID) -> None:
        if not await self._consents.has_consent(user_id, ConsentPurpose.HEALTH_DATA):
            raise ConsentRequiredError(ConsentPurpose.HEALTH_DATA.value)

    def _auto_sync(self, provider: Provider) -> AutoSync | None:
        """How this provider syncs by itself on this server, None when it does not."""
        hours = self._settings.auto_sync_hours
        allowed = provider.value in self._settings.auto_sync_providers
        if not hours or not allowed or self._available(provider) is None:
            return None
        return AutoSync(every_hours=hours, active_days=AUTO_ACTIVE_DAYS[provider])

    def _available(self, provider: Provider) -> ProviderClient | None:
        return self._clients.get(provider) if self._fernet else None

    def _client(self, provider: Provider) -> ProviderClient:
        client = self._available(provider)
        if client is None:
            raise ValidationFailedError("This connection is not set up on this server.")
        return client

    def _store(self, connection: Connection, tokens: Tokens) -> None:
        assert self._fernet is not None  # noqa: S101  # _client() checked it
        connection.access_token = self._fernet.encrypt(tokens.access_token.encode()).decode()
        connection.refresh_token = self._fernet.encrypt(tokens.refresh_token.encode()).decode()
        connection.access_expires_at = tokens.expires_at

    def _decrypt(self, value: str) -> str:
        assert self._fernet is not None  # noqa: S101  # _client() checked it
        try:
            return self._fernet.decrypt(value.encode()).decode()
        except InvalidToken as exc:  # the key was changed: the stored tokens are unusable
            raise ReconnectRequiredError("Connect the account again.") from exc

    def _state(
        self, user_id: uuid.UUID, provider: Provider, *, recovery: bool
    ) -> tuple[str, str, datetime]:
        now = self._now()
        exp = int((now + STATE_TTL).timestamp())
        nonce = secrets.token_urlsafe(16)
        claims = {
            "sub": str(user_id),
            "provider": provider.value,
            "recovery": recovery,
            "aud": STATE_AUDIENCE,
            "iat": int(now.timestamp()),
            "exp": exp,
            "nonce": nonce,
        }
        secret = self._settings.jwt_secret.get_secret_value()
        token = jwt.encode(claims, secret, algorithm=self._settings.jwt_algorithm)
        return token, nonce, datetime.fromtimestamp(exp, UTC)

    def _check_state(self, state: str, user_id: uuid.UUID, provider: Provider) -> tuple[bool, str]:
        """Refuse a foreign, late or malformed ``state``; returns whether the sign-in asked for
        sleep and recovery and the state's nonce."""
        try:
            claims = jwt.decode(
                state,
                self._settings.jwt_secret.get_secret_value(),
                algorithms=[self._settings.jwt_algorithm],
                audience=STATE_AUDIENCE,
                # Times are checked against the app's clock below, like every other time rule.
                options={
                    "require": ["sub", "provider", "aud", "exp", "nonce"],
                    "verify_exp": False,
                    "verify_iat": False,
                },
            )
        except jwt.PyJWTError as exc:
            raise ValidationFailedError(
                "The sign-in took too long or is invalid.", reason="connection_expired"
            ) from exc
        nonce = claims.get("nonce")
        if (
            claims["sub"] != str(user_id)
            or claims["provider"] != provider.value
            or int(claims["exp"]) < self._now().timestamp()
            or not isinstance(nonce, str)
            or not nonce
        ):
            raise ValidationFailedError(
                "The sign-in took too long or is invalid.", reason="connection_expired"
            )
        return claims.get("recovery") is True, nonce


async def purge_expired_states(session: AsyncSession, now: datetime) -> int:
    """Delete expired pending OAuth states (nightly maintenance); commits and returns how many."""
    removed = await ConnectionRepository(session).purge_expired_states(now)
    await session.commit()
    return removed


def _chosen(connection: Connection) -> list[DataKind]:
    return chosen_kinds(connection.provider, connection.excluded_kinds, connection.opted_in_kinds)


def _readable(connection: Connection) -> list[DataKind]:
    """The chosen kinds that this sign-in covers."""
    return [
        k for k in _chosen(connection) if k is not DataKind.RECOVERY or connection.recovery_granted
    ]


async def _within[T](limit: timedelta | None, call: Awaitable[T]) -> T:
    """The provider's answer, or a ``ProviderError`` after ``limit`` (None: no limit but the HTTP
    client's own)."""
    try:
        async with asyncio.timeout(limit.total_seconds() if limit is not None else None):
            return await call
    except TimeoutError as exc:
        raise ProviderError("The service took too long. Try again later.") from exc


def _lacks_permission(connection: Connection) -> bool:
    """Sleep and recovery are switched on, but the current sign-in does not cover them."""
    return DataKind.RECOVERY in _chosen(connection) and not connection.recovery_granted
