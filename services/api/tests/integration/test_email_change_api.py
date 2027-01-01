"""Changing the account's address (ADR-0037): asked for with the password (and the second factor),
confirmed with the code sent to the new address; an address in use answers the same; both old
inboxes are told; for 7 days a reset with the previous address undoes it; and everything that can
happen in between, on connections of its own where the order matters."""

from __future__ import annotations

import asyncio
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core import clock
from buddy_coach.core.errors import AuthenticationError
from buddy_coach.maintenance import purge_attempts, purge_unverified_accounts
from tests.integration.test_login_sessions import (
    InFlight,
    _overtake,
    _sid_of,
    _until_waiting_or_done,
)
from tests.support import (
    DEFAULT_PASSWORD,
    enable_totp,
    last_code,
    mailbox,
    register,
    register_and_login,
    totp_code,
)

pytestmark = pytest.mark.integration

OLD = "athlete@example.com"
NEW = "athlete.new@example.org"
BACKUP = "athlete.backup@example.net"
NEW_PASSWORD = "a-brand-new-password"
EMAIL_PATH = "/api/v1/users/me/email"
VERIFY_PATH = f"{EMAIL_PATH}/verify"


class FrozenClock:
    """The identity module's clock, set by the test."""

    def __init__(self, at: datetime) -> None:
        self.at = at

    def __call__(self) -> datetime:
        return self.at


@pytest.fixture
def frozen(monkeypatch: pytest.MonkeyPatch) -> FrozenClock:
    """Freeze the identity module's clock at the real current time; tests move it."""
    frozen = FrozenClock(datetime.now(UTC))
    monkeypatch.setattr(clock, "utcnow", frozen)
    return frozen


async def _ask(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    email: str = NEW,
    password: str = DEFAULT_PASSWORD,
    code: str | None = None,
) -> httpx.Response:
    body = {"email": email, "password": password, **({"code": code} if code else {})}
    return await client.put(EMAIL_PATH, json=body, headers=headers)


async def _confirm(client: httpx.AsyncClient, headers: dict[str, str], code: str) -> httpx.Response:
    return await client.post(VERIFY_PATH, json={"code": code}, headers=headers)


async def _change(
    client: httpx.AsyncClient, headers: dict[str, str], email: str = NEW, code: str | None = None
) -> None:
    asked = await _ask(client, headers, email, code=code)
    assert asked.status_code == 202, asked.text
    done = await _confirm(client, headers, last_code(client, email))
    assert done.status_code == 204, done.text


async def _login(
    client: httpx.AsyncClient, email: str, password: str = DEFAULT_PASSWORD
) -> httpx.Response:
    return await client.post("/api/v1/auth/login", json={"email": email, "password": password})


async def _refresh(client: httpx.AsyncClient, token: str) -> int:
    answer = await client.post("/api/v1/auth/refresh", json={"refresh_token": token})
    return answer.status_code


async def _two_step(
    client: httpx.AsyncClient, headers: dict[str, str]
) -> tuple[dict[str, str], str, list[str]]:
    """Turn two-step login on, which ends every session, and log in again with a recovery code;
    returns the new headers, the secret and the unused codes."""
    secret, codes = await enable_totp(client, headers)
    email = (await _me(client, headers))["email"]
    tokens = await client.post(
        "/api/v1/auth/mfa",
        json={
            "mfa_token": (await _login(client, email)).json()["mfa_token"],
            "method": "recovery_code",
            "code": codes[0],
        },
    )
    assert tokens.status_code == 200, tokens.text
    return {"Authorization": f"Bearer {tokens.json()['access_token']}"}, secret, codes[1:]


def _reset_code(client: httpx.AsyncClient, email: str) -> str:
    """The code in the newest mail: six digits, or the long one that undoes a change."""
    match = re.search(r"\b(\d{6}|[a-z2-7]{5}-[a-z2-7]{5})\b", _bodies(client, email)[-1])
    assert match, "the newest mail has no code"
    return match.group()


async def _reset(client: httpx.AsyncClient, email: str, code: str | None = None) -> httpx.Response:
    """A password reset with the code mailed to ``email`` (asked for here unless given)."""
    if code is None:
        asked = await client.post("/api/v1/auth/password/forgot", json={"email": email})
        assert asked.status_code == 202
        code = _reset_code(client, email)
    return await client.post(
        "/api/v1/auth/password/reset",
        json={"email": email, "code": code, "new_password": NEW_PASSWORD},
    )


async def _me(client: httpx.AsyncClient, headers: dict[str, str]) -> dict[str, Any]:
    body: dict[str, Any] = (await client.get("/api/v1/users/me", headers=headers)).json()
    return body


async def _user_id(client: httpx.AsyncClient, headers: dict[str, str]) -> uuid.UUID:
    return uuid.UUID((await _me(client, headers))["id"])


async def _confirmed_backup(
    client: httpx.AsyncClient, headers: dict[str, str], email: str = BACKUP
) -> None:
    await client.put(
        "/api/v1/users/me/backup-email",
        json={"email": email, "password": DEFAULT_PASSWORD},
        headers=headers,
    )
    verified = await client.post(
        "/api/v1/users/me/backup-email/verify",
        json={"code": last_code(client, email)},
        headers=headers,
    )
    assert verified.status_code == 204, verified.text


async def _backup(client: httpx.AsyncClient, headers: dict[str, str]) -> Any:
    return (await client.get("/api/v1/users/me/mfa", headers=headers)).json()["backup_email"]


async def _sql(app: FastAPI, statement: str, **values: Any) -> None:
    async with app.state.db.engine.begin() as conn:
        await conn.execute(text(statement), values)


def _bodies(client: httpx.AsyncClient, to: str) -> list[str]:
    return [m.body for m in mailbox(client).to(to)]


# --- asking and confirming ----------------------------------------------------------------------


async def test_the_address_changes_only_with_the_code_sent_to_the_new_one(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)

    asked = await _ask(client, headers, "  Athlete.New@Example.org ")

    assert (asked.status_code, asked.json()) == (202, {"status": "check_email"})
    code = last_code(client, NEW)
    for inbox in (OLD, BACKUP):
        notice = _bodies(client, inbox)[-1]
        assert "asked to change the e-mail address" in notice
        assert "a***@example.org" in notice
        assert code not in notice
    me = await _me(client, headers)
    assert me["email"] == OLD
    assert me["email_change"] == {"new_address": "a***@example.org", "undo_until": None}
    assert (await _login(client, NEW)).status_code == 401
    assert (await _login(client, OLD)).status_code == 200

    done = await _confirm(client, headers, code)

    assert done.status_code == 204
    me = await _me(client, headers)
    assert me["email"] == NEW
    assert me["email_change"]["undo_until"] is not None
    assert (await _login(client, NEW)).status_code == 200
    assert (await _login(client, OLD)).status_code == 401
    for inbox in (OLD, BACKUP):
        assert "was changed from a***@example.com to a***@example.org" in _bodies(client, inbox)[-1]
    assert len(_bodies(client, NEW)) == 1  # the code only
    assert (await _confirm(client, headers, code)).status_code == 400  # used up


async def test_asking_needs_a_session_the_password_and_with_2fa_a_code(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    stranger = await client.put(EMAIL_PATH, json={"email": NEW, "password": DEFAULT_PASSWORD})
    assert stranger.status_code == 401
    wrong = await _ask(client, headers, password="not-the-password")
    assert (wrong.status_code, wrong.json()["code"]) == (403, "invalid_password")
    headers, secret, _ = await _two_step(client, headers)

    without = await _ask(client, headers)
    wrong_code = await _ask(client, headers, code="000000")
    assert [r.json()["code"] for r in (without, wrong_code)] == ["invalid_code"] * 2
    assert not _bodies(client, NEW)
    assert (await _me(client, headers))["email_change"] is None

    await _change(client, headers, code=totp_code(secret, 1))
    assert (await _login(client, NEW)).json()["status"] == "mfa_required"


async def test_the_same_address_is_refused(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    same = await _ask(client, headers, " ATHLETE@example.com")
    assert (same.status_code, same.json()["code"]) == (422, "email_same")


@pytest.mark.parametrize("state", ["confirmed", "signing_up", "reserved"])
async def test_an_address_in_use_gets_the_same_answer_and_only_its_inbox_tells(
    app: FastAPI, client: httpx.AsyncClient, state: str
) -> None:
    if state == "signing_up":
        await register(client, NEW)
    else:
        other = await register_and_login(client, NEW)
        if state == "reserved":
            await _change(client, other, "other.new@example.org")
    headers = await register_and_login(client)
    before = len(_bodies(client, NEW))

    asked = await _ask(client, headers)
    free = await _ask(client, await register_and_login(client, "third@example.com"), "free@x.org")

    assert (asked.status_code, asked.json()) == (free.status_code, free.json())
    assert (await _me(client, headers))["email_change"]["new_address"] == "a***@example.org"
    [mail] = _bodies(client, NEW)[before:]
    assert "That is not possible" in mail
    assert not any(c.isdigit() for c in mail)
    refused = await _confirm(client, headers, "123456")
    assert (refused.status_code, refused.json()["code"]) == (400, "invalid_code")
    assert (await _me(client, headers))["email"] == OLD


async def test_a_sign_up_in_between_wins_and_is_not_revealed(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """Someone signs up with the new address before its code is entered. Once the clean-up removed
    that sign-up, asking again works."""
    headers = await register_and_login(client)
    await _ask(client, headers)
    code = last_code(client, NEW)
    await register(client, NEW)

    refused = await _confirm(client, headers, code)

    assert (refused.status_code, refused.json()["code"]) == (400, "invalid_code")
    await _ask(client, headers)
    assert "That is not possible" in _bodies(client, NEW)[-1]
    assert (await _login(client, OLD)).status_code == 200
    await _sql(
        app,
        "UPDATE identity_users SET created_at = now() - interval '8 days' WHERE email = :e",
        e=NEW,
    )
    assert await purge_unverified_accounts(app.state.settings, app.state.db, clock.utcnow) == 1
    await _change(client, headers)


async def test_a_wrong_code_counts_and_the_fifth_burns_it(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    await _ask(client, headers)
    code = last_code(client, NEW)
    wrong = f"{(int(code) + 1) % 10**6:06d}"
    for _ in range(4):
        assert (await _confirm(client, headers, wrong)).status_code == 400
    limited = await _confirm(client, headers, code)
    assert (limited.status_code, limited.json()["code"]) == (429, "too_many_attempts")
    await _sql(app, "DELETE FROM identity_rate_limits")

    assert (await _confirm(client, headers, wrong)).status_code == 400
    assert (await _confirm(client, headers, code)).status_code == 400
    assert (await _me(client, headers))["email"] == OLD


async def test_an_expired_code_is_refused(client: httpx.AsyncClient, frozen: FrozenClock) -> None:
    headers = await register_and_login(client)
    await _ask(client, headers)
    frozen.at += timedelta(minutes=15)
    assert (await _confirm(client, headers, last_code(client, NEW))).status_code == 400


async def test_the_code_is_stored_hashed_and_another_account_cannot_use_it(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    other = await register_and_login(client, "other@example.com")
    await _ask(client, headers)
    await _ask(client, other, "other.new@example.org")
    code = last_code(client, NEW)
    async with app.state.db.engine.connect() as conn:
        hmacs = (await conn.scalars(text("SELECT code_hmac FROM identity_email_codes"))).all()
    assert hmacs
    assert code not in hmacs
    assert (await _confirm(client, other, code)).status_code == 400
    assert (await _confirm(client, headers, code)).status_code == 204


async def test_the_backup_address_can_become_the_address(client: httpx.AsyncClient) -> None:
    """Then it is no second address any more and goes, also while it is the one being told."""
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)

    await _change(client, headers, BACKUP)

    assert await _backup(client, headers) is None
    assert "was changed from" not in _bodies(client, BACKUP)[-1]
    assert "was changed from" in _bodies(client, OLD)[-1]


# --- sessions, resets, recoveries and two-step login --------------------------------------------


async def test_every_other_session_ends_and_this_one_stays(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    mine, other = (await _login(client, OLD)).json(), (await _login(client, OLD)).json()

    await _change(client, {"Authorization": f"Bearer {mine['access_token']}"})

    assert await _refresh(client, other["refresh_token"]) == 401
    assert await _refresh(client, mine["refresh_token"]) == 200


async def test_a_reset_stops_a_waiting_change(client: httpx.AsyncClient) -> None:
    """What the notice advises: the new password ends the change somebody else asked for."""
    headers = await register_and_login(client)
    await _ask(client, headers)
    code = last_code(client, NEW)

    assert (await _reset(client, OLD)).status_code == 200

    assert (await _confirm(client, headers, code)).status_code == 401  # the session ended
    login = (await _login(client, OLD, NEW_PASSWORD)).json()
    headers = {"Authorization": f"Bearer {login['access_token']}"}
    assert (await _me(client, headers))["email_change"] is None
    assert (await _confirm(client, headers, code)).status_code == 400


async def test_reset_codes_from_before_the_change_stop_working(client: httpx.AsyncClient) -> None:
    """A reset code in the previous inbox or the backup one must not open the account at its new
    address."""
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)
    await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
    codes = [last_code(client, OLD), last_code(client, BACKUP)]

    await _change(client, headers)

    for code in codes:
        assert (await _reset(client, NEW, code)).status_code == 400
        assert (await _reset(client, OLD, code)).status_code == 400
    assert (await _reset(client, NEW)).status_code == 200


async def test_a_waiting_reset_step_and_an_open_recovery_end(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    headers, secret, codes = await _two_step(client, headers)
    await _sql(app, "UPDATE identity_totp SET confirmed_at = now() - interval '9 days'")
    asked = await _ask(client, headers, code=totp_code(secret, 1))
    assert asked.status_code == 202
    step = (await _reset(client, OLD)).json()["mfa_token"]
    login = (await _login(client, OLD)).json()["mfa_token"]
    started = await client.post("/api/v1/auth/mfa/recovery", json={"mfa_token": login})
    assert started.status_code == 202

    done = await _confirm(client, headers, last_code(client, NEW))

    assert done.status_code == 204
    status = (await client.get("/api/v1/users/me/mfa", headers=headers)).json()
    assert status["recovery"] is None
    late = await client.post(
        "/api/v1/auth/password/reset/mfa",
        json={"mfa_token": step, "method": "recovery_code", "code": codes[0]},
    )
    assert late.json()["code"] == "mfa_expired"


# --- undoing it with the previous address -------------------------------------------------------


async def test_the_previous_address_takes_the_account_back(client: httpx.AsyncClient) -> None:
    """Someone with an open session and the password moved the account to their own address, added
    a backup address and turned two-step login on: the owner's inbox undoes all of it."""
    thief = await register_and_login(client)
    await _change(client, thief)
    await _confirmed_backup(client, thief, "thief.backup@example.net")
    await enable_totp(client, thief)
    tokens = (await _login(client, NEW)).json()
    assert tokens["status"] == "mfa_required"

    undone = await _reset(client, OLD)

    assert (undone.status_code, undone.json()["status"]) == (200, "ok")
    assert (await _login(client, NEW, NEW_PASSWORD)).status_code == 401
    assert (await _login(client, OLD)).status_code == 401
    owner = await _login(client, OLD, NEW_PASSWORD)
    assert owner.json()["status"] == "ok"
    headers = {"Authorization": f"Bearer {owner.json()['access_token']}"}
    assert (await _me(client, headers))["email_change"] is None
    assert await _backup(client, headers) is None
    assert any("was undone" in body for body in _bodies(client, OLD))
    assert "was undone" in _bodies(client, NEW)[-1]
    sent = len(_bodies(client, NEW))
    await client.post("/api/v1/auth/password/forgot", json={"email": NEW})
    assert len(_bodies(client, NEW)) == sent


async def test_a_backup_address_from_long_before_the_change_stays(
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
    assert (await _reset(client, OLD)).status_code == 200
    assert (await _backup(client, headers))["verified"] is True
    assert "was undone" in _bodies(client, BACKUP)[-1]


async def test_undoing_needs_the_second_factor_that_was_on_before_the_change(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    headers, secret, codes = await _two_step(client, headers)
    await _sql(app, "UPDATE identity_totp SET confirmed_at = now() - interval '9 days'")
    await _change(client, headers, code=totp_code(secret, 1))

    step = (await _reset(client, OLD)).json()

    assert step["status"] == "mfa_required"
    assert (await _me(client, headers))["email"] == NEW
    no_recovery = await client.post(
        "/api/v1/auth/mfa/recovery", json={"mfa_token": step["mfa_token"]}
    )
    assert no_recovery.json()["code"] == "recovery_needs_account_address"
    done = await client.post(
        "/api/v1/auth/password/reset/mfa",
        json={"mfa_token": step["mfa_token"], "method": "recovery_code", "code": codes[0]},
    )
    assert done.status_code == 200, done.text
    assert (await _login(client, OLD, NEW_PASSWORD)).json()["status"] == "mfa_required"
    assert "was undone" in "".join(_bodies(client, OLD))


async def test_two_step_login_turned_on_just_before_the_change_does_not_lock_the_owner_out(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """Judged at the time of the change, not of the undo (then it is more than 7 days old)."""
    thief = await register_and_login(client)
    thief, secret, _ = await _two_step(client, thief)
    await _change(client, thief, code=totp_code(secret, 1))
    await _sql(
        app,
        "UPDATE identity_email_changes SET requested_at = requested_at - interval '6 days', "
        "changed_at = changed_at - interval '6 days'",
    )
    await _sql(app, "UPDATE identity_totp SET confirmed_at = now() - interval '8 days'")
    assert (await _reset(client, OLD)).json()["status"] == "ok"


async def test_after_seven_days_the_previous_address_is_free(
    app: FastAPI, client: httpx.AsyncClient, frozen: FrozenClock
) -> None:
    headers = await register_and_login(client)
    await _change(client, headers)
    await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
    early = _reset_code(client, OLD)
    again = await _ask(client, headers, "third@example.org")
    assert (again.status_code, again.json()["code"]) == (409, "email_changed_recently")
    sent = len(_bodies(client, OLD))
    await register(client, OLD)  # reserved: a mail says until when, no account
    assert "stays reserved" in _bodies(client, OLD)[sent]
    assert (await _login(client, OLD)).status_code == 401

    frozen.at += timedelta(days=7)

    assert (await _reset(client, OLD, early)).status_code == 400
    sent = len(_bodies(client, OLD))
    await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
    assert len(_bodies(client, OLD)) == sent
    await register(client, OLD)
    assert "confirm your e-mail address" in _bodies(client, OLD)[-1]


async def test_the_undo_step_ends_with_the_window(app: FastAPI, client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    headers, secret, codes = await _two_step(client, headers)
    await _sql(app, "UPDATE identity_totp SET confirmed_at = now() - interval '30 days'")
    await _change(client, headers, code=totp_code(secret, 1))
    step = (await _reset(client, OLD)).json()["mfa_token"]
    await _sql(app, "UPDATE identity_email_changes SET changed_at = changed_at - interval '7 days'")
    late = await client.post(
        "/api/v1/auth/password/reset/mfa",
        json={"mfa_token": step, "method": "recovery_code", "code": codes[0]},
    )
    assert late.json()["code"] == "mfa_expired"
    assert (await _me(client, headers))["email"] == NEW


# --- clean-up, export, deletion -----------------------------------------------------------------


async def test_the_nightly_clean_up_keeps_what_still_counts(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    done, old_done, waiting, old_waiting = [
        await register_and_login(client, f"{name}@example.com") for name in "abcd"
    ]
    await _change(client, done, "a.new@example.org")
    await _change(client, old_done, "b.new@example.org")
    await _ask(client, waiting, "c.new@example.org")
    await _ask(client, old_waiting, "d.new@example.org")
    await _sql(
        app,
        "UPDATE identity_email_changes SET requested_at = requested_at - interval '8 days', "
        "changed_at = changed_at - interval '8 days' "
        "WHERE new_email IN ('b.new@example.org', 'd.new@example.org')",
    )

    await purge_attempts(app.state.settings, app.state.db, clock.utcnow)

    async with app.state.db.engine.connect() as conn:
        left = (await conn.scalars(text("SELECT new_email FROM identity_email_changes"))).all()
    assert set(left) == {"a.new@example.org", "c.new@example.org"}
    assert (await _login(client, "b.new@example.org")).status_code == 200


async def test_the_export_names_both_addresses(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    await _change(client, headers)
    account = (await client.get("/api/v1/privacy/export", headers=headers)).json()["account"]
    assert account["email"] == NEW
    assert account["email_change"]["old_email"] == OLD
    assert account["email_change"]["changed_at"] is not None


async def test_deleting_the_account_frees_both_addresses(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    await _change(client, headers)
    gone = await client.post(
        "/api/v1/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert gone.status_code == 204, gone.text
    await register_and_login(client, OLD)
    await register_and_login(client, NEW)


# --- two at once, each on its own connection ----------------------------------------------------


async def test_two_accounts_confirming_one_address_at_once(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    first = await register_and_login(client)
    second = await register_and_login(client, "second@example.com")
    first_id = await _user_id(client, first)
    await _ask(client, first)
    first_code = last_code(client, NEW)
    await _ask(client, second)
    second_code = last_code(client, NEW)

    winning = await InFlight(
        app, lambda s: s.confirm_email_change(first_id, _sid_of(first), first_code)
    ).start()
    _, lost = await _overtake(app, winning, _confirm(client, second, second_code))

    assert (lost.status_code, lost.json()["code"]) == (400, "invalid_code")
    assert (await _me(client, second))["email"] == "second@example.com"
    assert (await _me(client, first))["email"] == NEW


async def test_two_requests_at_once_leave_one_code(app: FastAPI, client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    user_id = await _user_id(client, headers)
    asking = await InFlight(
        app, lambda s: s.request_email_change(user_id, NEW, DEFAULT_PASSWORD, None)
    ).start()
    _, last = await _overtake(app, asking, _ask(client, headers, "last@example.org"))

    assert last.status_code == 202
    done = await _confirm(client, headers, last_code(client, "last@example.org"))
    assert done.status_code == 204
    assert (await _me(client, headers))["email"] == "last@example.org"


async def test_one_code_entered_twice_at_once_changes_it_once(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    user_id = await _user_id(client, headers)
    await _ask(client, headers)
    code = last_code(client, NEW)
    first = await InFlight(
        app, lambda s: s.confirm_email_change(user_id, _sid_of(headers), code)
    ).start()
    _, second = await _overtake(app, first, _confirm(client, headers, code))
    assert second.status_code == 400
    assert (await _me(client, headers))["email"] == NEW


async def test_a_login_in_flight_ends_with_the_change(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    await _ask(client, headers)
    login = await InFlight(app, lambda s: s.login(OLD, DEFAULT_PASSWORD)).start()
    pair, done = await _overtake(app, login, _confirm(client, headers, last_code(client, NEW)))
    assert done.status_code == 204
    assert await _refresh(client, pair.refresh_token) == 401


async def test_a_reset_in_flight_stops_the_change(app: FastAPI, client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    await _ask(client, headers)
    change_code = last_code(client, NEW)
    await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
    reset_code = last_code(client, OLD)
    reset = await InFlight(app, lambda s: s.reset_password(OLD, reset_code, NEW_PASSWORD)).start()
    _, late = await _overtake(app, reset, _confirm(client, headers, change_code))
    assert late.status_code == 401
    assert (await _login(client, OLD, NEW_PASSWORD)).status_code == 200


async def test_a_reset_code_asked_for_during_the_change_never_opens_the_new_address(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """ "Forgot password" with the previous address waits for the change, then sends the code that
    undoes it, not a code for the account at its new address."""
    headers = await register_and_login(client)
    user_id = await _user_id(client, headers)
    await _ask(client, headers)
    code = last_code(client, NEW)
    change = await InFlight(
        app, lambda s: s.confirm_email_change(user_id, _sid_of(headers), code)
    ).start()
    await _overtake(app, change, client.post("/api/v1/auth/password/forgot", json={"email": OLD}))
    assert "make it the account's address again" in _bodies(client, OLD)[-1]
    sent = _reset_code(client, OLD)
    assert (await _reset(client, NEW, sent)).status_code == 400
    assert (await _reset(client, OLD, sent)).status_code == 200


async def test_a_sign_up_with_the_previous_address_during_the_change_makes_no_account(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    user_id = await _user_id(client, headers)
    await _ask(client, headers)
    code = last_code(client, NEW)
    change = await InFlight(
        app, lambda s: s.confirm_email_change(user_id, _sid_of(headers), code)
    ).start()
    await _overtake(app, change, register(client, OLD))
    await register(client, OLD)
    async with app.state.db.engine.connect() as conn:
        emails = (await conn.scalars(text("SELECT email FROM identity_users"))).all()
    assert emails == [NEW]


async def test_a_blocked_account_gets_no_undo_mail(app: FastAPI, client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    await _change(client, headers)
    await _sql(app, "UPDATE identity_users SET is_active = false")
    before = len(_bodies(client, OLD))
    asked = await client.post("/api/v1/auth/password/forgot", json={"email": OLD})
    assert asked.status_code == 202
    assert len(_bodies(client, OLD)) == before


async def test_a_change_during_deletion_is_refused(app: FastAPI, client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    user_id = await _user_id(client, headers)
    await _ask(client, headers)
    code = last_code(client, NEW)

    async def block(service: Any) -> None:
        await service.deactivate(user_id, _sid_of(headers), DEFAULT_PASSWORD)
        await service._session.commit()  # the privacy module's part

    blocking = await InFlight(app, block).start()
    confirming = asyncio.create_task(
        InFlight(app, lambda s: s.confirm_email_change(user_id, _sid_of(headers), code)).run_now()
    )
    await _until_waiting_or_done(app, confirming)
    await blocking.finish()
    with pytest.raises(AuthenticationError):
        await asyncio.wait_for(confirming, 20)
