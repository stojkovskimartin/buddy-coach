"""HTTP endpoints for the data export and account deletion."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Annotated, Any

from anyio import fail_after
from fastapi import APIRouter, Cookie, Depends, Response, status
from fastapi.responses import StreamingResponse
from starlette.types import Message, Receive, Scope, Send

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
from buddy_coach.privacy.deps import ExportGateDep, ExportRunDep, PrivacyServiceDep
from buddy_coach.privacy.gate import TICKET_TTL, ExportTicketError
from buddy_coach.privacy.schemas import DataExport
from buddy_coach.privacy.service import PrivacyService

router = APIRouter(tags=["privacy"])
logger = logging.getLogger(__name__)

_ZIP: dict[str, Any] = {"application/zip": {"schema": {"type": "string", "format": "binary"}}}
_BUSY: dict[int | str, dict[str, Any]] = {
    status.HTTP_429_TOO_MANY_REQUESTS: {
        "description": "too_many_attempts (Retry-After), or your previous export is still being "
        "sent (export_running)"
    },
    status.HTTP_503_SERVICE_UNAVAILABLE: {
        "description": "Other exports take every place (export_unavailable)"
    },
}

EXPORT_COOKIE = "buddy_export"
"""The single-use ticket of a browser's download: httpOnly, SameSite=Strict, sent only to the
download itself, so it is in no address, history, log or script (ADR-0025)."""
EXPORT_COOKIE_PATH = "/api/v1/privacy/export/download"
SEND_TIMEOUT_S = 120.0
"""A browser that takes no byte for this long has left; its export stops and frees its place.
Long enough for a phone that asks the user first whether to download."""
EXPORT_LIMIT_S = 3600.0
"""One export in all, so a very slow receiver frees its place in the end."""


class _TimedStreamResponse(StreamingResponse):
    """An export sent in pieces; stops with an error (a failed download, never a file that looks
    complete) when the receiver stalls or takes too long in all."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Send the response."""

        async def send_in_time(message: Message) -> None:
            with fail_after(SEND_TIMEOUT_S):
                await send(message)

        try:
            with fail_after(EXPORT_LIMIT_S):
                await super().__call__(scope, receive, send_in_time)
        except TimeoutError:
            # One line without traceback; returning without more_body=False lets the server close
            # the socket so the receiver never treats an incomplete export as complete.
            logger.warning("export_stream_aborted")


class ArchiveResponse(_TimedStreamResponse):
    """The ZIP export sent in pieces."""

    media_type = "application/zip"


class JsonExportResponse(_TimedStreamResponse):
    """The JSON export sent in pieces."""

    media_type = "application/json"


async def _archive_response(
    service: PrivacyService, user_id: uuid.UUID, now: datetime
) -> ArchiveResponse:
    pieces = await service.archive(user_id, now)
    filename = f"buddy-coach-export-{now.date().isoformat()}.zip"
    return ArchiveResponse(
        pieces,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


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
    pieces = await service.export_stream(current.id, now)
    filename = f"buddy-coach-export-{now.date().isoformat()}.json"
    return JsonExportResponse(
        pieces,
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
        **_BUSY,
    },
)
async def export_archive(
    current: CurrentUserDep,
    service: PrivacyServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    clock: Annotated[Clock, Depends(get_clock)],
    gate: ExportGateDep,
    run: ExportRunDep,
) -> Response:
    """The JSON export and every photo at its original size, decrypted, as one ZIP file
    (ADR-0019): ``data.json``, and each photo under ``photos/`` by kind and id. Photos that
    cannot be read are listed in ``data.json`` under ``export_errors``. At most 3 an hour, one at
    a time."""
    now = clock()
    gate.check(current.id, now)
    await limiter.check(AttemptAction.EXPORT_ARCHIVE, ip, str(current.id))
    gate.start(current.id, now)
    run.user_id = current.id
    return await _archive_response(service, current.id, now)


@router.post("/privacy/export/ticket", status_code=status.HTTP_204_NO_CONTENT, responses={**_BUSY})
async def export_ticket(
    current: CurrentUserDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    clock: Annotated[Clock, Depends(get_clock)],
    gate: ExportGateDep,
    settings: SettingsDep,
) -> Response:
    """Let this browser download the ZIP export once, within 30 seconds, by opening
    ``/privacy/export/download``. The ticket comes only as an httpOnly cookie for that address.
    Counts towards the 3 exports an hour."""
    now = clock()
    gate.check(current.id, now)
    await limiter.check(AttemptAction.EXPORT_ARCHIVE, ip, str(current.id))
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.set_cookie(
        EXPORT_COOKIE,
        gate.issue(current.id, now),
        max_age=int(TICKET_TTL.total_seconds()),
        path=EXPORT_COOKIE_PATH,
        secure=settings.secure_cookies,
        httponly=True,
        samesite="strict",
    )
    return response


@router.get(
    "/privacy/export/download",
    response_class=Response,
    responses={
        status.HTTP_200_OK: {"description": "Downloaded as a ZIP file", "content": _ZIP},
        status.HTTP_410_GONE: {"description": "No valid ticket (export_ticket_expired)"},
    },
)
async def download_archive(
    service: PrivacyServiceDep,
    clock: Annotated[Clock, Depends(get_clock)],
    gate: ExportGateDep,
    run: ExportRunDep,
    ticket: Annotated[str | None, Cookie(alias=EXPORT_COOKIE, include_in_schema=False)] = None,
) -> Response:
    """The ZIP export for a browser with a ticket (``POST /privacy/export/ticket``), saved
    straight to disk. The ticket is used up."""
    if ticket is None:
        raise ExportTicketError
    now = clock()
    run.user_id = gate.redeem(ticket, now)
    return await _archive_response(service, run.user_id, now)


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
    await service.delete_account(current.id, current.session_id, body.password)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_session_cookie(response, settings)
    return response
