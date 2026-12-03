"""The recognition service without HTTP: a cancelled request never reaches the model."""

from __future__ import annotations

import uuid
from typing import Any

import pytest

from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.core.config import VisionProviderName
from buddy_coach.recognition import service
from buddy_coach.recognition.domain import RecognitionFailedError
from buddy_coach.recognition.providers import DEV_ANSWER
from buddy_coach.recognition.service import RecognitionService

USER = uuid.uuid4()


class _Session:
    commits = 0

    async def commit(self) -> None:
        self.commits += 1


class _Everything:
    """Consent given, a meal photo, and a model that counts its calls."""

    def __init__(self) -> None:
        self.calls = 0

    async def has_consent(self, user_id: uuid.UUID, purpose: ConsentPurpose) -> bool:
        return True

    async def meal_image(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> bytes:
        return b"jpeg"

    async def describe(self, image: bytes) -> str:
        self.calls += 1
        return DEV_ANSWER


def _service(fakes: _Everything) -> RecognitionService:
    session: Any = _Session()
    return RecognitionService(session, fakes, fakes, fakes, VisionProviderName.DEV)


async def _gone() -> bool:
    return True


async def _here() -> bool:
    return False


async def test_a_request_whose_client_left_does_not_call_the_model() -> None:
    fakes = _Everything()
    with pytest.raises(RecognitionFailedError):
        await _service(fakes).recognise(USER, uuid.uuid4(), _gone)
    assert fakes.calls == 0
    assert USER not in service._RUNNING  # the user can try again at once
    assert service.MODEL_SLOT.borrowed_tokens == 0


async def test_a_waiting_client_gets_the_answer() -> None:
    fakes = _Everything()
    result = await _service(fakes).recognise(USER, uuid.uuid4(), _here)
    assert (result.dish, fakes.calls) == ("Pasta with tomato sauce", 1)
