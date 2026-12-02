"""HTTP endpoints for consents, and sign-up (which records the health-data consent)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status

from buddy_coach.consent.deps import ConsentServiceDep
from buddy_coach.consent.domain import ConsentPurpose, ai_recipient
from buddy_coach.consent.schemas import ConsentIn, ConsentOut, ConsentsOut
from buddy_coach.core.config import Settings
from buddy_coach.core.deps import get_app_settings
from buddy_coach.identity.deps import CurrentUserDep, get_identity_service
from buddy_coach.identity.schemas import RegisterRequest, UserOut
from buddy_coach.identity.service import IdentityService

router = APIRouter()


@router.post(
    "/auth/register",
    status_code=status.HTTP_201_CREATED,
    response_model=UserOut,
    tags=["auth"],
    responses={
        status.HTTP_403_FORBIDDEN: {
            "description": "This server takes no new accounts (registration_closed)"
        },
        status.HTTP_422_UNPROCESSABLE_CONTENT: {
            "description": "Invalid input, or health_data_consent missing or false"
        },
    },
)
async def register(
    body: RegisterRequest,
    accounts: Annotated[IdentityService, Depends(get_identity_service)],
    consents: ConsentServiceDep,
) -> UserOut:
    """Create an account. Needs explicit consent to processing health data, which is stored
    with the account in one transaction."""

    async def record_consent(user_id: uuid.UUID) -> None:
        await consents.record(user_id, ConsentPurpose.HEALTH_DATA, granted=True)

    user = await accounts.register(body.email, body.password, before_commit=record_consent)
    return UserOut.model_validate(user)


@router.get("/privacy/consents", response_model=ConsentsOut, tags=["privacy"])
async def list_consents(
    current: CurrentUserDep,
    service: ConsentServiceDep,
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> ConsentsOut:
    """The state of every consent, and who receives the AI coach's task context."""
    return ConsentsOut(
        consents=await service.states(current.id),
        ai_recipient=ai_recipient(settings.llm_provider.value, settings.llm_base_url),
    )


@router.put(
    "/privacy/consents/{purpose}",
    response_model=ConsentOut,
    tags=["privacy"],
    responses={
        status.HTTP_422_UNPROCESSABLE_CONTENT: {
            "description": "Health-data consent is withdrawn only by deleting the account"
        }
    },
)
async def set_consent(
    purpose: ConsentPurpose, body: ConsentIn, current: CurrentUserDep, service: ConsentServiceDep
) -> ConsentOut:
    """Give or withdraw consent for one purpose (for its current version)."""
    return await service.set(current.id, purpose, body.granted)
