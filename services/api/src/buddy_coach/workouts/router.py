"""HTTP endpoints for workouts and training load."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Annotated, Any

from anyio import CapacityLimiter, fail_after, to_thread
from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.db import get_session
from buddy_coach.core.uploads import read_capped
from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.workouts.deps import WorkoutServiceDep
from buddy_coach.workouts.fit import MAX_FIT_BYTES, workouts_from_file
from buddy_coach.workouts.schemas import (
    FeedbackIn,
    ImportIn,
    ImportResult,
    LoadOut,
    RejectedWorkout,
    WorkoutData,
    WorkoutEdit,
    WorkoutOut,
    WorkoutSourceOut,
)
from buddy_coach.workouts.uploads import UPLOAD_SECONDS, UploadTooSlowError, upload_place

router = APIRouter(tags=["workouts"])

FIT_DECODING = CapacityLimiter(1)
"""One file at a time: a large FIT file takes seconds of processor time (at most
``MAX_DECODE_SECONDS``). Measured with a recording of 2.3 days: other requests are answered in about
300 ms meanwhile, and the event loop stalls for up to about 32 ms."""

# FastAPI types `responses` as dict[int | str, dict[str, Any]]; the values are OpenAPI snippets.
_NOT_FOUND: dict[int | str, dict[str, Any]] = {
    status.HTTP_404_NOT_FOUND: {"description": "Not yours or gone"}
}


@router.post("/workouts/import", response_model=ImportResult)
async def import_workouts(
    body: ImportIn, current: CurrentUserDep, service: WorkoutServiceDep
) -> ImportResult:
    """Sync workouts from a device or app. Safe to repeat: known workouts are updated. Invalid
    individual workouts are skipped and listed in ``rejected``."""
    if not body.workouts:
        return ImportResult(created=0, updated=0, skipped=0, rejected=body.rejected)
    result = await service.import_workouts(current.id, body.workouts)
    if not body.rejected:
        return result
    return result.model_copy(update={"rejected": body.rejected})


@router.post(
    "/workouts/fit",
    response_model=ImportResult,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/octet-stream": {"schema": {"type": "string", "format": "binary"}}
            },
        }
    },
    responses={
        status.HTTP_413_CONTENT_TOO_LARGE: {
            "description": f"Larger than {MAX_FIT_BYTES // (1024 * 1024)} MB"
        },
        status.HTTP_408_REQUEST_TIMEOUT: {
            "description": "The file did not arrive in time (upload_too_slow)"
        },
        status.HTTP_429_TOO_MANY_REQUESTS: {
            "description": "Your previous file is still being read (upload_running, Retry-After)"
        },
        status.HTTP_503_SERVICE_UNAVAILABLE: {
            "description": "Other files take every place (uploads_busy, Retry-After)"
        },
    },
)
async def upload_fit(
    request: Request,
    current: CurrentUserDep,
    service: WorkoutServiceDep,
    session: Annotated[AsyncSession, Depends(get_session)],
) -> ImportResult:
    """Import a FIT, GPX or TCX activity file from a watch (max 10 MB). Uploading it again
    updates it; a workout deleted earlier is restored, because the athlete uploads the file on
    purpose. Times without a zone are read in the profile's time zone. Sessions without a start or
    of a few seconds are left out and listed in ``rejected``; an impossible heart rate counts as
    not measured. One upload at a time per account."""
    with upload_place(current.id):  # before the file is read into memory
        timezone = await service.timezone(current.id)
        await session.commit()  # no database connection waits while the file streams in
        try:
            with fail_after(UPLOAD_SECONDS):
                data = await read_capped(request, MAX_FIT_BYTES)
        except TimeoutError as exc:
            raise UploadTooSlowError from exc
        rejected: list[RejectedWorkout] = []
        workouts = await to_thread.run_sync(
            workouts_from_file, data, timezone, rejected, limiter=FIT_DECODING
        )
        result = await service.import_workouts(current.id, workouts, restore_deleted=True)
    return result.model_copy(update={"rejected": rejected})


@router.get("/workouts/sources", response_model=list[WorkoutSourceOut])
async def workout_sources(
    current: CurrentUserDep, service: WorkoutServiceDep
) -> list[WorkoutSourceOut]:
    """Where the workouts come from (phone health app, watch files, manual): count and latest."""
    return await service.sources(current.id)


@router.post("/workouts", response_model=WorkoutOut, status_code=status.HTTP_201_CREATED)
async def log_workout(
    body: WorkoutData, current: CurrentUserDep, service: WorkoutServiceDep
) -> WorkoutOut:
    """Log a session by hand."""
    return WorkoutOut.model_validate(await service.log_workout(current.id, body))


@router.get("/workouts", response_model=list[WorkoutOut])
async def list_workouts(
    current: CurrentUserDep,
    service: WorkoutServiceDep,
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
) -> list[WorkoutOut]:
    """Workouts in a date range (default: the last 28 days), newest first. Max 366 days."""
    end = end or await service.today(current.id)
    start = start or end - timedelta(days=27)
    return [WorkoutOut.model_validate(w) for w in await service.history(current.id, start, end)]


@router.patch(
    "/workouts/{workout_id}",
    response_model=WorkoutOut,
    responses={
        **_NOT_FOUND,
        status.HTTP_409_CONFLICT: {"description": "From a device or app (`workout_synced`)"},
    },
)
async def edit_workout(
    workout_id: uuid.UUID, body: WorkoutEdit, current: CurrentUserDep, service: WorkoutServiceDep
) -> WorkoutOut:
    """Correct a workout logged by hand (activity, start, minutes, distance, average heart
    rate); only the fields sent change. A synced workout keeps its device's values (409)."""
    return WorkoutOut.model_validate(await service.edit_workout(current.id, workout_id, body))


@router.patch("/workouts/{workout_id}/feedback", response_model=WorkoutOut, responses=_NOT_FOUND)
async def give_feedback(
    workout_id: uuid.UUID, body: FeedbackIn, current: CurrentUserDep, service: WorkoutServiceDep
) -> WorkoutOut:
    """How the session felt (effort, feeling, pain); updates its load."""
    return WorkoutOut.model_validate(await service.give_feedback(current.id, workout_id, body))


@router.delete(
    "/workouts/{workout_id}", status_code=status.HTTP_204_NO_CONTENT, responses=_NOT_FOUND
)
async def delete_workout(
    workout_id: uuid.UUID, current: CurrentUserDep, service: WorkoutServiceDep
) -> Response:
    """Delete a workout."""
    await service.delete(current.id, workout_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/training/load", response_model=LoadOut)
async def training_load(
    current: CurrentUserDep,
    service: WorkoutServiceDep,
    days: Annotated[int, Query(ge=7, le=366)] = 42,
) -> LoadOut:
    """Fitness, fatigue and form for the last ``days`` days, and this week's ramp check."""
    return await service.load(current.id, days)
