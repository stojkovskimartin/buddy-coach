"""Workout use cases: import from any source, feedback, and training load."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Collection, Sequence
from datetime import date, datetime, timedelta
from typing import Protocol

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.clock import local_date
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import ConflictError, NotFoundError, ValidationFailedError
from buddy_coach.core.events import EventBus
from buddy_coach.profile.domain import AthleteSnapshot, ExperienceLevel, age_on
from buddy_coach.workouts.domain import (
    HEART_RATE_ACTIVITIES,
    HISTORY_DAYS_FOR_FITNESS,
    LOW_INTENSITY_ACTIVITIES,
    ActivityType,
    RpeSource,
    TrainingSession,
    WorkoutSource,
    count_once,
    load_summary,
    session_load,
    validate_range,
)
from buddy_coach.workouts.events import WorkoutsChanged
from buddy_coach.workouts.models import Workout
from buddy_coach.workouts.repository import WorkoutRepository
from buddy_coach.workouts.schemas import (
    ActivityFileWorkout,
    DayLoadOut,
    FeedbackIn,
    ImportedWorkout,
    ImportResult,
    LoadOut,
    RampOut,
    WorkoutData,
    WorkoutEdit,
    WorkoutRecord,
    WorkoutSourceOut,
)

FUTURE_TOLERANCE = timedelta(hours=1)
"""Clocks drift a little; anything further ahead is a wrong date."""

_DEVICE_FIELDS = (
    "activity",
    "started_at",
    "duration_min",
    "distance_km",
    "elevation_gain_m",
    "avg_hr",
    "max_hr",
    "kcal",
)


class SyncedWorkoutError(ConflictError):
    """A workout from a device or app keeps that source's values: its next sync would overwrite
    any correction. Feedback and deleting still work."""

    code = "workout_synced"
    title = "Synced workouts cannot be edited"


class AthleteLookup(Protocol):
    """What the workouts module needs from the profile module."""

    async def athlete_snapshot(self, user_id: uuid.UUID) -> AthleteSnapshot | None: ...


class RestingHrLookup(Protocol):
    """What the workouts module needs from the check-in module for HR-based load."""

    async def resting_hr_baselines(
        self, user_id: uuid.UUID, days: Collection[date]
    ) -> dict[date, float]: ...


class WorkoutService:
    """Commits its own transactions; publishes WorkoutsChanged after each change."""

    def __init__(
        self,
        session: AsyncSession,
        events: EventBus,
        athletes: AthleteLookup,
        now: Clock,
        resting_hr: RestingHrLookup | None = None,
    ) -> None:
        self._session = session
        self._repo = WorkoutRepository(session)
        self._events = events
        self._athletes = athletes
        self._now = now
        self._resting_hr = resting_hr

    async def import_workouts(
        self,
        user_id: uuid.UUID,
        workouts: Sequence[ImportedWorkout],
        *,
        restore_deleted: bool = False,
    ) -> ImportResult:
        """Create or update workouts by (source, external_id); feedback the athlete gave stays.

        A workout the athlete deleted is skipped, so a background sync never brings it back. With
        ``restore_deleted`` (a file the athlete uploads on purpose) it is restored and counted as
        created."""
        athlete = await self._athletes.athlete_snapshot(user_id)
        latest = {(w.source, w.external_id): w for w in workouts}  # last one wins in a batch
        for data in latest.values():
            self._refuse_future(data)
        await self._repo.lock_user(user_id)
        existing = await self._repo.by_source_ids(user_id, list(latest))
        for key, data in latest.items():
            if key not in existing and isinstance(data, ActivityFileWorkout):
                former = await self._repo.by_former_id(user_id, data)
                if former is not None:
                    former.external_id = data.external_id
                    existing[key] = former
        hr_days = (
            {
                local_date(data.started_at, athlete.timezone)
                for data in latest.values()
                if self._needs_rest_hr(
                    data.activity, rpe=data.rpe, avg_hr=data.avg_hr, athlete=athlete
                )
            }
            if athlete is not None
            else set()
        )
        rest_hrs = await self._rest_hrs_for(user_id, hr_days)
        created = 0
        skipped = 0
        first_day: date | None = None
        for key, data in latest.items():
            workout = existing.get(key)
            if workout is not None and workout.deleted_at is not None:
                if not restore_deleted:
                    skipped += 1
                    continue
                workout.deleted_at = None
                created += 1
                self._apply(
                    workout,
                    data,
                    athlete,
                    rpe_source=RpeSource.DEVICE,
                    keep_feedback=True,
                    rest_hrs=rest_hrs,
                )
            elif workout is None:
                workout = Workout(
                    user_id=user_id, source=data.source, external_id=data.external_id, pain=False
                )
                self._repo.add(workout)
                created += 1
                self._apply(
                    workout,
                    data,
                    athlete,
                    rpe_source=RpeSource.DEVICE,
                    keep_feedback=False,
                    rest_hrs=rest_hrs,
                )
            else:
                first_day = min(first_day or workout.day, workout.day)
                self._apply(
                    workout,
                    data,
                    athlete,
                    rpe_source=RpeSource.DEVICE,
                    keep_feedback=True,
                    rest_hrs=rest_hrs,
                )
            first_day = min(first_day or workout.day, workout.day)
        await self._session.commit()
        if first_day is not None:
            await self._events.publish(WorkoutsChanged(user_id=user_id, first_day=first_day))
        return ImportResult(
            created=created, updated=len(latest) - created - skipped, skipped=skipped
        )

    async def log_workout(self, user_id: uuid.UUID, data: WorkoutData) -> Workout:
        """A session typed in by the athlete."""
        self._refuse_future(data)
        workout = Workout(
            user_id=user_id,
            source=WorkoutSource.MANUAL,
            external_id=str(uuid.uuid4()),
            pain=False,
        )
        athlete = await self._athletes.athlete_snapshot(user_id)
        day = local_date(data.started_at, athlete.timezone if athlete else None)
        rest_hrs = await self._rest_hrs_for(
            user_id,
            {day}
            if self._needs_rest_hr(data.activity, rpe=data.rpe, avg_hr=data.avg_hr, athlete=athlete)
            else set(),
        )
        self._apply(
            workout,
            data,
            athlete,
            rpe_source=RpeSource.ATHLETE,
            keep_feedback=False,
            rest_hrs=rest_hrs,
        )
        self._repo.add(workout)
        await self._session.commit()
        await self._events.publish(WorkoutsChanged(user_id=user_id, first_day=workout.day))
        return workout

    async def edit_workout(
        self, user_id: uuid.UUID, workout_id: uuid.UUID, edit: WorkoutEdit
    ) -> Workout:
        """Correct a workout logged by hand. The rules of logging apply to the result; a new start
        sets its day again in the profile's time zone, and its load is recomputed."""
        workout = await self._get(user_id, workout_id)
        if workout.source is not WorkoutSource.MANUAL:
            raise SyncedWorkoutError("Only workouts logged by hand can be edited.")
        changes = edit.model_dump(exclude_unset=True)
        if edit.started_at is not None:
            self._refuse_future_start(edit.started_at)
        avg_hr = changes.get("avg_hr", workout.avg_hr)
        if avg_hr is not None and workout.max_hr is not None and workout.max_hr < avg_hr:
            raise ValidationFailedError("The average heart rate cannot be above the maximum.")
        old_day = workout.day
        for name, value in changes.items():
            setattr(workout, name, value)
        athlete = await self._athletes.athlete_snapshot(user_id)
        if "started_at" in changes:  # otherwise the day it was stored on stays (see Workout)
            workout.day = local_date(workout.started_at, athlete.timezone if athlete else None)
        rest_hrs = await self._rest_hrs_for(
            user_id,
            {workout.day}
            if self._needs_rest_hr(
                workout.activity, rpe=workout.rpe, avg_hr=workout.avg_hr, athlete=athlete
            )
            else set(),
        )
        self._compute_load(workout, athlete, rest_hr=rest_hrs.get(workout.day))
        await self._session.commit()
        await self._events.publish(
            WorkoutsChanged(user_id=user_id, first_day=min(old_day, workout.day))
        )
        return workout

    async def give_feedback(
        self, user_id: uuid.UUID, workout_id: uuid.UUID, feedback: FeedbackIn
    ) -> Workout:
        """Effort, feeling and pain after a session; the load is recomputed from the new RPE."""
        workout = await self._get(user_id, workout_id)
        changes = feedback.model_dump(exclude_unset=True)
        for name, value in changes.items():
            if name == "pain":
                workout.pain = bool(value)
            elif name == "rpe":
                workout.rpe = value
                workout.rpe_source = RpeSource.ATHLETE if value is not None else None
            else:
                setattr(workout, name, value)
        athlete = await self._athletes.athlete_snapshot(user_id)
        rest_hrs = await self._rest_hrs_for(
            user_id,
            {workout.day}
            if self._needs_rest_hr(
                workout.activity, rpe=workout.rpe, avg_hr=workout.avg_hr, athlete=athlete
            )
            else set(),
        )
        self._compute_load(workout, athlete, rest_hr=rest_hrs.get(workout.day))
        await self._session.commit()
        await self._events.publish(WorkoutsChanged(user_id=user_id, first_day=workout.day))
        return workout

    async def delete(self, user_id: uuid.UUID, workout_id: uuid.UUID) -> None:
        """Remove a workout (e.g. a duplicate recorded by two devices). The row is kept with
        ``deleted_at`` so the next sync of the same device record does not bring it back."""
        workout = await self._get(user_id, workout_id)
        day = workout.day
        await self._repo.mark_deleted(workout, self._now())
        await self._session.commit()
        await self._events.publish(WorkoutsChanged(user_id=user_id, first_day=day))

    async def history(self, user_id: uuid.UUID, start: date, end: date) -> Sequence[Workout]:
        """Workouts in a date range, newest first."""
        validate_range(start, end)
        return await self._repo.between(user_id, start, end)

    async def sessions(self, user_id: uuid.UUID, start: date, end: date) -> list[TrainingSession]:
        """The workouts of a date range as plain values, for other modules (nutrition targets)."""
        return [
            TrainingSession(
                source=w.source,
                activity=w.activity,
                day=w.day,
                started_at=w.started_at,
                duration_min=w.duration_min,
                kcal=w.kcal,
            )
            for w in await self.history(user_id, start, end)
        ]

    async def sources(self, user_id: uuid.UUID) -> list[WorkoutSourceOut]:
        """Where the athlete's workouts come from, latest first (the connections overview)."""
        return [
            WorkoutSourceOut(source=s, workouts=n, last_at=last)
            for s, n, last in await self._repo.sources(user_id)
        ]

    async def timezone(self, user_id: uuid.UUID) -> str:
        """The athlete's time zone (UTC before onboarding)."""
        athlete = await self._athletes.athlete_snapshot(user_id)
        return athlete.timezone if athlete else "UTC"

    async def today(self, user_id: uuid.UUID) -> date:
        """Today in the athlete's time zone."""
        athlete = await self._athletes.athlete_snapshot(user_id)
        return local_date(self._now(), athlete.timezone if athlete else None)

    async def load(self, user_id: uuid.UUID, days: int) -> LoadOut:
        """Fitness, fatigue, form and the weekly ramp, computed from all stored workouts."""
        athlete = await self._athletes.athlete_snapshot(user_id)
        today = local_date(self._now(), athlete.timezone if athlete else None)
        stored = await self._repo.between(
            user_id,
            today - timedelta(days=days + HISTORY_DAYS_FOR_FITNESS),
            today,
        )
        eligible = [w for w in stored if w.activity not in LOW_INTENSITY_ACTIVITIES]
        loads: dict[date, float] = {}
        for workout in count_once(eligible, prefer_load=True):
            loads[workout.day] = loads.get(workout.day, 0.0) + workout.load
        experience = athlete.experience if athlete else ExperienceLevel.BEGINNER
        summary = load_summary(
            loads,
            today,
            days,
            experience.value,
            safe_start=athlete is not None and athlete.safe_start,
        )
        series = [
            DayLoadOut(
                day=s.day,
                load=round(s.load, 1),
                fitness=round(s.fitness, 1),
                fatigue=round(s.fatigue, 1),
                form=round(s.form, 1),
            )
            for s in summary.days
        ]
        ratio = summary.acute_chronic_ratio
        return LoadOut(
            today=series[-1],
            acute_chronic_ratio=round(ratio, 2) if ratio is not None else None,
            ramp=RampOut(
                last_week_load=summary.last_week_load,
                this_week_load=summary.this_week_load,
                max_allowed_load=summary.ramp.max_allowed_load,
                verdict=summary.ramp.verdict,
            ),
            days=series,
            excluded_activities=sorted(a.value for a in LOW_INTENSITY_ACTIVITIES),
        )

    async def export_stream(self, user_id: uuid.UUID) -> AsyncIterator[WorkoutRecord]:
        """Every workout of the user, deleted ones included (still stored until the account is
        erased), for the data export."""
        async for row in self._repo.stream_of(user_id):
            yield WorkoutRecord.model_validate(row)

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every workout of the user. Joins the caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    async def _get(self, user_id: uuid.UUID, workout_id: uuid.UUID) -> Workout:
        workout = await self._repo.get(user_id, workout_id)
        if workout is None:
            raise NotFoundError("Workout not found.")
        return workout

    def _refuse_future(self, data: WorkoutData) -> None:
        """A wrong device clock must not put load into days that have not happened."""
        self._refuse_future_start(data.started_at)

    def _refuse_future_start(self, started_at: datetime) -> None:
        if started_at > self._now() + FUTURE_TOLERANCE:
            raise ValidationFailedError(
                "A workout cannot start in the future.", reason="workout_in_future"
            )

    @staticmethod
    def _needs_rest_hr(
        activity: ActivityType,
        *,
        rpe: float | None,
        avg_hr: float | None,
        athlete: AthleteSnapshot | None,
    ) -> bool:
        return (
            rpe is None
            and avg_hr is not None
            and athlete is not None
            and activity in HEART_RATE_ACTIVITIES
        )

    async def _rest_hrs_for(self, user_id: uuid.UUID, days: set[date]) -> dict[date, float]:
        if not days or self._resting_hr is None:
            return {}
        return await self._resting_hr.resting_hr_baselines(user_id, days)

    def _apply(
        self,
        workout: Workout,
        data: WorkoutData,
        athlete: AthleteSnapshot | None,
        *,
        rpe_source: RpeSource,
        keep_feedback: bool,
        rest_hrs: dict[date, float] | None = None,
    ) -> None:
        """Device fields are replaced. On a re-sync the athlete's own rating stays: a device's RPE
        replaces an earlier device rating or fills an empty one (never wipes an existing rating when
        omitted), and reported pain is never cleared by a device."""
        for name in _DEVICE_FIELDS:
            setattr(workout, name, getattr(data, name))
        if data.rpe is not None and not (keep_feedback and workout.rpe_source is RpeSource.ATHLETE):
            workout.rpe = data.rpe
            workout.rpe_source = rpe_source
        if data.feeling is not None and not (keep_feedback and workout.feeling is not None):
            workout.feeling = data.feeling
        if data.pain is not None and not (keep_feedback and workout.pain):
            workout.pain = data.pain
        workout.day = local_date(data.started_at, athlete.timezone if athlete else None)
        self._compute_load(
            workout, athlete, rest_hr=rest_hrs.get(workout.day) if rest_hrs else None
        )

    def _compute_load(
        self,
        workout: Workout,
        athlete: AthleteSnapshot | None,
        *,
        rest_hr: float | None = None,
    ) -> None:
        age = age_on(athlete.birth_year, workout.day) if athlete else None
        result = session_load(
            workout.activity,
            workout.duration_min,
            rpe=workout.rpe,
            avg_hr=workout.avg_hr,
            age_years=age,
            rest_hr=rest_hr,
            max_hr=workout.max_hr,
        )
        workout.load = result.load
        workout.load_source = result.source
