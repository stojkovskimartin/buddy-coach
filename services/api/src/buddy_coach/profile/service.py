"""Profile and goal use cases."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.clock import local_date, utcnow
from buddy_coach.core.errors import ConflictError, NotFoundError
from buddy_coach.core.events import EventBus
from buddy_coach.profile.domain import (
    AthleteSnapshot,
    GoalPriority,
    GoalSpec,
    GoalStatus,
    validate_adult,
    validate_date_change,
    validate_goal,
)
from buddy_coach.profile.events import GoalChanged, ProfileUpdated
from buddy_coach.profile.models import Goal, Profile
from buddy_coach.profile.repository import ProfileRepository
from buddy_coach.profile.schemas import (
    GoalIn,
    GoalOut,
    GoalUpdate,
    ProfileExport,
    ProfileIn,
    ProfileRecord,
    ProfileUpdate,
)

KEPT_WHEN_LEFT_OUT = ("daily_movement", "setup_open")
"""Profile fields an installed phone app does not send: saving there must not clear them."""


NO_PROFILE = "Profile not found. Complete onboarding first."


class GoalNotActiveError(ConflictError):
    """Only active goals are corrected; an achieved or abandoned goal is reactivated first."""

    code = "goal_not_active"
    title = "Goal is not active"


def _weight_source(stored: Profile | None, weight_kg: float) -> str | None:
    """The source of a weight saved in the profile: a weight that was not changed (a form may round
    it) keeps the source it was measured with; None is typed in."""
    unchanged = stored is not None and abs(stored.weight_kg - weight_kg) < 0.1
    return stored.weight_source if stored is not None and unchanged else None


def _utc_today() -> date:
    return datetime.now(UTC).date()


class ProfileService:
    """Profile and goal use cases. Commits its own transactions."""

    def __init__(
        self,
        session: AsyncSession,
        events: EventBus,
        today: Callable[[], date] = _utc_today,
    ) -> None:
        self._session = session
        self._repo = ProfileRepository(session)
        self._events = events
        self._today = today

    async def get_profile(self, user_id: uuid.UUID) -> Profile:
        """The user's profile, or NotFoundError if onboarding has not created it yet."""
        profile = await self._repo.get_profile(user_id)
        if profile is None:
            raise NotFoundError(NO_PROFILE)
        return profile

    async def timezone_for(self, user_id: uuid.UUID) -> str | None:
        """The user's IANA time zone, or None before onboarding. For other modules."""
        profile = await self._repo.get_profile(user_id)
        return profile.timezone if profile else None

    async def athlete_snapshot(self, user_id: uuid.UUID) -> AthleteSnapshot | None:
        """Body data, time zone and main goal for other modules; None before onboarding."""
        profile = await self._repo.get_profile(user_id)
        if profile is None:
            return None
        goals = await self._repo.list_goals(user_id, GoalStatus.ACTIVE)
        primary = next((g for g in goals if g.priority is GoalPriority.PRIMARY), None)
        return AthleteSnapshot(
            birth_year=profile.birth_year,
            sex=profile.sex,
            height_cm=profile.height_cm,
            weight_kg=profile.weight_kg,
            timezone=profile.timezone,
            experience=profile.experience,
            available_days_per_week=profile.available_days_per_week,
            minutes_per_session=profile.minutes_per_session,
            primary_goal=primary.goal_type if primary else None,
            daily_movement=profile.daily_movement,
        )

    async def find_profile(self, user_id: uuid.UUID) -> Profile | None:
        """The user's profile or None. Used by other modules that can work without it."""
        return await self._repo.get_profile(user_id)

    async def set_current_weight(self, user_id: uuid.UUID, weight_kg: float, source: str) -> None:
        """Set the weight and its source from the latest measurement (body module). Joins the
        caller's transaction and does not commit; does nothing before onboarding."""
        profile = await self._repo.lock_profile(user_id)
        if profile is not None:
            profile.weight_kg = weight_kg
            profile.weight_source = source

    async def upsert_profile(self, user_id: uuid.UUID, data: ProfileIn) -> Profile:
        """Create or replace the profile; the fields of ``KEPT_WHEN_LEFT_OUT`` only when sent.
        The apps create it with this; only older phone apps still replace it."""
        validate_adult(data.birth_year, self._today())
        stored = await self._repo.lock_profile(user_id)
        source = _weight_source(stored, data.weight_kg)
        left_out = set(KEPT_WHEN_LEFT_OUT) - data.model_fields_set
        values = {**data.model_dump(exclude=left_out), "weight_source": source}
        profile = await self._repo.upsert_profile(user_id, values)
        await self._session.commit()
        await self._events.publish(ProfileUpdated(user_id=user_id))
        return profile

    async def update_profile(self, user_id: uuid.UUID, update: ProfileUpdate) -> Profile:
        """Change only the fields sent, on the profile as it is stored now: changes of other
        fields made at the same time stay. NotFoundError before onboarding."""
        profile = await self._repo.lock_profile(user_id)
        if profile is None:
            raise NotFoundError(NO_PROFILE)
        changes = update.model_dump(exclude_unset=True)
        validate_adult(changes.get("birth_year", profile.birth_year), self._today())
        if "weight_kg" in changes:
            changes["weight_source"] = _weight_source(profile, changes["weight_kg"])
        for name, value in changes.items():
            setattr(profile, name, value)
        await self._session.commit()
        await self._session.refresh(profile)
        await self._events.publish(ProfileUpdated(user_id=user_id))
        return profile

    async def export_user(self, user_id: uuid.UUID) -> ProfileExport:
        """The user's profile and goals, for the data export."""
        profile = await self._repo.get_profile(user_id)
        goals = await self._repo.list_goals(user_id, None)
        return ProfileExport(
            profile=ProfileRecord.model_validate(profile) if profile else None,
            goals=[GoalOut.model_validate(g) for g in goals],
        )

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete the user's profile and goals. Joins the caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    async def list_goals(self, user_id: uuid.UUID, status: GoalStatus | None) -> Sequence[Goal]:
        """The user's goals."""
        return await self._repo.list_goals(user_id, status)

    async def create_goal(self, user_id: uuid.UUID, data: GoalIn) -> Goal:
        """Create a goal. A new primary goal demotes the previous primary to secondary."""
        profile = await self._repo.get_profile(user_id)
        spec = GoalSpec(
            goal_type=data.goal_type,
            sport=data.sport,
            target_weight_kg=data.target_weight_kg,
            target_date=data.target_date,
            event_distance_km=data.event_distance_km,
        )
        validate_goal(spec, self._today(), profile.weight_kg if profile else None)
        await self._repo.lock_goals(user_id)
        if data.priority is GoalPriority.PRIMARY:
            await self._repo.demote_active_primary(user_id)
        goal = await self._repo.add_goal(
            Goal(user_id=user_id, status=GoalStatus.ACTIVE, **data.model_dump())
        )
        await self._session.commit()
        await self._session.refresh(goal)
        await self._events.publish(GoalChanged(user_id=user_id, goal_id=goal.id))
        return goal

    async def update_goal(self, user_id: uuid.UUID, goal_id: uuid.UUID, update: GoalUpdate) -> Goal:
        """Correct an active goal's fields and/or change its status (achieved, abandoned or
        active again). The fields are checked like a new goal's, except that an unchanged target
        date or target weight is not checked against today or the current weight."""
        await self._repo.lock_goals(user_id)
        goal = await self._repo.get_goal(user_id, goal_id)
        if goal is None:
            raise NotFoundError("Goal not found.")
        edits = update.model_dump(exclude_unset=True, exclude={"status"})
        if edits:
            if goal.status is not GoalStatus.ACTIVE:
                raise GoalNotActiveError("Reactivate the goal before changing it.")
            current = {
                "sport": goal.sport,
                "target_weight_kg": goal.target_weight_kg,
                "target_date": goal.target_date,
                "event_distance_km": goal.event_distance_km,
            }
            spec = GoalSpec(
                goal_type=goal.goal_type,
                **(current | {k: v for k, v in edits.items() if k in current}),
            )
            profile = await self._repo.get_profile(user_id)
            if edits.get("target_date", goal.target_date) != goal.target_date:
                validate_date_change(
                    goal.goal_type,
                    goal.target_date,
                    local_date(utcnow(), profile.timezone if profile else None),
                )
            validate_goal(
                spec,
                self._today(),
                profile.weight_kg if profile else None,
                check_date="target_date" in edits,
                check_weight_direction="target_weight_kg" in edits,
            )
            for name, value in edits.items():
                setattr(goal, name, value)
        if update.status is not None:
            reactivated = (
                update.status is GoalStatus.ACTIVE and goal.status is not GoalStatus.ACTIVE
            )
            if reactivated and goal.priority is GoalPriority.PRIMARY:
                # The reactivated main goal becomes the only one; an active one stays as it is.
                await self._repo.demote_active_primary(user_id)
            goal.status = update.status
        await self._session.commit()
        await self._session.refresh(goal)
        await self._events.publish(GoalChanged(user_id=user_id, goal_id=goal.id))
        return goal
