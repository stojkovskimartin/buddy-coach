"""HTTP endpoints for photos. Uploads are the raw image bytes, read with a hard size cap."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.db import get_session
from buddy_coach.core.uploads import read_capped
from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.media.deps import PhotoServiceDep
from buddy_coach.media.domain import MAX_UPLOAD_BYTES, PhotoKind
from buddy_coach.media.schemas import PhotoOut
from buddy_coach.media.storage import Size

router = APIRouter(prefix="/photos", tags=["photos"])

_NOT_FOUND: dict[int | str, dict[str, Any]] = {
    status.HTTP_404_NOT_FOUND: {"description": "Not yours or gone"}
}
_BINARY = {"schema": {"type": "string", "format": "binary"}}
_UPLOAD_BODY: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {"image/jpeg": _BINARY, "image/png": _BINARY, "image/webp": _BINARY},
    }
}
_TOO_LARGE = f"The file can be at most {MAX_UPLOAD_BYTES // (1024 * 1024)} MB."


@router.post(
    "",
    response_model=PhotoOut,
    status_code=status.HTTP_201_CREATED,
    openapi_extra=_UPLOAD_BODY,
    responses={
        status.HTTP_409_CONFLICT: {
            "description": "This upload id was already used for another kind of photo"
        },
        status.HTTP_413_CONTENT_TOO_LARGE: {"description": _TOO_LARGE},
        status.HTTP_429_TOO_MANY_REQUESTS: {
            "description": "A daily limit of this kind or the account's total was reached "
            "(photo_quota_exceeded, with `limit`)"
        },
    },
)
async def upload_photo(
    request: Request,
    current: CurrentUserDep,
    service: PhotoServiceDep,
    session: Annotated[AsyncSession, Depends(get_session)],
    kind: Annotated[PhotoKind, Query()],
    client_id: Annotated[uuid.UUID | None, Query(alias="id")] = None,
) -> PhotoOut:
    """Upload a JPEG, PNG or WebP photo (max 10 MB). It is shrunk to 1280 px, stored without
    EXIF/GPS data and encrypted, and a new avatar replaces the old one. Per day (the user's
    local day) at most 20 meal, 5 progress and 10 profile photos, and 2000 photos in all.
    An optional ``id`` (UUID) makes retrying the same upload safe (ADR-0028)."""
    if client_id is not None:
        existing = await service.find(current.id, client_id, kind)
        if existing is not None:
            return PhotoOut.model_validate(existing)
    await service.check_quota(current.id, kind)  # before the upload is read or processed
    # The login and quota checks opened a transaction; end it so no database connection waits
    # idle while a slow upload streams in and the photo is processed.
    await session.commit()
    data = await read_capped(request, MAX_UPLOAD_BYTES)
    return PhotoOut.model_validate(
        await service.upload(current.id, kind, data, client_id=client_id)
    )


@router.get("", response_model=list[PhotoOut])
async def list_photos(
    current: CurrentUserDep,
    service: PhotoServiceDep,
    kind: Annotated[PhotoKind | None, Query()] = None,
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
) -> list[PhotoOut]:
    """Photos in a date range (default: the last 90 days), newest first. Max 366 days.
    ``kind=avatar`` without dates returns the current profile picture, however old."""
    if kind is PhotoKind.AVATAR and start is None and end is None:
        return [PhotoOut.model_validate(p) for p in await service.avatar(current.id)]
    end = end or await service.today(current.id)
    start = start or end - timedelta(days=89)
    return [PhotoOut.model_validate(p) for p in await service.history(current.id, kind, start, end)]


@router.get(
    "/{photo_id}/image",
    responses={**_NOT_FOUND, status.HTTP_200_OK: {"content": {"image/jpeg": _BINARY}}},
    response_class=Response,
)
async def photo_image(
    photo_id: uuid.UUID,
    current: CurrentUserDep,
    service: PhotoServiceDep,
    size: Annotated[Size, Query()] = "full",
) -> Response:
    """The JPEG of a photo (1280 px, or a 320 px thumbnail). Never cached: photos are private."""
    content = await service.image(current.id, photo_id, size)
    return Response(
        content, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"}
    )


@router.delete("/{photo_id}", status_code=status.HTTP_204_NO_CONTENT, responses=_NOT_FOUND)
async def delete_photo(
    photo_id: uuid.UUID, current: CurrentUserDep, service: PhotoServiceDep
) -> Response:
    """Delete a photo and its files."""
    await service.delete(current.id, photo_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
