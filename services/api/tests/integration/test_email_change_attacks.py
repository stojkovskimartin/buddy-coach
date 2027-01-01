"""What someone with the password, or only the address, can try against a change of the address
(ADR-0037): blocking the undo, leaving a way back in, and confirming from an ended session."""

from __future__ import annotations

import asyncio
import re
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core import clock
from buddy_coach.maintenance import purge_attempts
from tests.integration.test_email_change_api import (
    BACKUP,
    NEW,
    NEW_PASSWORD,
    OLD,
    _ask,
    _backup,
    _bodies,
    _change,
    _confirm,
    _confirmed_backup,
    _login,
    _me,
    _sql,
)
from tests.integration.test_login_sessions import _sid
from tests.support import (
    DEFAULT_PASSWORD,
    enable_totp,
    last_code,
    register_and_login,
    totp_code,
)

pytestmark = pytest.mark.integration

RESET = "/api/v1/auth/password/reset"
MFA = "/api/v1/auth/mfa"
SESSIONS = "/api/v1/users/me/sessions"


def _bearer(tokens: dict[str, Any]) -> dict[str, str]:
    return {"Authorization": f"Bearer {tokens['access_token']}"}


def _undo_code(client: httpx.AsyncClient) -> str:
    """The long code in the newest mail to the previous address."""
    match = re.search(r"\b[a-z2-7]{5}-[a-z2-7]{5}\b", _bodies(client, OLD)[-1])
    assert match, "the newest mail has no undo code"
    return match.group()


async def _reset(client: httpx.AsyncClient, email: str, code: str) -> httpx.Response:
    return await client.post(
        RESET, json={"email": email, "code": code, "new_password": NEW_PASSWORD}
    )


# --- 1. blocking the undo -----------------------------------------------------------------------


async def test_junk_resets_and_requests_cannot_block_the_undo(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """A stranger uses up every limit of the previous address, for resets and for new mails; the
    code in the notice still works."""
    await _change(client, await register_and_login(client))
    code = _undo_code(client)
    for _ in range(25):
        await _reset(client, OLD, "000000")
    for _ in range(6):
        asked = await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
    assert asked.status_code == 429
    assert (await _reset(client, OLD, "000000")).status_code == 429

    undone = await _reset(client, OLD, code)

    assert (undone.status_code, undone.json()) == (200, {"status": "ok"})
    assert (await _login(client, OLD, NEW_PASSWORD)).json()["status"] == "ok"
    assert (await _reset(client, OLD, code)).status_code == 400  # it worked once


async def test_wrong_long_codes_never_burn_the_right_one_and_tell_nothing(
    client: httpx.AsyncClient,
) -> None:
    await _change(client, await register_and_login(client))
    code = _undo_code(client)
    await register_and_login(client, "known@example.com")
    answers = [
        await _reset(client, email, "aaaaa-aaaaa")
        for email in (OLD, NEW, "known@example.com", "nobody@example.com")
        for _ in range(6)
    ]
    assert {a.status_code for a in answers} == {400}
    assert len({a.text for a in answers}) == 1
    assert (await _reset(client, NEW, code)).status_code == 400  # only with the previous address
    typed = f" {code.upper().replace('-', ' ')} "
    assert (await _reset(client, OLD, typed)).status_code == 200


async def test_long_codes_still_count_per_ip_address(client: httpx.AsyncClient) -> None:
    answers = [await _reset(client, f"{i}@example.com", "aaaaa-aaaaa") for i in range(31)]
    assert [a.status_code for a in answers] == [400] * 30 + [429]


async def test_the_code_is_only_in_the_previous_inbox_and_the_same_when_sent_again(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)
    await _change(client, headers)
    code = _undo_code(client)
    assert "was changed from" in _bodies(client, BACKUP)[-1]
    for inbox in (BACKUP, NEW):
        assert code not in "".join(_bodies(client, inbox))
    await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
    assert _undo_code(client) == code  # asking again cannot make the first mail worthless
    async with app.state.db.engine.connect() as conn:
        stored = await conn.scalar(
            text("SELECT row_to_json(c)::text FROM identity_email_changes c")
        )
    assert code not in str(stored)


async def test_wrong_second_factors_at_the_login_cannot_block_the_undo(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """Whoever moved the account knows the password: wrong codes at the login use up that limit,
    not the one of the undo."""
    headers = await register_and_login(client)
    secret, codes = await enable_totp(client, headers)
    await _sql(app, "UPDATE identity_totp SET confirmed_at = now() - interval '9 days'")
    challenge = (await _login(client, OLD)).json()["mfa_token"]
    tokens = await client.post(
        MFA, json={"mfa_token": challenge, "method": "recovery_code", "code": codes[0]}
    )
    await _change(client, _bearer(tokens.json()), code=totp_code(secret, 1))
    code = _undo_code(client)
    for _ in range(3):
        challenge = (await _login(client, NEW)).json()["mfa_token"]
        for _ in range(5):
            last = await client.post(
                MFA, json={"mfa_token": challenge, "method": "totp", "code": "000000"}
            )
    assert last.status_code == 429

    step = (await _reset(client, OLD, code)).json()
    assert step["status"] == "mfa_required"
    done = await client.post(
        f"{RESET}/mfa",
        json={"mfa_token": step["mfa_token"], "method": "recovery_code", "code": codes[1]},
    )
    assert done.status_code == 200, done.text


# --- 2. a way back in ---------------------------------------------------------------------------


async def test_a_backup_address_confirmed_just_before_the_change_goes_with_the_undo(
    client: httpx.AsyncClient,
) -> None:
    thief = await register_and_login(client)
    await _confirmed_backup(client, thief, "thief.backup@example.net")
    await _change(client, thief)

    assert (await _reset(client, OLD, _undo_code(client))).status_code == 200

    owner = _bearer((await _login(client, OLD, NEW_PASSWORD)).json())
    assert await _backup(client, owner) is None
    sent = len(_bodies(client, "thief.backup@example.net"))
    await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
    assert len(_bodies(client, "thief.backup@example.net")) == sent


async def test_the_undone_notice_names_the_backup_address_that_is_left(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)
    await _sql(
        app,
        "UPDATE identity_backup_emails SET created_at = now() - interval '8 days', "
        "verified_at = now() - interval '8 days'",
    )
    await _change(client, headers)
    assert (await _reset(client, OLD, _undo_code(client))).status_code == 200
    assert "a***@example.net" in _bodies(client, OLD)[-1]
    assert "was undone" in _bodies(client, BACKUP)[-1]
    assert "a***@example.net" not in _bodies(client, NEW)[-1]  # not for the other side


# --- 3. an ended session ------------------------------------------------------------------------


@pytest.mark.parametrize("ending", ["two_step", "others", "one", "reset"])
async def test_an_ended_session_cannot_confirm_a_change(
    client: httpx.AsyncClient, ending: str
) -> None:
    await register_and_login(client)
    thief, owner = (await _login(client, OLD)).json(), (await _login(client, OLD)).json()
    assert (await _ask(client, _bearer(thief))).status_code == 202
    code = last_code(client, NEW)
    if ending == "two_step":
        await enable_totp(client, _bearer(owner))
    elif ending == "others":
        await client.delete(SESSIONS, headers=_bearer(owner))
    elif ending == "one":
        sid = _sid(thief["access_token"])
        await client.delete(f"{SESSIONS}/{sid}", headers=_bearer(owner))
    else:
        await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
        await _reset(client, OLD, last_code(client, OLD))

    refused = await _confirm(client, _bearer(thief), code)

    assert (refused.status_code, refused.json()["code"]) == (401, "unauthenticated")
    me = await _me(client, _bearer(owner))
    assert (me["email"], me["email_change"]) == (OLD, None)
    if ending in ("others", "one"):  # a new login with the password cannot go on with it either
        again = _bearer((await _login(client, OLD)).json())
        assert (await _confirm(client, again, code)).status_code == 400


async def test_an_ended_session_cannot_confirm_a_backup_address_turn_on_2fa_or_delete(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    thief, owner = (await _login(client, OLD)).json(), (await _login(client, OLD)).json()
    headers = _bearer(thief)
    password = {"password": DEFAULT_PASSWORD}
    await client.put(
        "/api/v1/users/me/backup-email", json={"email": BACKUP, **password}, headers=headers
    )
    secret = (
        await client.post("/api/v1/users/me/mfa/totp", json=password, headers=headers)
    ).json()["secret"]
    await client.delete(SESSIONS, headers=_bearer(owner))

    answers = [
        await client.post(path, json=body, headers=headers)
        for path, body in [
            ("/api/v1/users/me/backup-email/verify", {"code": last_code(client, BACKUP)}),
            ("/api/v1/users/me/mfa/totp/confirm", {"code": totp_code(secret)}),
            ("/api/v1/account/delete", password),
        ]
    ]

    assert [a.status_code for a in answers] == [401, 401, 401]
    status = (await client.get("/api/v1/users/me/mfa", headers=_bearer(owner))).json()
    assert status["totp"] is False
    assert status["backup_email"]["verified"] is False


# --- 4. the clean-up ----------------------------------------------------------------------------


async def test_the_clean_up_holds_no_change_while_it_waits_for_a_code(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """A request holds an expired code; the clean-up waits for it and must not keep the change of
    address locked meanwhile, or the two could wait for each other."""
    await _ask(client, await register_and_login(client))
    await _sql(app, "UPDATE identity_email_changes SET requested_at = now() - interval '3 days'")
    await _sql(app, "UPDATE identity_email_codes SET expires_at = now() - interval '2 days'")
    async with app.state.db.engine.connect() as request, app.state.db.engine.connect() as other:
        await request.execute(text("SELECT id FROM identity_email_codes FOR UPDATE"))
        cleaning = asyncio.create_task(
            purge_attempts(app.state.settings, app.state.db, clock.utcnow)
        )
        try:
            for _ in range(500):
                waiting = await other.scalar(
                    text(
                        "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' "
                        "AND datname = current_database()"
                    )
                )
                await other.rollback()
                if waiting:
                    break
                await asyncio.sleep(0.01)
            assert waiting
            await other.execute(text("SELECT 1 FROM identity_email_changes FOR UPDATE NOWAIT"))
        finally:
            await other.rollback()
            await request.rollback()
            await asyncio.wait_for(cleaning, 20)
