"""HTTP endpoints for directly connected accounts."""

from __future__ import annotations

from fastapi import APIRouter, Response, status

from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.integrations.deps import IntegrationsServiceDep
from buddy_coach.integrations.domain import Provider
from buddy_coach.integrations.schemas import (
    AuthorizeOut,
    CallbackIn,
    ConnectIn,
    ImportsIn,
    ProviderOut,
    SyncOut,
    SyncRunOut,
)

router = APIRouter(prefix="/integrations", tags=["integrations"])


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
