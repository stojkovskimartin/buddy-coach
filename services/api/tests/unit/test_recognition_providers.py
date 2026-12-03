"""Vision providers: what is sent (only the prompt and the image) and how failures end."""

from __future__ import annotations

import base64
import json
import time
from collections.abc import AsyncIterator
from typing import Any

import anyio
import httpx
import pytest

from buddy_coach.recognition import providers
from buddy_coach.recognition.domain import (
    RESPONSE_SCHEMA,
    SYSTEM_PROMPT,
    RecognitionFailedError,
    parse_recognition,
)
from buddy_coach.recognition.providers import (
    MAX_RESPONSE_BYTES,
    TIMEOUT_S,
    DevVisionProvider,
    OpenAICompatibleVisionProvider,
    build_vision_provider,
)
from tests.support import make_settings

IMAGE = b"\xff\xd8\xff\xe0jpeg-bytes"
ANSWER = '{"dish": "Rice", "items": [{"name": "rice", "grams": 150}]}'


def _completion(content: Any) -> dict[str, Any]:
    return {"choices": [{"message": {"role": "assistant", "content": content}}]}


def _provider(
    handler: Any, api_key: str | None = None
) -> tuple[OpenAICompatibleVisionProvider, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        result: httpx.Response = handler(request)
        return result

    client = httpx.AsyncClient(transport=httpx.MockTransport(record))
    provider = OpenAICompatibleVisionProvider(
        client, "http://localhost:11434/v1/", "qwen2.5vl:7b", api_key
    )
    return provider, seen


async def test_the_request_carries_only_the_system_prompt_and_the_image() -> None:
    provider, seen = _provider(lambda _: httpx.Response(200, json=_completion(ANSWER)))
    assert await provider.describe(IMAGE) == ANSWER

    (request,) = seen
    assert str(request.url) == "http://localhost:11434/v1/chat/completions"
    assert "authorization" not in request.headers
    payload = json.loads(request.content)
    assert payload["model"] == "qwen2.5vl:7b"
    assert payload["temperature"] == 0
    assert payload["response_format"]["type"] == "json_schema"
    assert payload["response_format"]["json_schema"]["schema"] == RESPONSE_SCHEMA
    assert payload["messages"] == [
        {"role": "system", "content": SYSTEM_PROMPT},
        {
            "role": "user",
            "content": [
                {
                    "type": "image_url",
                    "image_url": {
                        "url": "data:image/jpeg;base64," + base64.b64encode(IMAGE).decode()
                    },
                }
            ],
        },
    ]
    # Nothing else: no user id, file name, text or extra fields.
    assert set(payload) == {"model", "temperature", "max_tokens", "response_format", "messages"}


async def test_the_api_key_goes_in_the_authorization_header() -> None:
    provider, seen = _provider(lambda _: httpx.Response(200, json=_completion(ANSWER)), "key-1")
    await provider.describe(IMAGE)
    assert seen[0].headers["authorization"] == "Bearer key-1"


async def test_one_attempt_with_a_90_second_timeout() -> None:
    provider, seen = _provider(lambda _: httpx.Response(503))
    with pytest.raises(RecognitionFailedError):
        await provider.describe(IMAGE)
    assert len(seen) == 1  # no retries
    assert seen[0].extensions["timeout"]["read"] == TIMEOUT_S == 90.0


class _Chunks(httpx.AsyncByteStream):
    """A response body sent in pieces, optionally slowly and without a length."""

    def __init__(self, chunks: list[bytes], pause_s: float = 0.0) -> None:
        self._chunks = chunks
        self._pause_s = pause_s

    async def __aiter__(self) -> AsyncIterator[bytes]:
        for chunk in self._chunks:
            if self._pause_s:
                await anyio.sleep(self._pause_s)
            yield chunk


async def test_a_declared_large_answer_is_refused_unread() -> None:
    big = json.dumps(_completion("x" * 1_000_000)).encode()
    provider, _ = _provider(lambda _: httpx.Response(200, content=big))
    with pytest.raises(RecognitionFailedError):
        await provider.describe(IMAGE)


async def test_a_large_answer_without_a_length_is_cut_off_while_reading() -> None:
    read: list[int] = []

    class Counting(_Chunks):
        async def __aiter__(self) -> AsyncIterator[bytes]:
            async for chunk in super().__aiter__():
                read.append(len(chunk))
                yield chunk

    chunk = b"x" * 16 * 1024
    provider, _ = _provider(lambda _: httpx.Response(200, stream=Counting([chunk] * 64)))  # 1 MB
    with pytest.raises(RecognitionFailedError):
        await provider.describe(IMAGE)
    assert sum(read) <= MAX_RESPONSE_BYTES + len(chunk)  # stopped soon after the cap


async def test_an_answer_just_under_the_cap_is_read() -> None:
    body = json.dumps(_completion(ANSWER)).encode()
    body += b" " * (MAX_RESPONSE_BYTES - len(body))
    provider, _ = _provider(
        lambda _: httpx.Response(200, stream=_Chunks([body[:1000], body[1000:]]))
    )
    assert await provider.describe(IMAGE) == ANSWER


async def test_a_server_dripping_bytes_is_cut_off_by_the_overall_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(providers, "TIMEOUT_S", 0.3)
    drip = _Chunks([b" "] * 100, pause_s=0.05)  # 5 s in all, each piece well within a read timeout
    provider, _ = _provider(lambda _: httpx.Response(200, stream=drip))
    started = time.monotonic()
    with pytest.raises(RecognitionFailedError):
        await provider.describe(IMAGE)
    assert time.monotonic() - started < 2


def _raise(_: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("refused")


@pytest.mark.parametrize(
    "handler",
    [
        _raise,
        lambda _: httpx.Response(400, json={"error": "model does not support images"}),
        lambda _: httpx.Response(200, text="not json"),
        lambda _: httpx.Response(200, json={"choices": []}),
        lambda _: httpx.Response(200, json=_completion(None)),
        lambda _: httpx.Response(200, json=_completion([{"type": "text"}])),
    ],
)
async def test_failures_and_unreadable_answers_fail_the_recognition(handler: Any) -> None:
    provider, _ = _provider(handler)
    with pytest.raises(RecognitionFailedError):
        await provider.describe(IMAGE)


async def test_the_dev_provider_gives_the_fixed_pasta_dish() -> None:
    result = parse_recognition(await DevVisionProvider().describe(IMAGE))
    assert result.dish == "Pasta with tomato sauce"
    assert [(i.name, i.grams) for i in result.items] == [
        ("pasta", 180),
        ("tomato sauce", 100),
        ("parmesan", 15),
    ]


async def test_the_configured_provider_is_built() -> None:
    async with httpx.AsyncClient() as http:
        assert build_vision_provider(make_settings(), http) is None
        assert isinstance(
            build_vision_provider(make_settings(vision_provider="dev"), http), DevVisionProvider
        )
        settings = make_settings(
            vision_provider="openai_compatible",
            vision_base_url="http://localhost:11434/v1",
            vision_model="qwen2.5vl:7b",
        )
        assert isinstance(build_vision_provider(settings, http), OpenAICompatibleVisionProvider)
