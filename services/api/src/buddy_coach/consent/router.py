"""HTTP endpoints for consents, and sign-up (which records the health-data consent)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, status

from buddy_coach.consent.deps import ConsentServiceDep
from buddy_coach.consent.domain import ConsentPurpose, ai_recipient
from buddy_coach.consent.schemas import ConsentIn, ConsentOut, ConsentsOut
from buddy_coach.consent.service import check_text_version
from buddy_coach.core.config import Settings
from buddy_coach.core.deps import get_app_settings
from buddy_coach.core.mail import mail_locale
from buddy_coach.identity.deps import (
    AttemptLimiterDep,
    ClientIpDep,
    CurrentUserDep,
    get_identity_service,
)
from buddy_coach.identity.domain import AttemptAction, normalise_email
from buddy_coach.identity.schemas import CheckEmailOut, RegisterRequest
from buddy_coach.identity.service import IdentityService

router = APIRouter()

_TEXT_OUTDATED = {
    "description": "The client showed another version of the consent text (consent_text_outdated)"
}


@router.post(
    "/auth/register",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=CheckEmailOut,
    tags=["auth"],
    responses={
        status.HTTP_403_FORBIDDEN: {
            "description": "This server takes no new accounts (registration_closed)"
        },
        status.HTTP_409_CONFLICT: _TEXT_OUTDATED,
        status.HTTP_422_UNPROCESSABLE_CONTENT: {
            "description": "Invalid input, or health_data_consent missing or false"
        },
        status.HTTP_429_TOO_MANY_REQUESTS: {"description": "too_many_attempts (Retry-After)"},
    },
)
async def register(
    body: RegisterRequest,
    accounts: Annotated[IdentityService, Depends(get_identity_service)],
    consents: ConsentServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: Annotated[str | None, Header()] = None,
) -> CheckEmailOut:
    """Start a sign-up: the same 202 whether or not the address has an account. A new account
    gets a 6-digit code by e-mail (``POST /auth/verify``); an existing one a mail saying so.
    Needs explicit consent to processing health data, which is stored with a new account in
    one transaction, with the version of the text that was shown."""
    check_text_version(ConsentPurpose.HEALTH_DATA, body.health_data_consent_version)
    await limiter.check(AttemptAction.REGISTER, ip, normalise_email(body.email))

    async def record_consent(user_id: uuid.UUID) -> None:
        await consents.record(user_id, ConsentPurpose.HEALTH_DATA, granted=True)

    await accounts.register(
        body.email,
        body.password,
        before_commit=record_consent,
        locale=mail_locale(body.locale, accept_language),
    )
    return CheckEmailOut()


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
    responses={status.HTTP_409_CONFLICT: _TEXT_OUTDATED},
)
async def set_consent(
    purpose: ConsentPurpose, body: ConsentIn, current: CurrentUserDep, service: ConsentServiceDep
) -> ConsentOut:
    """Give or withdraw consent for one purpose (for its current version). Without the
    health-data consent every endpoint that processes health data answers 403
    ``consent_required``; stored data stays until the account is deleted."""
    return await service.set(current.id, purpose, body.granted, body.version)
