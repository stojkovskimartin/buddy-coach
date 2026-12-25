"""Web sessions (ADR-0014): the refresh token in an httpOnly cookie, the access token in the body,
an Origin check on every cookie endpoint, and the phone app's bearer flow unchanged."""

from __future__ import annotations

import asyncio

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.identity.deps import SESSION_COOKIE, SESSION_COOKIE_PATH
from tests.support import DEFAULT_PASSWORD, last_code, register, register_and_login

pytestmark = pytest.mark.integration

EMAIL = "athlete@example.com"
WEB = {"Origin": "http://localhost:5173"}  # the default cors_origins of make_settings
REFRESH = "/api/v1/auth/web/session/refresh"
LOGOUT = "/api/v1/auth/web/session/logout"


async def _web_login(client: httpx.AsyncClient) -> httpx.Response:
    response = await client.post(
        "/api/v1/auth/web/login",
        json={"email": EMAIL, "password": DEFAULT_PASSWORD},
        headers=WEB,
    )
    assert response.status_code == 200, response.text
    return response


def _cookie(response: httpx.Response) -> str:
    """The session cookie's value set by a response."""
    value = response.cookies.get(SESSION_COOKIE)
    assert value, "no session cookie set"
    return value


def _set_cookie(response: httpx.Response) -> str:
    return response.headers["set-cookie"].lower()


async def _refresh_with(client: httpx.AsyncClient, cookie: str) -> httpx.Response:
    """Refresh with an explicit cookie value (the client's own jar is emptied first)."""
    client.cookies.clear()
    return await client.post(REFRESH, headers={**WEB, "Cookie": f"{SESSION_COOKIE}={cookie}"})


async def test_web_login_puts_the_refresh_token_only_into_an_httponly_cookie(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    response = await _web_login(client)

    body = response.json()
    assert set(body) == {"status", "access_token", "token_type", "expires_in"}
    assert body["status"] == "ok"
    header = _set_cookie(response)
    assert header.startswith(f"{SESSION_COOKIE}=")
    assert "httponly" in header
    assert "samesite=strict" in header
    assert f"path={SESSION_COOKIE_PATH}" in header
    me = await client.get(
        "/api/v1/users/me", headers={"Authorization": f"Bearer {body['access_token']}"}
    )
    assert me.status_code == 200


async def test_web_verify_starts_a_cookie_session(client: httpx.AsyncClient) -> None:
    await register(client)
    response = await client.post(
        "/api/v1/auth/web/verify",
        json={"email": EMAIL, "code": last_code(client, EMAIL), "password": DEFAULT_PASSWORD},
        headers=WEB,
    )
    assert response.status_code == 200, response.text
    assert "refresh_token" not in response.json()
    assert _cookie(response)
    assert (await client.post(REFRESH, headers=WEB)).status_code == 200


async def test_refresh_with_the_cookie_rotates_it(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    first = _cookie(await _web_login(client))

    response = await client.post(REFRESH, headers=WEB)

    assert response.status_code == 200, response.text
    assert set(response.json()) == {"access_token", "token_type", "expires_in"}
    assert _cookie(response) != first
    assert (await client.post(REFRESH, headers=WEB)).status_code == 200


def _assert_cleared(response: httpx.Response) -> None:
    """A 401 that also expires the session cookie on its own path."""
    assert response.status_code == 401, response.text
    assert response.json()["code"] == "unauthenticated"
    header = _set_cookie(response)
    assert header.startswith(f'{SESSION_COOKIE}=""')
    assert "max-age=0" in header
    assert f"path={SESSION_COOKIE_PATH}" in header


async def test_refresh_without_a_cookie_is_401_and_clears_it(client: httpx.AsyncClient) -> None:
    _assert_cleared(await client.post(REFRESH, headers=WEB))


async def test_refresh_with_a_revoked_cookie_is_401_and_clears_it(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    cookie = _cookie(await _web_login(client))
    await client.post(LOGOUT, headers=WEB)

    _assert_cleared(await _refresh_with(client, cookie))
    assert SESSION_COOKIE not in client.cookies


async def test_refresh_with_an_expired_cookie_is_401_and_clears_it(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    cookie = _cookie(await _web_login(client))
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE identity_refresh_tokens SET expires_at = now() - interval '1 second'")
        )

    _assert_cleared(await _refresh_with(client, cookie))


async def test_refresh_with_a_reused_cookie_is_401_and_clears_it(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    old = _cookie(await _web_login(client))
    assert (await client.post(REFRESH, headers=WEB)).status_code == 200
    assert (await client.post(REFRESH, headers=WEB)).status_code == 200
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_at IS NOT NULL"
            )
        )

    _assert_cleared(await _refresh_with(client, old))


async def test_a_new_web_login_revokes_the_browsers_previous_session(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    old = _cookie(await _web_login(client))
    assert client.cookies.get(SESSION_COOKIE) == old  # the browser sends it to the login

    new = _cookie(await _web_login(client))

    assert new != old
    assert (await _refresh_with(client, new)).status_code == 200
    assert (await _refresh_with(client, old)).status_code == 401


async def test_a_web_verify_revokes_the_browsers_previous_session(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    old = _cookie(await _web_login(client))
    other = "second@example.com"
    await register(client, other)

    verified = await client.post(
        "/api/v1/auth/web/verify",
        json={"email": other, "code": last_code(client, other), "password": DEFAULT_PASSWORD},
        headers=WEB,
    )

    assert verified.status_code == 200, verified.text
    assert _cookie(verified) != old
    assert (await _refresh_with(client, old)).status_code == 401


async def test_a_web_login_ignores_an_invalid_previous_cookie(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    client.cookies.set(SESSION_COOKIE, "not-a-token", path=SESSION_COOKIE_PATH)

    response = await _web_login(client)

    assert (await _refresh_with(client, _cookie(response))).status_code == 200


async def test_parallel_refreshes_from_two_tabs_are_not_treated_as_theft(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    cookie = _cookie(await _web_login(client))
    client.cookies.clear()
    headers = {**WEB, "Cookie": f"{SESSION_COOKIE}={cookie}"}

    first, second = await asyncio.gather(
        client.post(REFRESH, headers=headers), client.post(REFRESH, headers=headers)
    )

    assert first.status_code == second.status_code == 200
    for response in (first, second):
        assert (await _refresh_with(client, _cookie(response))).status_code == 200


async def test_reusing_an_old_cookie_after_the_grace_window_ends_every_session(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    old = _cookie(await _web_login(client))
    assert (await client.post(REFRESH, headers=WEB)).status_code == 200
    current = _cookie(await client.post(REFRESH, headers=WEB))
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_at IS NOT NULL"
            )
        )

    assert (await _refresh_with(client, old)).status_code == 401
    assert (await _refresh_with(client, current)).status_code == 401


async def test_parallel_recovery_from_two_tabs_past_grace_succeeds_for_both(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    old = _cookie(await _web_login(client))
    lost = _cookie(await client.post(REFRESH, headers=WEB))
    client.cookies.clear()
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_reason = 'rotated'"
            )
        )
    headers = {**WEB, "Cookie": f"{SESSION_COOKIE}={old}"}

    first, second = await asyncio.gather(
        client.post(REFRESH, headers=headers), client.post(REFRESH, headers=headers)
    )

    assert first.status_code == second.status_code == 200
    for response in (first, second):
        assert (await _refresh_with(client, _cookie(response))).status_code == 200
    assert (await _refresh_with(client, lost)).status_code == 401


@pytest.mark.parametrize("origin", [None, "https://evil.example", "null"])
async def test_cookie_endpoints_refuse_a_foreign_or_missing_origin(
    client: httpx.AsyncClient, origin: str | None
) -> None:
    await register_and_login(client)
    await _web_login(client)
    headers = {"Origin": origin} if origin else {}

    for path in (REFRESH, LOGOUT):
        refused = await client.post(path, headers=headers)
        assert refused.status_code == 403, path
        assert refused.json()["code"] == "origin_not_allowed"
        assert "set-cookie" not in refused.headers
    login = await client.post(
        "/api/v1/auth/web/login",
        json={"email": EMAIL, "password": DEFAULT_PASSWORD},
        headers=headers,
    )
    assert login.status_code == 403
    # Nothing was rotated or revoked: the session still works from the web app.
    assert (await client.post(REFRESH, headers=WEB)).status_code == 200


async def test_logout_revokes_the_session_and_clears_the_cookie(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    cookie = _cookie(await _web_login(client))

    response = await client.post(LOGOUT, headers=WEB)

    assert response.status_code == 204
    header = _set_cookie(response)
    assert header.startswith(f'{SESSION_COOKIE}=""')
    assert "max-age=0" in header
    assert f"path={SESSION_COOKIE_PATH}" in header
    assert SESSION_COOKIE not in client.cookies
    assert (await _refresh_with(client, cookie)).status_code == 401


async def test_logout_without_a_cookie_still_clears_it(client: httpx.AsyncClient) -> None:
    response = await client.post(LOGOUT, headers=WEB)
    assert response.status_code == 204
    assert "max-age=0" in _set_cookie(response)


async def test_password_reset_ends_the_web_session_and_clears_the_cookie(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    cookie = _cookie(await _web_login(client))
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})

    reset = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": last_code(client, EMAIL), "new_password": "a-new-password-1"},
    )

    assert reset.status_code == 200
    assert "max-age=0" in _set_cookie(reset)
    assert (await _refresh_with(client, cookie)).status_code == 401


async def test_account_deletion_clears_the_cookie(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    login = await _web_login(client)
    cookie = _cookie(login)
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    response = await client.post(
        "/api/v1/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )

    assert response.status_code == 204, response.text
    assert "max-age=0" in _set_cookie(response)
    assert (await _refresh_with(client, cookie)).status_code == 401


async def test_phone_app_bearer_flow_is_unchanged_and_sets_no_cookie(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    login = await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": DEFAULT_PASSWORD}
    )
    assert login.status_code == 200
    assert "set-cookie" not in login.headers
    pair = login.json()
    assert set(pair) == {"status", "access_token", "refresh_token", "token_type", "expires_in"}

    rotated = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": pair["refresh_token"]}
    )
    assert rotated.status_code == 200
    assert "set-cookie" not in rotated.headers
    logout = await client.post(
        "/api/v1/auth/logout", json={"refresh_token": rotated.json()["refresh_token"]}
    )
    assert logout.status_code == 204
    assert "set-cookie" not in logout.headers


async def test_a_mobile_refresh_token_is_no_web_session_without_the_cookie(
    client: httpx.AsyncClient,
) -> None:
    """The web endpoints read only the cookie: a token sent in a body or header is ignored."""
    await register_and_login(client)
    pair = (
        await client.post("/api/v1/auth/login", json={"email": EMAIL, "password": DEFAULT_PASSWORD})
    ).json()
    response = await client.post(
        REFRESH,
        json={"refresh_token": pair["refresh_token"]},
        headers={**WEB, "Authorization": f"Bearer {pair['refresh_token']}"},
    )
    assert response.status_code == 401
