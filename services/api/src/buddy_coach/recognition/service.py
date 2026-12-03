"""Recognising the food on a meal photo. Checks consent, takes the photo from the media module,
ends the database transaction, then waits for the vision model."""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from typing import Protocol

from anyio import CapacityLimiter, fail_after
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.core.config import VisionProviderName
from buddy_coach.core.errors import ConsentRequiredError, NotFoundError
from buddy_coach.recognition.domain import (
    Recognition,
    RecognitionBusyError,
    RecognitionFailedError,
    RecognitionUnavailableError,
    parse_recognition,
)
from buddy_coach.recognition.providers import TIMEOUT_S, VisionProvider

PURPOSES = (ConsentPurpose.HEALTH_DATA, ConsentPurpose.FOOD_PHOTOS_AI)
"""What recognition needs: health data processed at all, and meal photos sent to the model."""

MODEL_SLOT = CapacityLimiter(1)
"""One recognition at a time per process: a local vision model handles one image at a time."""
QUEUE_WAIT_S = TIMEOUT_S
"""How long a request waits for the model before it gives up (503 ``recognition_unavailable``)."""
_RUNNING: set[uuid.UUID] = set()
"""Users with a recognition in flight (one each)."""


class ConsentCheck(Protocol):
    """Whether the user allowed a purpose (implemented by the consent module)."""

    async def has_consent(self, user_id: uuid.UUID, purpose: ConsentPurpose) -> bool: ...


class MealImages(Protocol):
    """What recognition needs from the media module."""

    async def meal_image(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> bytes: ...


class RecognitionService:
    """Stores nothing; the user adds the items they confirm through the meals module."""

    def __init__(
        self,
        session: AsyncSession,
        photos: MealImages,
        consents: ConsentCheck,
        provider: VisionProvider | None,
        provider_name: VisionProviderName,
    ) -> None:
        self._session = session
        self._photos = photos
        self._consents = consents
        self._provider = provider
        self._provider_name = provider_name

    async def recognise(
        self,
        user_id: uuid.UUID,
        photo_id: uuid.UUID,
        client_gone: Callable[[], Awaitable[bool]],
    ) -> Recognition:
        """The dish and foods on one of the user's meal photos.

        404 when recognition is off or the photo is not one of the user's meal photos; 403
        ``consent_required`` without consent; 429 ``recognition_busy`` while the user's previous
        request runs; 503 ``recognition_unavailable`` when the model stays taken for too long;
        502 ``provider_error`` when the model fails or answers unusably. ``client_gone`` is
        asked once the model is free: a cancelled request does not use it.
        """
        if self._provider is None:
            raise NotFoundError("Food recognition is off on this server.")
        if user_id in _RUNNING:
            raise RecognitionBusyError
        _RUNNING.add(user_id)
        try:
            for purpose in PURPOSES:
                if not await self._consents.has_consent(user_id, purpose):
                    raise ConsentRequiredError(purpose.value)
            image = await self._photos.meal_image(user_id, photo_id)
            # No database connection is held while the model works (up to a minute and a half).
            await self._session.commit()
            try:
                with fail_after(QUEUE_WAIT_S):
                    await MODEL_SLOT.acquire()
            except TimeoutError:
                raise RecognitionUnavailableError from None
            try:
                if await client_gone():
                    raise RecognitionFailedError  # nobody waits for the answer any more
                answer = await self._provider.describe(image)
            finally:
                MODEL_SLOT.release()
            return parse_recognition(answer)
        finally:
            _RUNNING.discard(user_id)

    @property
    def provider_name(self) -> VisionProviderName:
        """The configured provider (``dev`` results are fixed, not from a model)."""
        return self._provider_name
