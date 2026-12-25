"""Device recovery use cases: store day values, offer them to the check-in, forget them.

The values only prefill the check-in: readiness is computed from the saved check-in alone
(ADR-0026).
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from typing import Protocol

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.clock import local_date
from buddy_coach.core.deps import Clock
from buddy_coach.recovery.domain import (
    HRV_METHOD,
    KEEP_DAYS,
    DayValues,
    DeviceDay,
    Night,
    RecoverySource,
    day_values,
    device_day,
)
from buddy_coach.recovery.models import RecoveryDay
from buddy_coach.recovery.repository import RecoveryRepository
from buddy_coach.recovery.schemas import RecoveryDayOut, RecoveryImportResult


class TimezoneLookup(Protocol):
    """What the recovery module needs from the profile module."""

    async def timezone_for(self, user_id: uuid.UUID) -> str | None: ...


class RecoveryService:
    """``import_nights``, ``delete_nights`` and ``purge_expired`` commit; ``forget`` and
    ``erase_user`` join the caller's transaction."""

    def __init__(self, session: AsyncSession, profiles: TimezoneLookup, now: Clock) -> None:
        self._session = session
        self._repo = RecoveryRepository(session)
        self._profiles = profiles
        self._now = now

    async def import_nights(
        self,
        user_id: uuid.UUID,
        source: RecoverySource,
        nights: Sequence[Night],
        window_start: datetime | None = None,
    ) -> RecoveryImportResult:
        """Store a source's nights as day values.

        With ``window_start`` the nights are everything the source has since then: days after
        that day are replaced as a whole, so its corrections and deletions are followed; the
        first day itself may be cut off and is ignored. Without it (the phone), a value given
        replaces the stored one and a missing value keeps it.
        """
        timezone = await self._profiles.timezone_for(user_id)
        days, skipped = day_values(nights, timezone, self._now())
        if window_start is not None:
            first = local_date(window_start, timezone) + timedelta(days=1)
            days = {d: v for d, v in days.items() if d >= first}
        else:
            first = min(days, default=date.max)
        await self._repo.lock_user(user_id)
        stored = await self._repo.of_source(user_id, source, first)
        created = updated = 0
        for day, values in days.items():
            row = stored.pop(day, None)
            if row is None:
                row = RecoveryDay(user_id=user_id, day=day, source=source)
                self._repo.add(row)
                created += 1
            else:
                before = DayValues(row.sleep_min, row.hrv_ms, row.resting_hr)
                if window_start is None:
                    values = _filled(values, before)
                if values == before:
                    continue
                updated += 1
            row.sleep_min = values.sleep_min
            row.hrv_ms = values.hrv_ms
            row.hrv_method = HRV_METHOD[source] if values.hrv_ms is not None else None
            row.resting_hr = values.resting_hr
        if window_start is not None:
            for row in stored.values():  # the source no longer has these nights
                await self._repo.remove(row)
        await self._session.commit()
        return RecoveryImportResult(created=created, updated=updated, skipped=skipped)

    async def device_day(self, user_id: uuid.UUID, day: date) -> DeviceDay:
        """What the athlete's devices say about a day, for the check-in form."""
        rows = await self._repo.on(user_id, day)
        return device_day({r.source: DayValues(r.sleep_min, r.hrv_ms, r.resting_hr) for r in rows})

    async def sources(self, user_id: uuid.UUID) -> set[str]:
        """The devices the user has values from."""
        return await self._repo.sources(user_id)

    async def forget(self, user_id: uuid.UUID, source: RecoverySource) -> None:
        """Delete what a source brought (switched off or disconnected). Saved check-ins stay."""
        await self._repo.forget(user_id, source)

    async def delete_nights(self, user_id: uuid.UUID, source: RecoverySource) -> None:
        """Delete what a phone's health store brought, after an import still running."""
        await self._repo.lock_user(user_id)
        await self._repo.forget(user_id, source)
        await self._session.commit()

    async def purge_expired(self) -> int:
        """Delete every user's values older than ``KEEP_DAYS``; returns how many days."""
        removed = await self._repo.delete_before(
            local_date(self._now(), None) - timedelta(days=KEEP_DAYS)
        )
        await self._session.commit()
        return removed

    async def export_user(self, user_id: uuid.UUID) -> list[RecoveryDayOut]:
        """Every stored day of the user, for the data export."""
        return [RecoveryDayOut.model_validate(row) for row in await self._repo.all_of(user_id)]

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every stored day of the user."""
        await self._repo.erase(user_id)


def _filled(values: DayValues, before: DayValues) -> DayValues:
    def pick[T](new: T | None, old: T | None) -> T | None:
        return old if new is None else new

    return DayValues(
        pick(values.sleep_min, before.sleep_min),
        pick(values.hrv_ms, before.hrv_ms),
        pick(values.resting_hr, before.resting_hr),
    )
