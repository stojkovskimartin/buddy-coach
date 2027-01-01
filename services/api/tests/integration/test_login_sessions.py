"""Login sessions under concurrency and across token rotation: ending sessions never misses one
that a login or refresh in flight is just making, and a session keeps its id while its tokens
rotate. Every party has its own PostgreSQL connection (the test database uses no pool)."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import jwt
import pytest
from fastapi import BackgroundTasks, FastAPI
from sqlalchemy import text

from buddy_coach.core.errors import AuthenticationError
from buddy_coach.core.mail import CapturingMailer, Outbox
from buddy_coach.core.security import TokenType, create_token, sha256_hex
from buddy_coach.identity.domain import MfaMethod
from buddy_coach.identity.service import IdentityService
from tests.support import (
    DEFAULT_PASSWORD,
    RecordingEventBus,
    enable_totp,
    last_code,
    register,
    register_and_login,
    totp_code,
)

pytestmark = pytest.mark.integration

EMAIL = "athlete@example.com"
NEW_PASSWORD = "another-battery-staple"
SESSIONS = "/api/v1/users/me/sessions"
WEB = {"Origin": "http://localhost:5173"}

Use = Callable[[IdentityService], Awaitable[Any]]


class InFlight:
    """One identity use case on a connection of its own, stopped just before its commit: its
    rows are written and locked, but nobody else sees them until ``finish``."""

    def __init__(self, app: FastAPI, use: Use) -> None:
        self._app, self._use = app, use
        self._written, self._go = asyncio.Event(), asyncio.Event()

    async def start(self) -> InFlight:
        self._task = asyncio.create_task(self._run())
        written = asyncio.create_task(self._written.wait())
        await asyncio.wait({self._task, written}, timeout=20, return_when="FIRST_COMPLETED")
        assert self._written.is_set(), "the use case ended before its commit"
        return self

    async def _run(self) -> Any:
        async with self._app.state.db.session_factory() as session:
            commit = session.commit

            async def held_commit() -> None:
                self._written.set()
                await self._go.wait()
                await commit()

            session.commit = held_commit
            outbox = Outbox(CapturingMailer(), BackgroundTasks())
            service = IdentityService(
                session, self._app.state.settings, RecordingEventBus(), outbox
            )
            return await self._use(service)

    async def run_now(self) -> Any:
        """Without the stop before the commit."""
        self._go.set()
        return await self._run()

    async def finish(self) -> Any:
        self._go.set()
        return await asyncio.wait_for(self._task, 20)


async def _until_waiting_or_done(app: FastAPI, task: asyncio.Task[Any]) -> None:
    """Until ``task`` is done or a connection waits for a lock."""
    for _ in range(500):
        async with app.state.db.engine.connect() as conn:
            waiting = await conn.scalar(
                text(
                    "SELECT count(*) FROM pg_stat_activity "
                    "WHERE datname = current_database() AND wait_event_type = 'Lock'"
                )
            )
        if waiting or task.done():
            return
        await asyncio.sleep(0.01)
    pytest.fail("the request neither finished nor waited for a lock")


async def _overtake(
    app: FastAPI, first: InFlight, second: Awaitable[httpx.Response]
) -> tuple[Any, httpx.Response]:
    """Send ``second`` while ``first`` is in flight, then let ``first`` commit."""
    task = asyncio.ensure_future(second)
    await _until_waiting_or_done(app, task)
    result = await first.finish()
    return result, await asyncio.wait_for(task, 20)


async def _login(client: httpx.AsyncClient, password: str = DEFAULT_PASSWORD) -> httpx.Response:
    return await client.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})


async def _tokens(client: httpx.AsyncClient) -> dict[str, str]:
    response = await _login(client)
    assert response.status_code == 200, response.text
    tokens: dict[str, str] = response.json()
    return tokens


async def _refresh(client: httpx.AsyncClient, refresh_token: str) -> httpx.Response:
    return await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})


def _bearer(access_token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {access_token}"}


def _sid(access_token: str) -> str:
    return str(jwt.decode(access_token, options={"verify_signature": False})["sid"])


def _sid_of(headers: dict[str, str]) -> uuid.UUID:
    return uuid.UUID(_sid(headers["Authorization"].removeprefix("Bearer ")))


async def _list(client: httpx.AsyncClient, access_token: str) -> list[dict[str, Any]]:
    response = await client.get(SESSIONS, headers=_bearer(access_token))
    assert response.status_code == 200, response.text
    rows: list[dict[str, Any]] = response.json()
    return rows


async def _reset_code(client: httpx.AsyncClient) -> str:
    asked = await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    assert asked.status_code == 202, asked.text
    return last_code(client, EMAIL)


async def _enders(
    client: httpx.AsyncClient, ending: str, mine: dict[str, str], other: dict[str, str]
) -> Callable[[], Awaitable[httpx.Response]]:
    """A request that must end the ``other`` device's session, prepared up to its sending."""
    headers = _bearer(mine["access_token"])
    if ending == "others":
        return lambda: client.delete(SESSIONS, headers=headers)
    if ending == "one":
        sid = _sid(other["access_token"])
        return lambda: client.delete(f"{SESSIONS}/{sid}", headers=headers)
    if ending == "reset":
        body = {"email": EMAIL, "code": await _reset_code(client), "new_password": NEW_PASSWORD}
        return lambda: client.post("/api/v1/auth/password/reset", json=body)
    if ending == "mfa":
        started = await client.post(
            "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
        )
        code = {"code": totp_code(started.json()["secret"])}
        return lambda: client.post("/api/v1/users/me/mfa/totp/confirm", json=code, headers=headers)
    raise AssertionError(ending)


@pytest.mark.parametrize("ending", ["others", "one", "reset", "mfa"])
async def test_ending_sessions_catches_a_refresh_in_flight(
    app: FastAPI, client: httpx.AsyncClient, ending: str
) -> None:
    await register_and_login(client)
    mine, other = await _tokens(client), await _tokens(client)
    end = await _enders(client, ending, mine, other)

    refresh = await InFlight(app, lambda s: s.refresh(other["refresh_token"])).start()
    pair, ended = await _overtake(app, refresh, end())

    assert ended.status_code in (200, 204), ended.text
    assert (await _refresh(client, pair.refresh_token)).status_code == 401
    kept = await _refresh(client, mine["refresh_token"])
    assert kept.status_code == (200 if ending in ("others", "one") else 401)


async def test_theft_ends_a_session_that_is_being_refreshed(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register_and_login(client)
    stolen, other = await _tokens(client), await _tokens(client)
    assert (await _refresh(client, stolen["refresh_token"])).status_code == 200
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '49 hours' "
                "WHERE revoked_reason = 'rotated'"
            )
        )

    refresh = await InFlight(app, lambda s: s.refresh(other["refresh_token"])).start()
    pair, reuse = await _overtake(app, refresh, _refresh(client, stolen["refresh_token"]))

    assert reuse.status_code == 401
    assert (await _refresh(client, pair.refresh_token)).status_code == 401


@pytest.mark.parametrize("ending", ["others", "reset", "mfa"])
async def test_ending_sessions_catches_a_login_in_flight(
    app: FastAPI, client: httpx.AsyncClient, ending: str
) -> None:
    await register_and_login(client)
    mine = await _tokens(client)
    end = await _enders(client, ending, mine, mine)

    login = await InFlight(app, lambda s: s.login(EMAIL, DEFAULT_PASSWORD)).start()
    pair, ended = await _overtake(app, login, end())

    assert ended.status_code in (200, 204), ended.text
    assert (await _refresh(client, pair.refresh_token)).status_code == 401


async def test_a_login_with_the_old_password_during_a_reset_is_refused(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register_and_login(client)
    code = await _reset_code(client)

    reset = await InFlight(app, lambda s: s.reset_password(EMAIL, code, NEW_PASSWORD)).start()
    _, login = await _overtake(app, reset, _login(client))

    assert login.status_code == 401
    assert (await _login(client, NEW_PASSWORD)).status_code == 200


async def test_an_account_is_not_blocked_with_the_old_password_during_a_reset(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    user_id = uuid.UUID((await client.get("/api/v1/users/me", headers=headers)).json()["id"])
    code = await _reset_code(client)

    async def block(service: IdentityService) -> None:
        await service.deactivate(user_id, _sid_of(headers), DEFAULT_PASSWORD)
        await service._session.commit()

    reset = await InFlight(app, lambda s: s.reset_password(EMAIL, code, NEW_PASSWORD)).start()
    blocking = asyncio.create_task(InFlight(app, block).run_now())
    await _until_waiting_or_done(app, blocking)
    await reset.finish()
    with pytest.raises(AuthenticationError):  # the reset ended this session
        await asyncio.wait_for(blocking, 20)
    assert (await _login(client, NEW_PASSWORD)).status_code == 200


async def test_a_login_while_two_step_login_is_turned_on_needs_the_second_factor(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    me = (await client.get("/api/v1/users/me", headers=headers)).json()
    started = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    code = totp_code(started.json()["secret"])

    turning_on = await InFlight(
        app, lambda s: s.confirm_totp(uuid.UUID(me["id"]), _sid_of(headers), code)
    ).start()
    _, login = await _overtake(app, turning_on, _login(client))

    assert login.json()["status"] == "mfa_required"


async def test_a_login_during_account_deletion_gets_no_session(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    user_id = uuid.UUID((await client.get("/api/v1/users/me", headers=headers)).json()["id"])

    async def block(service: IdentityService) -> None:
        await service.deactivate(user_id, _sid_of(headers), DEFAULT_PASSWORD)
        await service._session.commit()  # the privacy module's part

    blocking = await InFlight(app, block).start()
    _, login = await _overtake(app, blocking, _login(client))
    assert login.status_code == 401


async def test_a_sign_up_while_the_address_is_confirmed_does_not_replace_the_password(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register(client, EMAIL)
    code = last_code(client, EMAIL)

    confirm = await InFlight(app, lambda s: s.verify_email(EMAIL, code, DEFAULT_PASSWORD)).start()
    _, signed_up = await _overtake(app, confirm, register(client, EMAIL, NEW_PASSWORD))

    assert signed_up.status_code == 202
    assert (await _login(client, NEW_PASSWORD)).status_code == 401
    assert (await _login(client)).status_code == 200


async def test_second_factor_login_and_turning_it_off_do_not_deadlock(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    secret, recovery_codes = await enable_totp(client, headers)
    step = (await _login(client)).json()["mfa_token"]

    login = await InFlight(
        app, lambda s: s.complete_login(step, MfaMethod.TOTP, totp_code(secret, 1))
    ).start()
    pair, off = await _overtake(
        app,
        login,
        client.post(
            "/api/v1/users/me/mfa/totp/disable",
            json={"password": DEFAULT_PASSWORD, "code": recovery_codes[0]},
            headers=headers,
        ),
    )
    assert off.status_code == 204, off.text
    assert (await _refresh(client, pair.refresh_token)).status_code == 401


async def test_many_devices_at_once_never_deadlock(app: FastAPI, client: httpx.AsyncClient) -> None:
    """Refreshes, logins, logouts and both ways of ending sessions, all together: no answer is a
    server error, and after a last "log out others" only one session is left."""
    await register_and_login(client)
    for _ in range(3):
        async with app.state.db.engine.begin() as conn:  # more logins than the limit allows
            await conn.execute(text("DELETE FROM identity_rate_limits"))
        devices = [await _tokens(client) for _ in range(5)]
        headers = _bearer(devices[0]["access_token"])
        answers = await asyncio.gather(
            *(_refresh(client, d["refresh_token"]) for d in devices),
            *(_refresh(client, d["refresh_token"]) for d in devices),
            client.delete(SESSIONS, headers=headers),
            client.delete(f"{SESSIONS}/{_sid(devices[1]['access_token'])}", headers=headers),
            client.post("/api/v1/auth/logout", json={"refresh_token": devices[2]["refresh_token"]}),
            _login(client),
            client.delete(SESSIONS, headers=headers),
        )
        assert {a.status_code for a in answers} <= {200, 204, 401, 404}

    last = await _tokens(client)
    ended = await client.delete(SESSIONS, headers=_bearer(last["access_token"]))
    assert ended.status_code == 204
    assert [row["is_current"] for row in await _list(client, last["access_token"])] == [True]


async def test_a_second_tabs_refresh_keeps_the_session_current_for_the_first(
    client: httpx.AsyncClient,
) -> None:
    """Tab A's token is from before tab B's refresh: the list still marks this browser, and
    "Log out others" from tab A ends the phone, not the browser itself."""
    await register_and_login(client)
    phone = await _tokens(client)
    body = {"email": EMAIL, "password": DEFAULT_PASSWORD}
    tab_a = (await client.post("/api/v1/auth/web/login", json=body, headers=WEB)).json()
    before = await _list(client, tab_a["access_token"])
    tab_b = await client.post("/api/v1/auth/web/session/refresh", headers=WEB)
    assert tab_b.status_code == 200, tab_b.text

    after = await _list(client, tab_a["access_token"])
    current = [row["id"] for row in after if row["is_current"]]
    assert current == [row["id"] for row in before if row["is_current"]]
    assert len(current) == 1
    assert _sid(tab_b.json()["access_token"]) == _sid(tab_a["access_token"]) == current[0]

    ended = await client.delete(SESSIONS, headers=_bearer(tab_a["access_token"]))
    assert ended.status_code == 204
    again = await client.post("/api/v1/auth/web/session/refresh", headers=WEB)
    assert again.status_code == 200
    assert (await _refresh(client, phone["refresh_token"])).status_code == 401


async def test_parallel_refreshes_and_a_recovery_stay_one_session(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """Two tokens from the 10-second grace are one device in the list, and logging it out ends
    both; so does a token issued for a lost answer (ADR-0031)."""
    await register_and_login(client)
    mine, device = await _tokens(client), await _tokens(client)
    first = (await _refresh(client, device["refresh_token"])).json()
    second = (await _refresh(client, device["refresh_token"])).json()
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_reason = 'rotated'"
            )
        )
    recovered = (await _refresh(client, device["refresh_token"])).json()
    sibling = (await _refresh(client, device["refresh_token"])).json()
    sids = {_sid(t["access_token"]) for t in (device, first, second, recovered, sibling)}
    assert len(sids) == 1
    rows = await _list(client, mine["access_token"])
    assert len(rows) == 3  # the sign-up, this one and the device
    assert len({row["id"] for row in rows}) == 3

    ended = await client.delete(f"{SESSIONS}/{sids.pop()}", headers=_bearer(mine["access_token"]))
    assert ended.status_code == 204
    for token in (recovered, sibling, device):  # ended, not stolen: this session lives on
        assert (await _refresh(client, token["refresh_token"])).status_code == 401
    assert (await _refresh(client, mine["refresh_token"])).status_code == 200


async def test_an_access_token_naming_a_refresh_row_still_means_its_session(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """Access tokens from before session ids name the refresh token's row. Until they expire
    they mark their session, keep it on "Log out others" and can name it to be ended."""
    headers = await register_and_login(client)
    user_id = uuid.UUID((await client.get("/api/v1/users/me", headers=headers)).json()["id"])
    mine, other = await _tokens(client), await _tokens(client)

    async def rotated_row(refresh_token: str) -> tuple[uuid.UUID, str]:
        """The row of the token's successor, and that successor."""
        successor = (await _refresh(client, refresh_token)).json()["refresh_token"]
        jti = jwt.decode(successor, options={"verify_signature": False})["jti"]
        async with app.state.db.engine.connect() as conn:
            row = await conn.scalar(
                text("SELECT id FROM identity_refresh_tokens WHERE jti_hash = :jti"),
                {"jti": sha256_hex(jti)},
            )
        assert isinstance(row, uuid.UUID)
        return row, successor

    my_row, my_refresh = await rotated_row(mine["refresh_token"])
    other_row, other_refresh = await rotated_row(other["refresh_token"])
    assert str(my_row) != _sid(mine["access_token"])
    old_access, _ = create_token(user_id, TokenType.ACCESS, app.state.settings, session_id=my_row)

    rows = await _list(client, old_access)
    assert [r["id"] for r in rows if r["is_current"]] == [_sid(mine["access_token"])]
    ended = await client.delete(f"{SESSIONS}/{other_row}", headers=_bearer(old_access))
    assert ended.status_code == 204
    assert (await _refresh(client, other_refresh)).status_code == 401

    third = await _tokens(client)
    assert (await client.delete(SESSIONS, headers=_bearer(old_access))).status_code == 204
    assert (await _refresh(client, third["refresh_token"])).status_code == 401
    assert (await _refresh(client, my_refresh)).status_code == 200


async def _age_like_migration_0023(app: FastAPI) -> None:
    """Every token was issued ten days ago, but carries the migration's time and kind."""
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET client_kind = 'app', "
                "created_at = now() - interval '4 days', "
                "expires_at = expires_at - interval '10 days'"
            )
        )


async def test_a_session_from_before_the_device_list_shows_its_real_time(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register_and_login(client)
    mine = await _tokens(client)
    await _age_like_migration_0023(app)
    issued = datetime.now(UTC) - timedelta(days=10)

    rows = await _list(client, mine["access_token"])
    assert {row["client_kind"] for row in rows} == {"app"}
    for row in rows:
        shown = datetime.fromisoformat(row["created_at"])
        assert abs(shown - issued) < timedelta(minutes=2)

    # Its next refresh stores a real time; the kind stays unknown.
    fresh = (await _refresh(client, mine["refresh_token"])).json()
    [current] = [r for r in await _list(client, fresh["access_token"]) if r["is_current"]]
    assert current["client_kind"] == "app"
    assert datetime.now(UTC) - datetime.fromisoformat(current["created_at"]) < timedelta(minutes=2)


async def test_a_changed_token_lifetime_does_not_move_a_real_login(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register_and_login(client)
    mine = await _tokens(client)
    app.state.settings.refresh_token_ttl_days = 60
    for row in await _list(client, mine["access_token"]):
        age = datetime.now(UTC) - datetime.fromisoformat(row["created_at"])
        assert age < timedelta(minutes=2)


async def test_the_export_lists_the_login_sessions_without_tokens(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register_and_login(client)
    await register_and_login(client, "other@example.com")
    ended = await _tokens(client)
    await client.post("/api/v1/auth/logout", json={"refresh_token": ended["refresh_token"]})
    web = await client.post(
        "/api/v1/auth/web/login", json={"email": EMAIL, "password": DEFAULT_PASSWORD}, headers=WEB
    )
    assert web.status_code == 200
    mine = await _tokens(client)
    async with app.state.db.engine.begin() as conn:  # logged in two days ago, used now
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET created_at = created_at - interval '2 days' "
                "WHERE id = :id"
            ),
            {"id": uuid.UUID(_sid(mine["access_token"]))},
        )
    mine = (await _refresh(client, mine["refresh_token"])).json()

    export = await client.get("/api/v1/privacy/export", headers=_bearer(mine["access_token"]))
    sessions = export.json()["account"]["sessions"]

    assert len(sessions) == 4  # the sign-up, the ended one, the browser and this one
    assert all(
        set(s) == {"client_kind", "first_used_at", "last_used_at", "expires_at", "ended_at"}
        for s in sessions
    )
    current = sessions[0]
    assert (current["client_kind"], current["ended_at"]) == ("mobile", None)
    used = datetime.fromisoformat(current["last_used_at"])
    assert used - datetime.fromisoformat(current["first_used_at"]) > timedelta(days=1)
    assert [s["client_kind"] for s in sessions].count("web") == 1
    assert len([s for s in sessions if s["ended_at"] is not None]) == 1
    async with app.state.db.engine.connect() as conn:
        hashes = await conn.scalars(text("SELECT jti_hash FROM identity_refresh_tokens"))
        assert not [h for h in hashes if h in export.text]
