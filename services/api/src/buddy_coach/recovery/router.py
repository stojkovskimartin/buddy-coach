"""HTTP endpoints for sleep and recovery values from the phone's health store."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, status

from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.recovery.deps import RecoveryServiceDep
from buddy_coach.recovery.domain import RecoverySource
from buddy_coach.recovery.schemas import RecoveryImportIn, RecoveryImportResult

router = APIRouter(prefix="/recovery", tags=["recovery"])


@router.post("/import", response_model=RecoveryImportResult)
async def import_nights(
    body: RecoveryImportIn, current: CurrentUserDep, service: RecoveryServiceDep
) -> RecoveryImportResult:
    """Sync nights from Apple Health or Health Connect. Safe to repeat. Stored as one set of day
    values per source (the day of waking in the athlete's time zone) for 30 days; they prefill
    the check-in and change no saved one."""
    return await service.import_nights(current.id, body.source, [n.to_night() for n in body.nights])


@router.delete("/{source}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_nights(
    source: Literal["apple_health", "health_connect"],
    current: CurrentUserDep,
    service: RecoveryServiceDep,
) -> None:
    """Delete what one phone health store brought ("Sleep and recovery" switched off on the
    phone). Safe to repeat; saved check-ins stay. Connected accounts are switched off under
    ``/integrations``."""
    await service.delete_nights(current.id, RecoverySource(source))
