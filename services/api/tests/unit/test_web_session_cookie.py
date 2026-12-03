"""The web session cookie's flags and the credentialed CORS policy (ADR-0014)."""

from __future__ import annotations

from collections.abc import AsyncIterator

import httpx
import pytest
from fastapi import Response
from pydantic import ValidationError

from buddy_coach.core.db import Database
from buddy_coach.identity.deps import (
    SESSION_COOKIE,
    SESSION_COOKIE_PATH,
    clear_session_cookie,
    set_session_cookie,
)
from buddy_coach.main import create_app
from tests.support import UNREACHABLE_DB_URL, make_settings, production_settings


def _cookie_attributes(response: Response) -> list[str]:
    header = response.headers["set-cookie"]
    return [part.strip().lower() for part in header.split(";")]


def test_production_cookie_is_httponly_secure_strict_and_limited_to_the_session_path() -> None:
    response = Response()
    set_session_cookie(response, "the-refresh-token", production_settings())
    attributes = _cookie_attributes(response)
    assert attributes[0] == f"{SESSION_COOKIE}=the-refresh-token"
    assert "httponly" in attributes
    assert "secure" in attributes
    assert "samesite=strict" in attributes
    assert f"path={SESSION_COOKIE_PATH}" in attributes
    assert f"max-age={30 * 24 * 60 * 60}" in attributes
    assert not any(a.startswith("domain=") for a in attributes)


def test_development_cookie_is_not_secure_for_plain_http_on_localhost() -> None:
    response = Response()
    set_session_cookie(response, "the-refresh-token", make_settings())
    attributes = _cookie_attributes(response)
    assert "secure" not in attributes
    assert "httponly" in attributes
    assert "samesite=strict" in attributes


def test_clearing_the_cookie_expires_it_on_the_same_path() -> None:
    response = Response()
    clear_session_cookie(response, production_settings())
    attributes = _cookie_attributes(response)
    assert attributes[0] == f'{SESSION_COOKIE}=""'
    assert "max-age=0" in attributes
    assert f"path={SESSION_COOKIE_PATH}" in attributes
    assert "secure" in attributes


def test_cors_origins_refuse_a_wildcard() -> None:
    with pytest.raises(ValidationError, match="not '\\*'"):
        make_settings(cors_origins=["*"])


def test_cors_origins_drop_a_trailing_slash() -> None:
    assert make_settings(cors_origins=["http://localhost:5173/"]).cors_origins == [
        "http://localhost:5173"
    ]


@pytest.fixture
async def unit_client() -> AsyncIterator[httpx.AsyncClient]:
    app = create_app(make_settings(), database=Database(UNREACHABLE_DB_URL, use_null_pool=True))
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


def _preflight(origin: str) -> dict[str, str]:
    return {"Origin": origin, "Access-Control-Request-Method": "POST"}


async def test_cors_allows_credentials_for_a_configured_origin(
    unit_client: httpx.AsyncClient,
) -> None:
    response = await unit_client.options(
        "/api/v1/auth/web/session/refresh", headers=_preflight("http://localhost:5173")
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert response.headers["access-control-allow-credentials"] == "true"


async def test_cors_refuses_any_other_origin(unit_client: httpx.AsyncClient) -> None:
    response = await unit_client.options(
        "/api/v1/auth/web/session/refresh", headers=_preflight("https://evil.example")
    )
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers
