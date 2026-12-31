"""Rules for direct account connections, free of frameworks."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import Any

from buddy_coach.core.errors import DomainError

SYNC_ACCOUNT_JOB = "integrations.sync_account"
"""The background job that syncs one account after a webhook (ADR-0034)."""
SYNC_INTERVAL = timedelta(minutes=10)
"""Withings asks for at most one poll per user every 10 minutes; the same for every provider."""
FIRST_SYNC = timedelta(days=365)
"""The first sync brings in the last year."""
RECOVERY_WINDOW = timedelta(days=15)
"""Sleep and recovery are read again for this long on every sync (no cursor): enough for the
check-in's 7 late days, and the provider's corrections are followed."""
REFRESH_MARGIN = timedelta(minutes=5)
FUTURE_TOLERANCE = timedelta(hours=1)
MAX_PAGES = 50
"""Bounds one sync; the cursor is only saved after the last page, so nothing is lost."""

RUN_RETENTION = timedelta(days=90)
MAX_RUNS = 50
"""Sync history kept per connection: the newest 50 runs, none older than 90 days."""

AUTO_SLACK = timedelta(minutes=15)
"""An automatic sync may come this much early, so the hourly timer's random delay does not push an
account to the next hour."""
AUTO_RETRY = timedelta(hours=1)
AUTO_RETRY_MAX = timedelta(hours=24)
"""After a failed sync the next automatic one waits 1 hour, doubled per further failure, up to a
day."""
AUTO_CALL_LIMIT = timedelta(minutes=2)
"""Longest one step at the provider (tokens, records, sleep) may take in an automatic sync."""

WITHINGS_WEIGHT = 1
WITHINGS_AMBIGUOUS = 1
"""``attrib`` of a weigh-in the scale could not assign to one person (a guest on the scale)."""


class Provider(StrEnum):
    """Accounts that can be connected directly."""

    WITHINGS = "withings"  # smart-scale weights, sleep
    WHOOP = "whoop"  # workouts, recovery
    POLAR = "polar"  # workouts, recovery


class DataKind(StrEnum):
    """What a provider can bring in; the athlete chooses per connection."""

    WEIGHTS = "weights"
    WORKOUTS = "workouts"
    RECOVERY = "recovery"
    """Sleep and, where the provider offers them, HRV and resting heart rate (ADR-0026)."""


PROVIDER_KINDS: dict[Provider, tuple[DataKind, ...]] = {
    Provider.WITHINGS: (DataKind.WEIGHTS, DataKind.RECOVERY),
    Provider.WHOOP: (DataKind.WORKOUTS, DataKind.RECOVERY),
    Provider.POLAR: (DataKind.WORKOUTS, DataKind.RECOVERY),
}

AUTO_ACTIVE_DAYS: dict[Provider, int] = {
    Provider.WITHINGS: 3,
    Provider.WHOOP: 14,
    Provider.POLAR: 14,
}
"""Accounts sync by themselves only for athletes who used the app in the last days: nobody else
needs the data. Withings allows calls only for a purpose, so its limit is short (ADR-0029)."""

OPT_IN_KINDS = frozenset({DataKind.RECOVERY})
"""Off until the athlete chooses them; every other kind is on until switched off."""


class ConnectionStatus(StrEnum):
    """How a provider stands for the athlete."""

    NOT_CONNECTED = "not_connected"
    CONNECTED = "connected"
    ERROR = "error"
    """Connected, but the newest sync failed."""
    NEEDS_REAUTH = "needs_reauth"
    """The provider refused the connection: sign in again."""


class SyncTrigger(StrEnum):
    """What started a sync."""

    CONNECT = "connect"
    MANUAL = "manual"
    AUTO = "auto"


class SyncOutcome(StrEnum):
    """How a sync ended."""

    OK = "ok"
    FAILED = "failed"
    REAUTH = "reauth"


def connection_status(
    *, connected: bool, needs_reauth: bool, last_outcome: SyncOutcome | None
) -> ConnectionStatus:
    """The status shown for a provider, from its connection and its newest sync run."""
    if not connected:
        return ConnectionStatus.NOT_CONNECTED
    if needs_reauth:
        return ConnectionStatus.NEEDS_REAUTH
    if last_outcome is SyncOutcome.FAILED:
        return ConnectionStatus.ERROR
    return ConnectionStatus.CONNECTED


def in_use(provider: Provider, last_seen: datetime | None, now: datetime) -> bool:
    """Whether the athlete used the app recently enough for this provider's automatic sync. A
    time in the future (the session lifetime was shortened) says nothing, so it does not count."""
    if last_seen is None:
        return False
    return timedelta(0) <= now - last_seen <= timedelta(days=AUTO_ACTIVE_DAYS[provider])


def auto_sync_due(
    runs: Sequence[tuple[datetime, SyncOutcome, str | None]], interval: timedelta, now: datetime
) -> bool:
    """Whether the next automatic sync is due, from the connection's runs (start, outcome,
    error code), newest first: one ``interval`` after the last run, or after failures 1 h, 2 h,
    4 h ... up to a day. When only the sleep failed, the rest came in, so that is no failure here.
    A sync that was cut off left no run, so it is due again at once."""
    if not runs:
        return True
    failures = 0
    for _, outcome, error_code in runs:
        if outcome is not SyncOutcome.FAILED or error_code == RecoveryFailedError.code:
            break
        failures += 1
    wait = min(AUTO_RETRY * 2 ** min(failures - 1, 10), AUTO_RETRY_MAX) if failures else interval
    return now - runs[0][0] >= wait - AUTO_SLACK


def rereads_on_resume(before: list[DataKind], after: Sequence[DataKind]) -> bool:
    """Whether switching kinds back on must read the provider's window again: only when a kind
    is switched on while another one stayed on, because then the cursor moved past the switched
    off kind's records. Otherwise the provider was not asked meanwhile, and reading again would
    bring back records deleted in the app. Recovery has no cursor and never counts."""
    after = [kind for kind in after if kind is not DataKind.RECOVERY]
    switched_on = any(kind not in before for kind in after)
    stayed_on = any(kind in before for kind in after)
    return switched_on and stayed_on


def chosen_kinds(
    provider: Provider, excluded: list[str] | None, opted_in: list[str] | None = None
) -> list[DataKind]:
    """The provider's kinds the athlete imports: all but those switched off, and of the
    ``OPT_IN_KINDS`` only those switched on."""
    return [
        k
        for k in PROVIDER_KINDS[provider]
        if (k.value in (opted_in or []) if k in OPT_IN_KINDS else k.value not in (excluded or []))
    ]


class ProviderError(DomainError):
    """The provider failed or answered with an error; trying again later may work."""

    status_code = 502
    code = "provider_error"
    title = "The connected service did not answer as expected"


class ProviderBusyError(ProviderError):
    """The provider asked for fewer requests: the automatic sync leaves it alone for this run."""


class RecoveryNotAllowedError(ProviderError):
    """The provider does not give sleep and recovery for this sign-in (the permission was not
    asked for or not given). The rest of the connection works."""


class RecoveryFailedError(ProviderError):
    """Recorded in the sync history when only sleep and recovery did not come in."""

    code = "recovery_failed"


class WebhookNotConfiguredError(DomainError):
    """This server has no secret to check the provider's webhooks with."""

    status_code = 503
    code = "webhook_not_configured"
    title = "Webhooks are not configured"


class ReconnectRequiredError(DomainError):
    """The provider no longer accepts the connection (revoked, expired or changed password)."""

    status_code = 409
    code = "reconnect_required"
    title = "Connect the account again"


@dataclass(frozen=True, slots=True)
class SyncCounts:
    """New, updated and skipped (implausible, or deleted by the athlete) records of one sync."""

    created: int = 0
    updated: int = 0
    skipped: int = 0

    def add(self, created: int, updated: int, skipped: int) -> SyncCounts:
        """The counts with one more import added."""
        return SyncCounts(self.created + created, self.updated + updated, self.skipped + skipped)

    def as_dict(self) -> dict[str, int]:
        """For the response."""
        return {"created": self.created, "updated": self.updated, "skipped": self.skipped}


@dataclass(frozen=True, slots=True)
class Reading:
    """One weigh-in from the provider."""

    external_id: str
    measured_at: datetime
    weight_kg: float


@dataclass(frozen=True, slots=True)
class MeasurePage:
    """One page of measurements and where to continue."""

    readings: list[Reading]
    update_time: int | None
    more: bool
    offset: int


def parse_withings_measures(body: dict[str, Any], now: datetime) -> MeasurePage:
    """Weights in kg from a Withings ``getmeas`` body. Guests on the scale and readings dated in
    the future (a wrong scale clock) are left out, so they never block a sync."""
    readings: list[Reading] = []
    for group in body.get("measuregrps") or []:
        if group.get("attrib") == WITHINGS_AMBIGUOUS:
            continue
        measured_at = datetime.fromtimestamp(int(group["date"]), UTC)
        if measured_at > now + FUTURE_TOLERANCE:
            continue
        for measure in group.get("measures") or []:
            if measure.get("type") == WITHINGS_WEIGHT:
                kg = int(measure["value"]) * 10.0 ** int(measure["unit"])
                readings.append(Reading(str(group["grpid"]), measured_at, round(kg, 2)))
    update_time = body.get("updatetime")
    return MeasurePage(
        readings=readings,
        update_time=int(update_time) if update_time is not None else None,
        more=bool(body.get("more")),
        offset=int(body.get("offset") or 0),
    )
