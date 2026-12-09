"""The one way provider clients make HTTP calls: answers larger than ``MAX_RESPONSE_BYTES`` are
refused before they are read whole, so a broken or hostile provider cannot fill the memory."""

from __future__ import annotations

from typing import Any

import httpx

from buddy_coach.integrations.domain import ProviderError

MAX_RESPONSE_BYTES = 5 * 1024 * 1024


async def request(
    http: httpx.AsyncClient, method: str, url: str, *, provider: str, **kwargs: Any
) -> httpx.Response:
    """The provider's answer, read up to ``MAX_RESPONSE_BYTES``. A network failure or a larger
    answer is a ``ProviderError`` naming the provider (never its content)."""
    try:
        async with http.stream(method, url, **kwargs) as response:
            declared = response.headers.get("content-length")
            if declared is not None and declared.isdigit() and int(declared) > MAX_RESPONSE_BYTES:
                raise _too_large(provider)
            body = bytearray()
            async for chunk in response.aiter_bytes():
                body += chunk
                if len(body) > MAX_RESPONSE_BYTES:
                    raise _too_large(provider)
    except httpx.HTTPError as exc:
        raise ProviderError(f"{provider} did not answer. Try again later.") from exc
    return httpx.Response(
        response.status_code,
        headers=response.headers,
        content=bytes(body),
        request=response.request,
    )


def _too_large(provider: str) -> ProviderError:
    return ProviderError(f"{provider} answered with too much data. Try again later.")
