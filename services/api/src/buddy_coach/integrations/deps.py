"""Dependencies for the integrations module."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Annotated

import httpx
from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.body.service import BodyService
from buddy_coach.checkin.service import CheckinService
from buddy_coach.consent.deps import ConsentServiceDep
from buddy_coach.core.config import Settings
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import Clock, get_app_settings, get_clock, get_event_bus
from buddy_coach.core.events import EventBus
from buddy_coach.integrations.clients import ProviderClient
from buddy_coach.integrations.domain import Provider
from buddy_coach.integrations.fake import FakeClient
from buddy_coach.integrations.polar import PolarClient
from buddy_coach.integrations.service import ConsentCheck, IntegrationsService
from buddy_coach.integrations.whoop import WhoopClient
from buddy_coach.integrations.withings import WithingsClient
from buddy_coach.profile.service import ProfileService
from buddy_coach.recovery.service import RecoveryService
from buddy_coach.workouts.service import WorkoutService


def get_provider_clients(
    request: Request,
    settings: Annotated[Settings, Depends(get_app_settings)],
    clock: Annotated[Clock, Depends(get_clock)],
) -> dict[Provider, ProviderClient]:
    """The provider clients of the running app."""
    return build_provider_clients(settings, request.app.state.http, clock)


def build_provider_clients(
    settings: Settings, http: httpx.AsyncClient, clock: Clock
) -> dict[Provider, ProviderClient]:
    """The providers this server has an app (client id and secret) for, plus stand-ins for the
    others when ``fake_providers`` is on."""
    redirect = settings.oauth_redirect_url
    clients: dict[Provider, ProviderClient] = {}
    if settings.withings_client_id and settings.withings_client_secret:
        clients[Provider.WITHINGS] = WithingsClient(
            http,
            settings.withings_client_id,
            settings.withings_client_secret.get_secret_value(),
            redirect,
            now=clock,
        )
    if settings.whoop_client_id and settings.whoop_client_secret:
        clients[Provider.WHOOP] = WhoopClient(
            http,
            settings.whoop_client_id,
            settings.whoop_client_secret.get_secret_value(),
            redirect,
        )
    if settings.polar_client_id and settings.polar_client_secret:
        clients[Provider.POLAR] = PolarClient(
            http,
            settings.polar_client_id,
            settings.polar_client_secret.get_secret_value(),
            redirect,
        )
    if settings.fake_providers:  # real keys win
        for provider in Provider:
            clients.setdefault(provider, FakeClient(provider, redirect))
    return clients


def get_integrations_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    events: Annotated[EventBus, Depends(get_event_bus)],
    clock: Annotated[Clock, Depends(get_clock)],
    settings: Annotated[Settings, Depends(get_app_settings)],
    clients: Annotated[dict[Provider, ProviderClient], Depends(get_provider_clients)],
    consents: ConsentServiceDep,
) -> IntegrationsService:
    """The service for one request."""
    return build_integrations_service(session, events, clock, settings, clients, consents)


def build_integrations_service(
    session: AsyncSession,
    events: EventBus,
    clock: Clock,
    settings: Settings,
    clients: Mapping[Provider, ProviderClient],
    consents: ConsentCheck,
) -> IntegrationsService:
    """Build the service; data goes through the owning modules' services."""
    profiles = ProfileService(session, events)
    body = BodyService(session, events, profiles, now=clock)
    recovery = RecoveryService(session, profiles, now=clock)
    checkins = CheckinService(session, events, profiles, recovery, now=clock)
    workouts = WorkoutService(session, events, profiles, now=clock, resting_hr=checkins)
    return IntegrationsService(
        session, settings, clients, body, workouts, recovery, consents, now=clock
    )


IntegrationsServiceDep = Annotated[IntegrationsService, Depends(get_integrations_service)]
