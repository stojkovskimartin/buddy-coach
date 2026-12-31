"""Daily check-in use cases."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Collection, Sequence
from dataclasses import asdict
from datetime import date, timedelta
from typing import Protocol

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.checkin.domain import (
    BASELINE_DAYS,
    CheckinValues,
    new_baselines,
    readiness_for,
    resting_hr_baseline_on,
    validate_day,
    validate_range,
    with_sources,
)
from buddy_coach.checkin.events import CheckinSaved
from buddy_coach.checkin.models import DailyCheckin
from buddy_coach.checkin.repository import CheckinRepository
from buddy_coach.checkin.schemas import (
    CheckinIn,
    CheckinOut,
    CheckinRecord,
    DeviceReadingOut,
    DeviceValuesOut,
    ReadinessOut,
)
from buddy_coach.core.clock import local_date
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import NotFoundError
from buddy_coach.core.events import EventBus
from buddy_coach.recovery.domain import DeviceDay, Reading


class TimezoneLookup(Protocol):
    """What the check-in module needs from the profile module."""

    async def timezone_for(self, user_id: uuid.UUID) -> str | None: ...


class DeviceValues(Protocol):
    """What the check-in module needs from the recovery module."""

    async def device_day(self, user_id: uuid.UUID, day: date) -> DeviceDay: ...

    async def sources(self, user_id: uuid.UUID) -> set[str]: ...


def _values(checkin: DailyCheckin) -> CheckinValues:
    return CheckinValues(
        sleep_quality=checkin.sleep_quality,
        soreness=checkin.soreness,
        mood=checkin.mood,
        sleep_hours=checkin.sleep_hours,
        hrv_ms=checkin.hrv_ms,
        resting_hr=checkin.resting_hr,
        pain=checkin.pain,
        sleep_hours_source=checkin.sleep_hours_source,
        hrv_source=checkin.hrv_source,
        hrv_method=checkin.hrv_method,
        resting_hr_source=checkin.resting_hr_source,
    )


class CheckinService:
    """Save check-ins and compute readiness. Commits its own transactions."""

    def __init__(
        self,
        session: AsyncSession,
        events: EventBus,
        profiles: TimezoneLookup,
        devices: DeviceValues,
        now: Clock,
    ) -> None:
        self._session = session
        self._repo = CheckinRepository(session)
        self._events = events
        self._profiles = profiles
        self._devices = devices
        self._now = now

    async def local_today(self, user_id: uuid.UUID) -> date:
        """Today in the athlete's time zone (UTC until the profile exists)."""
        return local_date(self._now(), await self._profiles.timezone_for(user_id))

    async def save(self, user_id: uuid.UUID, day: date, data: CheckinIn) -> tuple[CheckinOut, bool]:
        """Create or replace the check-in of a day; True when it was created. What the athlete
        sends is saved as it is; the server only works out where a value comes from."""
        validate_day(day, await self.local_today(user_id))
        stored = await self._repo.get(user_id, day)
        values = with_sources(
            CheckinValues(**data.model_dump()),
            data.model_fields_set,
            _values(stored) if stored else None,
            await self._devices.device_day(user_id, day),
            await self._devices.sources(user_id) | await self._repo.sources(user_id),
        )
        checkin, created = await self._repo.upsert(user_id, day, asdict(values))
        out = await self._with_readiness(user_id, checkin)
        await self._session.commit()
        await self._events.publish(CheckinSaved(user_id=user_id, day=day))
        return out, created

    async def device_values(self, user_id: uuid.UUID, day: date | None) -> DeviceValuesOut:
        """What the athlete's devices say about a day a check-in can be entered for (default
        today). Read only: nothing is saved."""
        today = await self.local_today(user_id)
        day = day or today
        validate_day(day, today)
        found = await self._devices.device_day(user_id, day)

        def out(reading: Reading | None) -> DeviceReadingOut | None:
            return DeviceReadingOut.model_validate(reading) if reading else None

        return DeviceValuesOut(
            day=day,
            sleep_hours=out(found.sleep_hours),
            hrv_ms=out(found.hrv_ms),
            resting_hr=out(found.resting_hr),
        )

    async def get(self, user_id: uuid.UUID, day: date) -> CheckinOut:
        """The check-in of a day with its readiness."""
        checkin = await self._repo.get(user_id, day)
        if checkin is None:
            raise NotFoundError("No check-in for this day yet.")
        return await self._with_readiness(user_id, checkin)

    async def history(self, user_id: uuid.UUID, start: date, end: date) -> list[CheckinOut]:
        """Check-ins in a date range, newest first, each with its readiness."""
        validate_range(start, end)
        rows = await self._repo.between(user_id, start - timedelta(days=BASELINE_DAYS), end)
        return [self._out(row, rows) for row in rows if row.day >= start]

    async def resting_hr_baselines(
        self, user_id: uuid.UUID, days: Collection[date]
    ) -> dict[date, float]:
        """Resting HR baselines for the requested days, fetched in a single range query."""
        if not days:
            return {}
        rows = await self._repo.between(
            user_id, min(days) - timedelta(days=BASELINE_DAYS), max(days)
        )
        readings = [(row.day, row.resting_hr, row.resting_hr_source) for row in rows]
        result: dict[date, float] = {}
        for day in set(days):
            baseline = resting_hr_baseline_on(day, readings)
            if baseline is not None:
                result[day] = baseline
        return result

    async def export_stream(self, user_id: uuid.UUID) -> AsyncIterator[CheckinRecord]:
        """Every check-in of the user, for the data export."""
        async for row in self._repo.stream_of(user_id):
            yield CheckinRecord.model_validate(row)

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every check-in of the user. Joins the caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    async def _with_readiness(self, user_id: uuid.UUID, checkin: DailyCheckin) -> CheckinOut:
        previous = await self._repo.between(
            user_id, checkin.day - timedelta(days=BASELINE_DAYS), checkin.day - timedelta(days=1)
        )
        return self._out(checkin, previous)

    @staticmethod
    def _out(checkin: DailyCheckin, others: Sequence[DailyCheckin]) -> CheckinOut:
        """``others`` may hold any days; the domain picks the baseline window."""
        values = _values(checkin)
        previous = [(o.day, _values(o)) for o in others]
        result = readiness_for(checkin.day, values, previous)
        changed = new_baselines(checkin.day, values, previous)
        return CheckinOut(
            day=checkin.day,
            **asdict(values),
            new_baseline=bool(changed),
            new_baseline_values=changed,
            readiness=ReadinessOut(
                score=result.score,
                level=result.level,
                limiting_factors=list(result.limiting_factors),
            ),
        )
