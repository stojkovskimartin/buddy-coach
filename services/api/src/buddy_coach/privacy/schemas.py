"""Public response models of the privacy module."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel

from buddy_coach.body.schemas import WeightOut
from buddy_coach.checkin.schemas import CheckinRecord
from buddy_coach.coach.schemas import CoachTurnOut
from buddy_coach.consent.schemas import ConsentRecordOut
from buddy_coach.identity.schemas import AccountRecord
from buddy_coach.integrations.schemas import ConnectionRecord
from buddy_coach.meals.schemas import MealEntryOut
from buddy_coach.media.schemas import PhotoRecord
from buddy_coach.profile.schemas import GoalRecord, ProfileRecord
from buddy_coach.recovery.schemas import RecoveryDayOut
from buddy_coach.workouts.schemas import WorkoutRecord


class DataExport(BaseModel):
    """Everything stored about the user, as one JSON document. Photos are metadata only;
    no password hash, tokens or sync cursors."""

    exported_at: datetime
    account: AccountRecord
    profile: ProfileRecord | None
    goals: list[GoalRecord]
    checkins: list[CheckinRecord]
    recovery: list[RecoveryDayOut]
    workouts: list[WorkoutRecord]
    weights: list[WeightOut]
    meals: list[MealEntryOut]
    coach: list[CoachTurnOut]
    photos: list[PhotoRecord]
    connections: list[ConnectionRecord]
    consents: list[ConsentRecordOut]


class ExportError(BaseModel):
    """A photo whose image could not be put in the ZIP export (its file is missing or does not
    decrypt). Its id only."""

    photo_id: uuid.UUID


class ArchiveData(DataExport):
    """``data.json`` in the ZIP export: the JSON export and the photos left out of the ZIP."""

    export_errors: list[ExportError]
