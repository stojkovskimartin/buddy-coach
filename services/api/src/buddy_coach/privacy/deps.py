"""Dependencies for the privacy module. Every service shares the request's session."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.body.deps import get_body_service
from buddy_coach.body.service import BodyService
from buddy_coach.checkin.deps import get_checkin_service
from buddy_coach.checkin.service import CheckinService
from buddy_coach.coach.deps import get_conversation_service
from buddy_coach.coach.service import ConversationService
from buddy_coach.consent.deps import get_consent_service
from buddy_coach.consent.service import ConsentService
from buddy_coach.core.db import get_session
from buddy_coach.identity.deps import get_identity_service
from buddy_coach.identity.service import IdentityService
from buddy_coach.integrations.deps import get_integrations_service
from buddy_coach.integrations.service import IntegrationsService
from buddy_coach.meals.deps import get_meal_service
from buddy_coach.meals.service import MealService
from buddy_coach.media.deps import get_photo_service
from buddy_coach.media.service import PhotoService
from buddy_coach.privacy.gate import ExportGate
from buddy_coach.privacy.service import PrivacyService
from buddy_coach.profile.deps import get_profile_service
from buddy_coach.profile.service import ProfileService
from buddy_coach.recovery.deps import get_recovery_service
from buddy_coach.recovery.service import RecoveryService
from buddy_coach.workouts.deps import get_workout_service
from buddy_coach.workouts.service import WorkoutService


def get_privacy_service(  # one argument per module with user data
    session: Annotated[AsyncSession, Depends(get_session)],
    accounts: Annotated[IdentityService, Depends(get_identity_service)],
    profiles: Annotated[ProfileService, Depends(get_profile_service)],
    checkins: Annotated[CheckinService, Depends(get_checkin_service)],
    recovery: Annotated[RecoveryService, Depends(get_recovery_service)],
    workouts: Annotated[WorkoutService, Depends(get_workout_service)],
    weights: Annotated[BodyService, Depends(get_body_service)],
    meals: Annotated[MealService, Depends(get_meal_service)],
    coach: Annotated[ConversationService, Depends(get_conversation_service)],
    photos: Annotated[PhotoService, Depends(get_photo_service)],
    connections: Annotated[IntegrationsService, Depends(get_integrations_service)],
    consents: Annotated[ConsentService, Depends(get_consent_service)],
) -> PrivacyService:
    """Build the privacy service for one request."""
    return PrivacyService(
        session,
        accounts=accounts,
        profiles=profiles,
        checkins=checkins,
        recovery=recovery,
        workouts=workouts,
        weights=weights,
        meals=meals,
        coach=coach,
        photos=photos,
        connections=connections,
        consents=consents,
    )


PrivacyServiceDep = Annotated[PrivacyService, Depends(get_privacy_service)]


def get_export_gate(request: Request) -> ExportGate:
    """The app's one gate for ZIP exports."""
    gate: ExportGate = request.app.state.export_gate
    return gate


ExportGateDep = Annotated[ExportGate, Depends(get_export_gate)]


class ExportRun:
    """The export a request started, if any."""

    def __init__(self) -> None:
        self.user_id: uuid.UUID | None = None


async def get_export_run(gate: ExportGateDep) -> AsyncIterator[ExportRun]:
    """Frees the place of the request's export once its response has ended, also when the
    browser left or something failed before the first byte."""
    run = ExportRun()
    try:
        yield run
    finally:
        if run.user_id is not None:
            gate.finish(run.user_id)


ExportRunDep = Annotated[ExportRun, Depends(get_export_run)]
