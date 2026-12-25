"""App-level behaviour that needs no database: errors, middleware, health."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

import httpx
import pytest
from fastapi import APIRouter, FastAPI
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from starlette.types import Message

from buddy_coach.core.db import Database
from buddy_coach.core.errors import ConflictError, NotFoundError
from buddy_coach.main import create_app
from tests.support import UNREACHABLE_DB_URL, asgi_request, make_settings, production_settings


class Payload(BaseModel):
    count: int


def _test_routes() -> APIRouter:
    router = APIRouter(prefix="/_test")

    @router.get("/not-found")
    async def not_found() -> None:
        raise NotFoundError("Nothing here.")

    @router.get("/conflict")
    async def conflict() -> None:
        raise ConflictError("Already exists.")

    @router.get("/crash")
    async def crash() -> None:
        raise RuntimeError("secret internal detail")

    @router.get("/cut-off")
    async def cut_off() -> StreamingResponse:
        async def pieces() -> AsyncIterator[bytes]:
            yield b"first piece"
            raise RuntimeError("secret internal detail")

        return StreamingResponse(pieces())

    @router.post("/validate")
    async def validate(body: Payload) -> Payload:
        return body

    return router


@pytest.fixture
async def unit_client() -> AsyncIterator[httpx.AsyncClient]:
    app: FastAPI = create_app(
        make_settings(), database=Database(UNREACHABLE_DB_URL, use_null_pool=True)
    )
    app.include_router(_test_routes())
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def test_domain_error_is_problem_json(unit_client: httpx.AsyncClient) -> None:
    response = await unit_client.get("/_test/not-found")
    assert response.status_code == 404
    assert response.headers["content-type"] == "application/problem+json"
    body = response.json()
    assert body["code"] == "not_found"
    assert body["detail"] == "Nothing here."
    assert body["status"] == 404


async def test_conflict_maps_to_409(unit_client: httpx.AsyncClient) -> None:
    response = await unit_client.get("/_test/conflict")
    assert response.status_code == 409
    assert response.json()["code"] == "conflict"


async def test_unhandled_error_does_not_leak_details(unit_client: httpx.AsyncClient) -> None:
    response = await unit_client.get("/_test/crash")
    assert response.status_code == 500
    assert "secret internal detail" not in response.text
    assert response.json()["code"] == "internal_error"


async def test_unhandled_error_carries_security_cors_and_request_id_headers() -> None:
    app: FastAPI = create_app(
        make_settings(cors_origins=["http://localhost:5173"]),
        database=Database(UNREACHABLE_DB_URL, use_null_pool=True),
    )
    api_test = APIRouter(prefix="/api/v1/_test")

    @api_test.get("/crash")
    async def api_crash() -> None:
        raise RuntimeError("secret internal detail")

    app.include_router(api_test)
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        allowed = await client.get(
            "/api/v1/_test/crash",
            headers={"Origin": "http://localhost:5173", "X-Request-ID": "req-500-ok"},
        )
        denied = await client.get(
            "/api/v1/_test/crash",
            headers={"Origin": "https://evil.example", "X-Request-ID": "req-500-bad"},
        )
    assert allowed.status_code == 500
    assert allowed.headers["cache-control"] == "no-store"
    assert allowed.headers["x-content-type-options"] == "nosniff"
    assert allowed.headers["x-request-id"] == "req-500-ok"
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert allowed.headers["access-control-allow-credentials"] == "true"
    assert denied.status_code == 500
    assert denied.headers["cache-control"] == "no-store"
    assert denied.headers["x-content-type-options"] == "nosniff"
    assert denied.headers["x-request-id"] == "req-500-bad"
    assert "access-control-allow-origin" not in denied.headers


async def test_an_answer_cut_off_by_an_error_never_looks_complete(
    unit_client: httpx.AsyncClient,
) -> None:
    """Without its last message the server closes the connection, so a browser reports a failed
    download instead of keeping half a file as a good one."""
    transport = unit_client._transport
    assert isinstance(transport, httpx.ASGITransport)
    sent: list[Message] = []

    async def send(message: Message) -> None:
        sent.append(message)

    async def receive() -> Message:
        await asyncio.Event().wait()  # the browser stays
        raise AssertionError

    with pytest.raises(RuntimeError):
        await transport.app(asgi_request("/_test/cut-off"), receive, send)  # type: ignore[arg-type]

    assert [m.get("body") for m in sent[1:]] == [b"first piece"]
    assert all(m["more_body"] for m in sent[1:])


async def test_validation_error_lists_fields(unit_client: httpx.AsyncClient) -> None:
    response = await unit_client.post("/_test/validate", json={"count": "many"})
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "invalid_request"
    assert body["errors"][0]["loc"] == ["body", "count"]


async def test_request_id_is_echoed_and_security_headers_set(
    unit_client: httpx.AsyncClient,
) -> None:
    response = await unit_client.get("/health/live", headers={"X-Request-ID": "abc-123"})
    assert response.status_code == 200
    assert response.headers["X-Request-ID"] == "abc-123"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"


async def test_unsafe_request_id_is_replaced(unit_client: httpx.AsyncClient) -> None:
    response = await unit_client.get("/health/live", headers={"X-Request-ID": "bad id\n<script>"})
    assert response.headers["X-Request-ID"] != "bad id\n<script>"
    assert len(response.headers["X-Request-ID"]) == 32


async def test_readiness_reports_database_down(unit_client: httpx.AsyncClient) -> None:
    response = await unit_client.get("/health/ready")
    assert response.status_code == 503
    assert response.json()["database"] == "down"


async def test_protected_route_without_token_is_401(unit_client: httpx.AsyncClient) -> None:
    response = await unit_client.get("/api/v1/profile")
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == "Bearer"


def test_docs_are_disabled_in_production() -> None:
    app = create_app(
        production_settings(),
        database=Database(UNREACHABLE_DB_URL, use_null_pool=True),
    )
    assert app.openapi_url is None
    assert app.docs_url is None
