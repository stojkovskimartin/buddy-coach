"""HTTP endpoints for recognising the food on a meal photo."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request, status

from buddy_coach.consent.domain import vision_recipient
from buddy_coach.core.config import Settings, VisionProviderName
from buddy_coach.core.deps import get_app_settings
from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.recognition.deps import RecognitionServiceDep
from buddy_coach.recognition.schemas import (
    RecognisedItemOut,
    RecognitionOut,
    RecognitionStatusOut,
)

router = APIRouter(tags=["recognition"])


@router.get("/food-recognition/status", response_model=RecognitionStatusOut)
async def recognition_status(
    current: CurrentUserDep, settings: Annotated[Settings, Depends(get_app_settings)]
) -> RecognitionStatusOut:
    """Whether this server recognises food on meal photos, and who receives the photos."""
    return RecognitionStatusOut(
        enabled=settings.vision_provider is not VisionProviderName.OFF,
        provider_label=vision_recipient(settings.vision_provider.value, settings.vision_base_url),
    )


@router.post(
    "/photos/{photo_id}/recognition",
    response_model=RecognitionOut,
    responses={
        status.HTTP_403_FORBIDDEN: {
            "description": "Not allowed yet (consent_required, purpose food_photos_ai)"
        },
        status.HTTP_404_NOT_FOUND: {
            "description": "Recognition is off, or not one of your meal photos"
        },
        status.HTTP_429_TOO_MANY_REQUESTS: {
            "description": "Your previous photo is still being recognised (recognition_busy)"
        },
        status.HTTP_503_SERVICE_UNAVAILABLE: {
            "description": "Too many photos wait for the model (recognition_unavailable)"
        },
        status.HTTP_502_BAD_GATEWAY: {
            "description": "The vision model failed or answered unusably (provider_error)"
        },
    },
)
async def recognise_photo(
    photo_id: uuid.UUID, request: Request, current: CurrentUserDep, service: RecognitionServiceDep
) -> RecognitionOut:
    """The dish and foods on a meal photo, as estimates for the user to check. Needs the
    food_photos_ai consent. The photo goes to the vision model shrunk to 768 px, without
    metadata; nothing is stored or logged."""
    result = await service.recognise(current.id, photo_id, request.is_disconnected)
    return RecognitionOut(
        dish=result.dish,
        items=[RecognisedItemOut(name=i.name, grams=i.grams) for i in result.items],
        provider=service.provider_name,
    )
