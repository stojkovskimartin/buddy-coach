"""HTTP endpoints for the data export and account deletion."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Response, status
from fastapi.responses import StreamingResponse

from buddy_coach.core.deps import Clock, get_clock
from buddy_coach.identity.deps import (
    AttemptLimiterDep,
    ClientIpDep,
    CurrentUserDep,
    SettingsDep,
    clear_session_cookie,
)
from buddy_coach.identity.domain import AttemptAction
from buddy_coach.identity.schemas import DeleteAccountIn
from buddy_coach.privacy.deps import PrivacyServiceDep
from buddy_coach.privacy.schemas import DataExport

router = APIRouter(tags=["privacy"])

_ZIP: dict[str, Any] = {"application/zip": {"schema": {"type": "string", "format": "binary"}}}


@router.get(
    "/privacy/export",
    response_model=DataExport,
    responses={status.HTTP_200_OK: {"description": "Downloaded as a JSON file"}},
)
async def export_data(
    current: CurrentUserDep,
    service: PrivacyServiceDep,
    clock: Annotated[Clock, Depends(get_clock)],
) -> Response:
    """Everything stored about the account as one JSON file (photos as metadata only)."""
    now = clock()
    data = await service.export(current.id, now)
    filename = f"buddy-coach-export-{now.date().isoformat()}.json"
    return Response(
        content=data.model_dump_json(),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.get(
    "/privacy/export.zip",
    response_class=Response,
    responses={
        status.HTTP_200_OK: {"description": "Downloaded as a ZIP file", "content": _ZIP},
        status.HTTP_429_TOO_MANY_REQUESTS: {"description": "too_many_attempts (Retry-After)"},
    },
)
async def export_archive(
    current: CurrentUserDep,
    service: PrivacyServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    clock: Annotated[Clock, Depends(get_clock)],
) -> Response:
    """The JSON export and every photo at its original size, decrypted, as one ZIP file
    (ADR-0019): ``data.json``, and each photo under ``photos/`` by kind and id. Photos that
    cannot be read are listed in ``data.json`` under ``export_errors``. At most 3 an hour."""
    await limiter.check(AttemptAction.EXPORT_ARCHIVE, ip, str(current.id))
    now = clock()
    pieces = await service.archive(current.id, now)
    filename = f"buddy-coach-export-{now.date().isoformat()}.zip"
    return StreamingResponse(
        pieces,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.post(
    "/account/delete",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        status.HTTP_403_FORBIDDEN: {"description": "Wrong password (invalid_password)"},
        status.HTTP_429_TOO_MANY_REQUESTS: {"description": "too_many_attempts (Retry-After)"},
    },
)
async def delete_account(
    body: DeleteAccountIn,
    current: CurrentUserDep,
    service: PrivacyServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    settings: SettingsDep,
) -> Response:
    """Delete the account and all its data for good. Needs the current password (with attempt
    limits, so it cannot be guessed here). Clears the web session cookie."""
    await limiter.check(AttemptAction.DELETE_ACCOUNT, ip, str(current.id))
    await service.delete_account(current.id, body.password)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_session_cookie(response, settings)
    return response
