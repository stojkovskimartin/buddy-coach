"""Wiring of food recognition into the app."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, FastAPI, Request
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.consent.deps import ConsentServiceDep
from buddy_coach.core.config import Settings
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import get_app_settings
from buddy_coach.media.deps import PhotoServiceDep
from buddy_coach.recognition.providers import VisionProvider, build_vision_provider
from buddy_coach.recognition.service import RecognitionService


def install_recognition(
    app: FastAPI, settings: Settings, provider: VisionProvider | None = None
) -> None:
    """Create the vision provider once per app, on the app's shared HTTP client."""
    app.state.vision_provider = provider or build_vision_provider(settings, app.state.http)


def get_vision_provider(request: Request) -> VisionProvider | None:
    """The app's vision provider; None when food recognition is off."""
    provider: VisionProvider | None = request.app.state.vision_provider
    return provider


def get_recognition_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    photos: PhotoServiceDep,
    consents: ConsentServiceDep,
    provider: Annotated[VisionProvider | None, Depends(get_vision_provider)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> RecognitionService:
    """Build the recognition service for one request."""
    return RecognitionService(session, photos, consents, provider, settings.vision_provider)


RecognitionServiceDep = Annotated[RecognitionService, Depends(get_recognition_service)]
