"""HTTP endpoints for directly connected accounts."""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Mapping
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response, status
from fastapi.responses import JSONResponse

from buddy_coach.consent.service import ConsentService
from buddy_coach.core.deps import Clock, get_clock
from buddy_coach.core.errors import AuthenticationError, DomainError, PayloadTooLargeError
from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.integrations.clients import ProviderClient
from buddy_coach.integrations.deps import (
    IntegrationsServiceDep,
    build_integrations_service,
    get_provider_clients,
)
from buddy_coach.integrations.domain import Provider
from buddy_coach.integrations.schemas import (
    AuthorizeOut,
    CallbackIn,
    ConnectIn,
    ImportsIn,
    ProviderOut,
    SyncOut,
    SyncRunOut,
    WebhookAckOut,
)
from buddy_coach.integrations.webhooks import (
    MAX_WEBHOOK_BYTES,
    extract_provider_user_id,
    verify_polar_signature,
    verify_whoop_signature,
    verify_withings_token,
    webhook_secret,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/integrations", tags=["integrations"])
webhook_router = APIRouter(prefix="/integrations", tags=["integrations"])


@router.get("", response_model=list[ProviderOut])
async def list_providers(
    current: CurrentUserDep, service: IntegrationsServiceDep
) -> list[ProviderOut]:
    """Accounts that can be connected: status, last sync, data kinds and import choices."""
    return await service.providers(current.id)


@router.post("/{provider}/connect", response_model=AuthorizeOut)
async def connect(
    provider: Provider,
    current: CurrentUserDep,
    service: IntegrationsServiceDep,
    body: ConnectIn | None = None,
) -> AuthorizeOut:
    """Start connecting (needs the health_data consent): send the browser to ``authorize_url``.
    The provider returns to the web app's /connections/callback page, which posts the code to
    ``/callback``. The body is optional; without it sleep and recovery stay off."""
    recovery = body is not None and body.recovery
    url = await service.authorize_url(current.id, provider, recovery=recovery)
    return AuthorizeOut(authorize_url=url)


@router.post("/{provider}/callback", response_model=SyncOut)
async def callback(
    provider: Provider, body: CallbackIn, current: CurrentUserDep, service: IntegrationsServiceDep
) -> SyncOut:
    """Finish connecting (only the user who started it can) and bring in the last year."""
    return await service.finish(current.id, provider, body.code, body.state)


@router.post("/{provider}/sync", response_model=SyncOut)
async def sync(
    provider: Provider, current: CurrentUserDep, service: IntegrationsServiceDep
) -> SyncOut:
    """Bring in new data of the chosen kinds. At most once every 10 minutes; earlier calls
    return ``synced: false``. 409 ``reconnect_required`` when the provider refused the
    connection."""
    return await service.sync(current.id, provider)


@router.put("/{provider}/imports", response_model=ProviderOut)
async def set_imports(
    provider: Provider, body: ImportsIn, current: CurrentUserDep, service: IntegrationsServiceDep
) -> ProviderOut:
    """Choose what the next syncs bring in (an empty list pauses the connection)."""
    return await service.set_imports(current.id, provider, body.imports)


@router.get("/{provider}/runs", response_model=list[SyncRunOut])
async def runs(
    provider: Provider, current: CurrentUserDep, service: IntegrationsServiceDep
) -> list[SyncRunOut]:
    """Recent syncs, newest first (at most 50, none older than 90 days): counts and error codes
    only."""
    return await service.runs(current.id, provider)


@router.delete("/{provider}", status_code=status.HTTP_204_NO_CONTENT)
async def disconnect(
    provider: Provider, current: CurrentUserDep, service: IntegrationsServiceDep
) -> Response:
    """Disconnect: access ended at the provider where it offers that (Polar), tokens and sync
    history deleted. Data already brought in stays."""
    await service.disconnect(current.id, provider)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _read_bounded(request: Request, limit: int) -> bytes:
    """Stream-read the request body up to ``limit`` bytes, aborting with 413 before buffering."""
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > limit:
            raise PayloadTooLargeError("Webhook payload is too large.")
        chunks.append(chunk)
    return b"".join(chunks)


def _verify_webhook(
    provider: Provider,
    raw_body: bytes,
    request: Request,
    secret: str,
    clock: Clock,
) -> bool:
    if provider is Provider.WHOOP:
        return verify_whoop_signature(
            raw_body,
            request.headers.get("X-WHOOP-Signature"),
            request.headers.get("X-WHOOP-Signature-Timestamp"),
            secret,
            clock(),
        )
    if provider is Provider.POLAR:
        return verify_polar_signature(
            raw_body,
            request.headers.get("Polar-Webhook-Signature"),
            secret,
        )
    return verify_withings_token(request.query_params.get("token"), secret)


async def _sync_webhook_users(
    app_state: object,
    provider: Provider,
    user_ids: list[uuid.UUID],
    clock: Clock,
    clients: Mapping[Provider, ProviderClient],
) -> None:
    """Run webhook-triggered syncs on fresh sessions with bounded concurrency; logs types only."""
    db = app_state.db  # type: ignore[attr-defined]
    settings = app_state.settings  # type: ignore[attr-defined]
    events = app_state.event_bus  # type: ignore[attr-defined]
    sem: asyncio.Semaphore = app_state.webhook_semaphore  # type: ignore[attr-defined]
    if provider not in clients:
        return
    for user_id in user_ids:
        async with sem:
            try:
                async with db.session_factory() as session:
                    service = build_integrations_service(
                        session,
                        events,
                        clock,
                        settings,
                        clients,
                        ConsentService(session, now=clock),
                    )
                    await service.sync_from_webhook(user_id, provider)
            except DomainError as exc:
                logger.info(
                    "webhook_sync_skipped",
                    extra={"provider": provider.value, "code": exc.code},
                )
            except Exception as exc:
                logger.warning(
                    "webhook_sync_failed",
                    extra={"provider": provider.value, "error": type(exc).__name__},
                )


@webhook_router.post("/{provider}/webhook", response_model=WebhookAckOut)
async def receive_webhook(
    provider: Provider,
    request: Request,
    background: BackgroundTasks,
    service: IntegrationsServiceDep,
    clock: Annotated[Clock, Depends(get_clock)],
    clients: Annotated[dict[Provider, ProviderClient], Depends(get_provider_clients)],
) -> Response | WebhookAckOut:
    """Receive a signed notification from a connected provider and trigger a best-effort sync.

    Mounted outside the ``HEALTH_DATA_CONSENT`` router so providers can call it without a user
    session; authenticity is enforced by provider signature (WHOOP/Polar) or shared callback
    token (Withings). Never logs raw bodies or health data, and always returns ``{received: true}``
    for valid signatures so callers cannot probe account existence.
    """
    settings = request.app.state.settings
    secret = webhook_secret(settings, provider)
    if secret is None:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "Webhooks are not configured for this provider."},
        )
    raw_body = await _read_bounded(request, MAX_WEBHOOK_BYTES)
    if not _verify_webhook(provider, raw_body, request, secret, clock):
        raise AuthenticationError("Invalid webhook signature.")
    provider_user_id = extract_provider_user_id(
        provider, raw_body, request.headers.get("content-type")
    )
    if provider_user_id is not None:
        user_ids = list(await service.users_for_webhook(provider, provider_user_id))
        if user_ids:
            background.add_task(
                _sync_webhook_users, request.app.state, provider, user_ids, clock, clients
            )
    return WebhookAckOut(received=True)
