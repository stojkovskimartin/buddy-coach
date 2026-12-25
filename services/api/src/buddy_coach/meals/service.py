"""Food-diary use cases."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Sequence
from datetime import date, datetime, time, timedelta
from typing import Any, Protocol
from zoneinfo import ZoneInfo

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.clock import local_date
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import NotFoundError, ValidationFailedError
from buddy_coach.meals.domain import (
    FoodSource,
    check_copy_target,
    check_day,
    check_plausible,
    scale,
    validate_range,
)
from buddy_coach.meals.models import MealEntry
from buddy_coach.meals.repository import MealRepository
from buddy_coach.meals.schemas import (
    DailyTotalsOut,
    MealCopyIn,
    MealDayOut,
    MealEntryEdit,
    MealEntryIn,
    MealEntryOut,
    NutrientTotals,
)

FUTURE_TOLERANCE = timedelta(hours=1)
"""Clocks drift a little; anything further ahead is a wrong date."""
NUTRIENTS = ("kcal", "protein_g", "carbs_g", "fat_g")
COPIED = ("name", "grams", *NUTRIENTS, "source", "barcode")
"""What a copied entry takes over from the stored one."""
RECENT_DAYS = 60
RECENT_ENTRIES = 200
"""How many entries are looked through for the recent foods."""
RECENT_FOODS = 8


class TimezoneLookup(Protocol):
    """What the meals module needs from the profile module."""

    async def timezone_for(self, user_id: uuid.UUID) -> str | None: ...


def _copied(entry: MealEntry) -> tuple[Any, ...]:  # the columns have different types
    return tuple(getattr(entry, name) for name in COPIED)


def _noon(day: date, timezone: str | None) -> datetime:
    """For an earlier day, whose time is not known: on that day in the profile's time zone."""
    return datetime.combine(day, time(12), tzinfo=ZoneInfo(timezone or "UTC"))


def _round(value: float) -> float:
    return round(value, 1)


class MealService:
    """Commits its own transactions."""

    def __init__(self, session: AsyncSession, profiles: TimezoneLookup, now: Clock) -> None:
        self._session = session
        self._repo = MealRepository(session)
        self._profiles = profiles
        self._now = now

    async def log(self, user_id: uuid.UUID, data: MealEntryIn) -> MealEntry:
        """Add a food to the diary (eaten now, unless a time or a day is given). The id
        of the entry comes from the client's, so the same request sent again finds it (ADR-0028)."""
        check_plausible(data.grams, data.kcal, data.protein_g, data.carbs_g, data.fat_g)
        await self._repo.lock_user(user_id)
        entry_id = uuid.uuid4()
        if data.id is not None:
            entry_id = uuid.uuid5(user_id, str(data.id))
            stored = await self._repo.get(user_id, entry_id)
            if stored is not None:
                return stored
        now = self._now()
        timezone = await self._profiles.timezone_for(user_id)
        today = local_date(now, timezone)
        eaten_at = data.eaten_at or now
        if eaten_at > now + FUTURE_TOLERANCE:
            raise ValidationFailedError(
                "A meal cannot be eaten in the future.", reason="food_in_future"
            )
        # A clock running ahead shortly before midnight still means today.
        day = data.day or min(local_date(eaten_at, timezone), today)
        check_day(day, today)
        if data.day is not None and day != today:
            eaten_at = _noon(day, timezone)
        entry = MealEntry(
            id=entry_id,
            user_id=user_id,
            day=day,
            **data.model_dump(exclude={"id", "eaten_at", "day"}),
            eaten_at=eaten_at,
        )
        self._repo.add(entry)
        await self._session.commit()
        return entry

    async def copy(self, user_id: uuid.UUID, data: MealCopyIn) -> Sequence[MealEntry]:
        """Add foods of one meal to the same meal of another day (ADR-0028): all or none, with the
        stored values, under the rules of adding."""
        await self._repo.lock_user(user_id)
        new_ids = {source: uuid.uuid5(user_id, f"{data.id}:{source}") for source in data.entries}
        stored = await self._repo.by_ids(user_id, list(new_ids.values()))
        if stored:
            return stored  # the same request again
        sources = await self._repo.by_ids(user_id, data.entries)
        if len(sources) != len(new_ids):
            raise NotFoundError("A food of this meal is not in the diary any more.")
        if len({(source.day, source.meal) for source in sources}) > 1:
            raise ValidationFailedError("Copy the foods of one meal of one day.")
        for source in sources:
            check_plausible(*(getattr(source, name) for name in ("grams", *NUTRIENTS)))
        now = self._now()
        timezone = await self._profiles.timezone_for(user_id)
        today = local_date(now, timezone)
        day = data.day or today
        check_day(day, today)
        meal = sources[0].meal
        check_copy_target(
            map(_copied, sources),
            [_copied(e) for e in await self._repo.of_day(user_id, day) if e.meal is meal],
            only_if_empty=data.only_if_empty,
        )
        eaten_at = now if day == today else _noon(day, timezone)
        copies = [
            MealEntry(
                id=new_ids[source.id],
                user_id=user_id,
                day=day,
                meal=meal,
                eaten_at=eaten_at + timedelta(microseconds=place),  # keeps their order
                **{name: getattr(source, name) for name in COPIED},
            )
            for place, source in enumerate(sources)
        ]
        for entry in copies:
            self._repo.add(entry)
        await self._session.commit()
        return copies

    async def delete_all(self, user_id: uuid.UUID, entry_ids: Sequence[uuid.UUID]) -> None:
        """Remove several entries together; those that are gone already count as removed."""
        await self._repo.remove_all(user_id, entry_ids)
        await self._session.commit()

    async def edit(self, user_id: uuid.UUID, entry_id: uuid.UUID, edit: MealEntryEdit) -> MealEntry:
        """Correct an entry of any day; the rules of adding apply to the result. The nutrients
        follow new grams; only a typed-in food's name and nutrients can be changed themselves."""
        entry = await self._get(user_id, entry_id)
        changes = edit.model_dump(exclude_unset=True)
        if entry.source is not FoodSource.MANUAL and changes.keys() - {"meal", "grams"}:
            raise ValidationFailedError(
                "Only the meal and the grams of a food from a database can be changed."
            )
        if edit.grams is not None:
            for name in NUTRIENTS:
                changes.setdefault(name, scale(getattr(entry, name), entry.grams, edit.grams))
        for name, value in changes.items():
            setattr(entry, name, value)
        check_plausible(entry.grams, entry.kcal, entry.protein_g, entry.carbs_g, entry.fat_g)
        await self._session.commit()
        return entry

    async def delete(self, user_id: uuid.UUID, entry_id: uuid.UUID) -> None:
        """Remove an entry."""
        await self._repo.remove(await self._get(user_id, entry_id))
        await self._session.commit()

    async def _get(self, user_id: uuid.UUID, entry_id: uuid.UUID) -> MealEntry:
        entry = await self._repo.get(user_id, entry_id)
        if entry is None:
            raise NotFoundError("Diary entry not found.")
        return entry

    async def recent(self, user_id: uuid.UUID) -> list[MealEntryOut]:
        """The last different foods, each as it was last added, newest first. One per name, also
        when it came from two sources: the apps show the name and the grams only."""
        since = await self.today(user_id) - timedelta(days=RECENT_DAYS)
        foods: dict[str, MealEntry] = {}
        for entry in await self._repo.latest(user_id, since, RECENT_ENTRIES):
            foods.setdefault(entry.name.casefold(), entry)
        return [MealEntryOut.model_validate(e) for e in list(foods.values())[:RECENT_FOODS]]

    async def day(self, user_id: uuid.UUID, day: date) -> MealDayOut:
        """One day of the diary with its totals."""
        entries = await self._repo.of_day(user_id, day)
        return MealDayOut(
            day=day,
            entries=[MealEntryOut.model_validate(e) for e in entries],
            totals=NutrientTotals(
                kcal=_round(sum(e.kcal for e in entries)),
                protein_g=_round(sum(e.protein_g for e in entries)),
                carbs_g=_round(sum(e.carbs_g for e in entries)),
                fat_g=_round(sum(e.fat_g for e in entries)),
            ),
        )

    async def daily_totals(
        self, user_id: uuid.UUID, start: date, end: date
    ) -> list[DailyTotalsOut]:
        """Totals of each day with entries, oldest first."""
        validate_range(start, end)
        return [
            DailyTotalsOut(
                day=d, kcal=_round(k), protein_g=_round(p), carbs_g=_round(c), fat_g=_round(f)
            )
            for d, k, p, c, f in await self._repo.daily_totals(user_id, start, end)
        ]

    async def today(self, user_id: uuid.UUID) -> date:
        """Today in the athlete's time zone."""
        return local_date(self._now(), await self._profiles.timezone_for(user_id))

    async def export_stream(self, user_id: uuid.UUID) -> AsyncIterator[MealEntryOut]:
        """Every diary entry of the user, for the data export."""
        async for row in self._repo.stream_of(user_id):
            yield MealEntryOut.model_validate(row)

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every diary entry of the user. Joins the caller's transaction (no commit).
        Food being added right now is stored first, and deleted with the rest."""
        await self._repo.lock_user(user_id)
        await self._repo.erase(user_id)
