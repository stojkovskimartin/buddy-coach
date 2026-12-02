"""Vision models behind one small protocol. Only the system prompt and the image are sent: no
user id, no file name, no text the user wrote."""

from __future__ import annotations

import base64
import json
import logging
from typing import Protocol

import httpx

from buddy_coach.core.config import Settings, VisionProviderName
from buddy_coach.recognition.domain import (
    RESPONSE_SCHEMA,
    SYSTEM_PROMPT,
    RecognitionFailedError,
)

logger = logging.getLogger(__name__)

TIMEOUT_S = 90.0
"""A local model on a laptop can take most of a minute for its first answer."""
MAX_TOKENS = 400


class VisionProvider(Protocol):
    """Anything that turns a JPEG of a meal into the model's raw answer (parsed by the caller)."""

    async def describe(self, image: bytes) -> str:
        """The model's answer to ``SYSTEM_PROMPT`` for this image."""
        ...


DEV_ANSWER = json.dumps(
    {
        "dish": "Pasta with tomato sauce",
        "items": [
            {"name": "pasta", "grams": 180},
            {"name": "tomato sauce", "grams": 100},
            {"name": "parmesan", "grams": 15},
        ],
    }
)


class DevVisionProvider:
    """A fixed answer without a model, whatever the photo shows (development and tests)."""

    async def describe(self, image: bytes) -> str:
        """Always the same pasta dish."""
        return DEV_ANSWER


class OpenAICompatibleVisionProvider:
    """Any OpenAI-compatible Chat Completions server with a vision model (Ollama, LM Studio or
    a hosted one). One attempt, no retries: the user can try again."""

    def __init__(
        self, client: httpx.AsyncClient, base_url: str, model: str, api_key: str | None = None
    ) -> None:
        self._client = client
        self._url = base_url.rstrip("/") + "/chat/completions"
        self._model = model
        self._api_key = api_key

    async def describe(self, image: bytes) -> str:
        """Send the prompt and the image; return the answer's text."""
        data_uri = "data:image/jpeg;base64," + base64.b64encode(image).decode("ascii")
        photo = {"type": "image_url", "image_url": {"url": data_uri}}
        payload = {
            "model": self._model,
            "temperature": 0,
            "max_tokens": MAX_TOKENS,
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "food_on_photo", "strict": True, "schema": RESPONSE_SCHEMA},
            },
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": [photo]},
            ],
        }
        headers = {"authorization": f"Bearer {self._api_key}"} if self._api_key else {}
        try:
            response = await self._client.post(
                self._url, json=payload, headers=headers, timeout=TIMEOUT_S
            )
        except httpx.HTTPError as exc:
            logger.warning("vision_unreachable", extra={"error": type(exc).__name__})
            raise RecognitionFailedError from None
        if response.status_code != httpx.codes.OK:
            logger.warning("vision_error", extra={"status": response.status_code})
            raise RecognitionFailedError
        try:
            content = response.json()["choices"][0]["message"]["content"]
        except (ValueError, KeyError, TypeError, IndexError):
            raise RecognitionFailedError from None
        if not isinstance(content, str):
            raise RecognitionFailedError
        return content


def build_vision_provider(settings: Settings, http: httpx.AsyncClient) -> VisionProvider | None:
    """The configured vision provider, or None when food recognition is off."""
    if settings.vision_provider is VisionProviderName.DEV:
        return DevVisionProvider()
    if settings.vision_provider is VisionProviderName.OPENAI_COMPATIBLE:
        assert settings.vision_base_url is not None  # noqa: S101  # enforced by Settings
        assert settings.vision_model is not None  # noqa: S101  # enforced by Settings
        key = settings.vision_api_key.get_secret_value() if settings.vision_api_key else None
        return OpenAICompatibleVisionProvider(
            http, settings.vision_base_url, settings.vision_model, key
        )
    return None
