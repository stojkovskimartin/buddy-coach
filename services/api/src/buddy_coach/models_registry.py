"""Imports every module's ORM models so ``Base.metadata`` is complete (used by Alembic)."""

from buddy_coach.body import models as body_models
from buddy_coach.checkin import models as checkin_models
from buddy_coach.coach import models as coach_models
from buddy_coach.consent import models as consent_models
from buddy_coach.core import jobs as core_jobs
from buddy_coach.core.db import Base
from buddy_coach.identity import models as identity_models
from buddy_coach.integrations import models as integrations_models
from buddy_coach.meals import models as meals_models
from buddy_coach.media import models as media_models
from buddy_coach.profile import models as profile_models
from buddy_coach.recovery import models as recovery_models
from buddy_coach.workouts import models as workouts_models

__all__ = [
    "Base",
    "body_models",
    "checkin_models",
    "coach_models",
    "consent_models",
    "core_jobs",
    "identity_models",
    "integrations_models",
    "meals_models",
    "media_models",
    "profile_models",
    "recovery_models",
    "workouts_models",
]
