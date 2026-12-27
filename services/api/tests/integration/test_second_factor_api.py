"""Two-step login (ADR-0017): an authenticator app (TOTP) and recovery codes for login (Bearer and
web cookie) and password reset, turning it on and off, limits, export and clean-up."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core.errors import TooManyAttemptsError
from buddy_coach.identity.deps import SESSION_COOKIE
from buddy_coach.identity.domain import AttemptAction, CodePurpose
from buddy_coach.identity.limits import AttemptLimiter
from buddy_coach.identity.repository import IdentityRepository
from buddy_coach.identity.service import IdentityService, InvalidCodeError
from buddy_coach.maintenance import purge_attempts
from tests.support import (
    DEFAULT_PASSWORD,
    enable_totp,
    last_code,
    mailbox,
    make_settings,
    register,
    register_and_login,
    totp_code,
)

pytestmark = pytest.mark.integration

EMAIL = "athlete@example.com"
NEW_PASSWORD = "a-brand-new-password"
WEB = {"Origin": "http://localhost:5173"}
LOGIN = {"email": EMAIL, "password": DEFAULT_PASSWORD}
NO_BACKUP = {"backup_email": None, "recovery": None}


async def _login(client: httpx.AsyncClient, password: str = DEFAULT_PASSWORD) -> httpx.Response:
    return await client.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})


async def _challenge(client: httpx.AsyncClient) -> str:
    response = await _login(client)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "mfa_required"
    return str(body["mfa_token"])


async def _mfa(
    client: httpx.AsyncClient,
    token: str,
    code: str,
    method: str = "totp",
    path: str = "/api/v1/auth/mfa",
    headers: dict[str, str] | None = None,
) -> httpx.Response:
    return await client.post(
        path, json={"mfa_token": token, "method": method, "code": code}, headers=headers
    )


def _wrong(code: str) -> str:
    return f"{(int(code) + 500_000) % 1_000_000:06d}"


async def _forget_used_step(app: FastAPI) -> None:
    """Lets the current step's code work again (a test that needs a third app code at once)."""
    async with app.state.db.engine.begin() as conn:
        await conn.execute(text("UPDATE identity_totp SET last_used_step = NULL"))


async def _age_factor(app: FastAPI, age: timedelta) -> None:
    """Pretend two-step login was turned on ``age`` ago."""
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE identity_totp SET confirmed_at = now() - make_interval(secs => :s)"),
            {"s": age.total_seconds()},
        )


async def _reset(client: httpx.AsyncClient, password: str = NEW_PASSWORD) -> httpx.Response:
    earlier = len(mailbox(client).to(EMAIL))
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    assert len(mailbox(client).to(EMAIL)) > earlier
    return await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": last_code(client, EMAIL), "new_password": password},
    )


async def _user_id(app: FastAPI) -> uuid.UUID:
    async with app.state.db.engine.begin() as conn:
        found = await conn.execute(
            text("SELECT id FROM identity_users WHERE email = :e"), {"e": EMAIL}
        )
        return uuid.UUID(str(found.scalar_one()))


async def _with_2fa(client: httpx.AsyncClient) -> tuple[dict[str, str], str, list[str]]:
    headers = await register_and_login(client)
    secret, codes = await enable_totp(client, headers)
    return headers, secret, codes


# --- without 2FA nothing changes ---------------------------------------------------------------


async def test_login_without_2fa_answers_tokens_marked_ok(client: httpx.AsyncClient) -> None:
    await register_and_login(client)

    phone = await _login(client)
    web = await client.post("/api/v1/auth/web/login", json=LOGIN, headers=WEB)

    assert phone.status_code == 200
    assert phone.json()["status"] == "ok"
    assert {"access_token", "refresh_token", "expires_in"} <= set(phone.json())
    assert web.status_code == 200
    assert web.json()["status"] == "ok"
    assert "refresh_token" not in web.json()
    assert web.cookies.get(SESSION_COOKIE)
    status = await client.get(
        "/api/v1/users/me/mfa",
        headers={"Authorization": f"Bearer {phone.json()['access_token']}"},
    )
    assert status.json() == {**NO_BACKUP, "totp": False, "recovery_codes_left": 0}


# --- turning it on -----------------------------------------------------------------------------


async def test_enrolment_needs_the_password_and_a_first_code(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)

    wrong = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": "not-the-password"}, headers=headers
    )
    assert wrong.status_code == 403
    assert wrong.json()["code"] == "invalid_password"
    unauthenticated = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}
    )
    assert unauthenticated.status_code == 401

    started = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert started.status_code == 200
    secret = started.json()["secret"]
    assert started.json()["otpauth_uri"].startswith("otpauth://totp/Buddy%20Coach:athlete@")
    # Not on until confirmed: login still answers tokens.
    assert (await _login(client)).json()["status"] == "ok"
    refused = await client.post(
        "/api/v1/users/me/mfa/totp/confirm",
        json={"code": _wrong(totp_code(secret))},
        headers=headers,
    )
    assert refused.status_code == 400
    assert refused.json()["code"] == "invalid_code"

    confirmed = await client.post(
        "/api/v1/users/me/mfa/totp/confirm", json={"code": totp_code(secret)}, headers=headers
    )
    assert confirmed.status_code == 200
    codes = confirmed.json()["recovery_codes"]
    assert len(codes) == len(set(codes)) == 10
    status = await client.get("/api/v1/users/me/mfa", headers=headers)
    assert status.json() == {**NO_BACKUP, "totp": True, "recovery_codes_left": 10}

    again = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert again.status_code == 409
    assert again.json()["code"] == "mfa_already_enabled"

    notice = mailbox(client).to(EMAIL)[-1]
    assert "Two-step login is now on" in notice.body
    assert secret not in notice.body
    assert not any(code in notice.body for code in codes)
    assert "code" not in notice.subject.lower()

    # Stored sealed, and codes only as HMACs.
    async with app.state.db.engine.begin() as conn:
        sealed = (await conn.execute(text("SELECT secret_sealed FROM identity_totp"))).scalar_one()
        hmacs = (await conn.execute(text("SELECT code_hmac FROM identity_recovery_codes"))).all()
    assert secret.encode() not in bytes(sealed)
    assert len(hmacs) == 10
    assert not {row[0] for row in hmacs} & {c.replace("-", "") for c in codes}


async def test_a_new_enrolment_replaces_an_unconfirmed_one(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    first = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    second = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    old, new = first.json()["secret"], second.json()["secret"]
    assert old != new
    stale = await client.post(
        "/api/v1/users/me/mfa/totp/confirm", json={"code": totp_code(old)}, headers=headers
    )
    assert stale.status_code == 400
    fresh = await client.post(
        "/api/v1/users/me/mfa/totp/confirm", json={"code": totp_code(new)}, headers=headers
    )
    assert fresh.status_code == 200


# --- login with 2FA ----------------------------------------------------------------------------


async def test_with_2fa_the_password_alone_gives_no_tokens(client: httpx.AsyncClient) -> None:
    _, secret, _ = await _with_2fa(client)

    response = await _login(client)

    body = response.json()
    assert body["status"] == "mfa_required"
    assert body["methods"] == ["totp", "recovery_code"]
    assert body["expires_in"] == 300
    assert "access_token" not in body
    assert "refresh_token" not in body
    # The mfa_token is not an access token.
    me = await client.get(
        "/api/v1/users/me", headers={"Authorization": f"Bearer {body['mfa_token']}"}
    )
    assert me.status_code == 401
    # A wrong password still answers as before.
    assert (await _login(client, "not-the-password")).status_code == 401

    tokens = await _mfa(client, body["mfa_token"], totp_code(secret, 1))
    assert tokens.status_code == 200, tokens.text
    assert {"access_token", "refresh_token"} <= set(tokens.json())
    me = await client.get(
        "/api/v1/users/me", headers={"Authorization": f"Bearer {tokens.json()['access_token']}"}
    )
    assert me.status_code == 200


async def test_a_challenge_is_single_use_and_a_code_never_works_twice(
    client: httpx.AsyncClient,
) -> None:
    _, secret, _ = await _with_2fa(client)
    token = await _challenge(client)
    code = totp_code(secret, 1)
    assert (await _mfa(client, token, code)).status_code == 200

    reused_token = await _mfa(client, token, totp_code(secret, 1))
    assert reused_token.status_code == 401
    assert reused_token.json()["code"] == "mfa_expired"
    replay = await _mfa(client, await _challenge(client), code)
    assert replay.status_code == 400
    assert replay.json()["code"] == "invalid_code"
    # The enrolment's code (an older step) is refused too.
    older = await _mfa(client, await _challenge(client), totp_code(secret))
    assert older.status_code == 400


async def test_web_login_with_2fa_sets_the_cookie_only_after_the_second_step(
    client: httpx.AsyncClient,
) -> None:
    _, secret, _ = await _with_2fa(client)
    client.cookies.clear()

    first = await client.post("/api/v1/auth/web/login", json=LOGIN, headers=WEB)
    assert first.status_code == 200
    assert first.json()["status"] == "mfa_required"
    assert "set-cookie" not in first.headers
    token = first.json()["mfa_token"]

    no_origin = await _mfa(client, token, totp_code(secret, 1), path="/api/v1/auth/web/mfa")
    assert no_origin.status_code == 403
    assert no_origin.json()["code"] == "origin_not_allowed"

    second = await _mfa(
        client, token, totp_code(secret, 1), path="/api/v1/auth/web/mfa", headers=WEB
    )
    assert second.status_code == 200, second.text
    assert set(second.json()) == {"access_token", "token_type", "expires_in"}
    assert second.cookies.get(SESSION_COOKIE)
    refreshed = await client.post("/api/v1/auth/web/session/refresh", headers=WEB)
    assert refreshed.status_code == 200


async def test_five_wrong_codes_burn_the_challenge(client: httpx.AsyncClient) -> None:
    _, secret, _ = await _with_2fa(client)
    token = await _challenge(client)
    right = totp_code(secret, 1)

    for _ in range(5):
        wrong = await _mfa(client, token, _wrong(right))
        assert wrong.status_code == 400
        assert wrong.json()["code"] == "invalid_code"

    burned = await _mfa(client, token, right)
    assert burned.status_code == 401
    assert burned.json()["code"] == "mfa_expired"
    # A new login gets a new challenge; the code was not used up by the burned one.
    assert (await _mfa(client, await _challenge(client), right)).status_code == 200


async def test_an_expired_or_forged_mfa_token_is_mfa_expired(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    _, secret, _ = await _with_2fa(client)
    token = await _challenge(client)
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE identity_mfa_challenges SET expires_at = now() - interval '1 second'")
        )

    expired = await _mfa(client, token, totp_code(secret, 1))
    forged = await _mfa(client, token[:-4] + "AAAA", totp_code(secret, 1))

    assert expired.status_code == 401
    assert expired.json()["code"] == "mfa_expired"
    assert forged.status_code == 401
    assert forged.json()["code"] == "mfa_expired"


async def test_a_challenge_finishes_only_its_own_purpose(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    _, secret, _ = await _with_2fa(client)
    await _age_factor(app, timedelta(days=8))
    login_token = await _challenge(client)
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    reset = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": last_code(client, EMAIL), "new_password": NEW_PASSWORD},
    )
    reset_token = reset.json()["mfa_token"]

    as_reset = await _mfa(
        client, login_token, totp_code(secret, 1), path="/api/v1/auth/password/reset/mfa"
    )
    as_login = await _mfa(client, reset_token, totp_code(secret, 1))

    assert as_reset.status_code == 401
    assert as_reset.json()["code"] == "mfa_expired"
    assert as_login.status_code == 401
    assert as_login.json()["code"] == "mfa_expired"


async def test_a_recovery_code_works_once_and_says_how_many_are_left(
    client: httpx.AsyncClient,
) -> None:
    _, _, codes = await _with_2fa(client)

    typed = f"  {codes[0].upper()} "
    first = await _mfa(client, await _challenge(client), typed, method="recovery_code")
    again = await _mfa(client, await _challenge(client), codes[0], method="recovery_code")
    as_app_code = await _mfa(client, await _challenge(client), codes[1], method="totp")

    assert first.status_code == 200, first.text
    assert again.status_code == 400
    assert as_app_code.status_code == 400
    notice = mailbox(client).to(EMAIL)[-1]
    assert "Recovery codes left: 9" in notice.body
    assert codes[0] not in notice.body
    login = await _mfa(client, await _challenge(client), codes[1], method="recovery_code")
    status = await client.get(
        "/api/v1/users/me/mfa",
        headers={"Authorization": f"Bearer {login.json()['access_token']}"},
    )
    assert status.json() == {**NO_BACKUP, "totp": True, "recovery_codes_left": 8}


# --- password reset with 2FA -------------------------------------------------------------------


async def test_a_reset_with_2fa_needs_the_second_factor(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers, secret, _ = await _with_2fa(client)
    await _age_factor(app, timedelta(days=8))
    old_session = await _mfa(client, await _challenge(client), totp_code(secret, 1))
    await _forget_used_step(app)
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    code = last_code(client, EMAIL)

    reset = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": code, "new_password": NEW_PASSWORD},
    )

    assert reset.status_code == 200
    assert reset.json()["status"] == "mfa_required"
    assert "set-cookie" not in reset.headers
    # Nothing changed yet, and the e-mailed code is used up.
    assert (await _login(client)).json()["status"] == "mfa_required"
    assert (await _login(client, NEW_PASSWORD)).status_code == 401
    reused = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": code, "new_password": NEW_PASSWORD},
    )
    assert reused.status_code == 400
    wrong = await _mfa(
        client,
        reset.json()["mfa_token"],
        _wrong(totp_code(secret)),
        path="/api/v1/auth/password/reset/mfa",
    )
    assert wrong.status_code == 400

    done = await _mfa(
        client,
        reset.json()["mfa_token"],
        totp_code(secret),
        path="/api/v1/auth/password/reset/mfa",
    )

    assert done.status_code == 200, done.text
    assert done.json() == {"status": "ok"}
    assert f"{SESSION_COOKIE}=" in done.headers["set-cookie"]  # this browser's session ends
    assert (await _login(client)).status_code == 401
    assert (await _login(client, NEW_PASSWORD)).json()["status"] == "mfa_required"
    refresh = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": old_session.json()["refresh_token"]}
    )
    assert refresh.status_code == 401
    assert headers  # the access token issued before stays valid until it expires (ADR-0011)


async def test_a_reset_without_2fa_is_unchanged(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    reset = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": last_code(client, EMAIL), "new_password": NEW_PASSWORD},
    )
    assert reset.json() == {"status": "ok"}
    assert (await _login(client, NEW_PASSWORD)).json()["status"] == "ok"


# --- turning it off, new codes -----------------------------------------------------------------


async def test_turning_2fa_off_needs_the_password_and_a_code(client: httpx.AsyncClient) -> None:
    headers, secret, codes = await _with_2fa(client)
    path = "/api/v1/users/me/mfa/totp/disable"

    no_password = await client.post(
        path, json={"password": "nope", "code": totp_code(secret, 1)}, headers=headers
    )
    no_code = await client.post(
        path,
        json={"password": DEFAULT_PASSWORD, "code": _wrong(totp_code(secret, 1))},
        headers=headers,
    )
    assert no_password.status_code == 403
    assert no_code.status_code == 400
    assert (await client.get("/api/v1/users/me/mfa", headers=headers)).json()["totp"] is True

    off = await client.post(
        path, json={"password": DEFAULT_PASSWORD, "code": codes[0]}, headers=headers
    )

    assert off.status_code == 204
    assert (await client.get("/api/v1/users/me/mfa", headers=headers)).json() == {
        **NO_BACKUP,
        "totp": False,
        "recovery_codes_left": 0,
    }
    assert (await _login(client)).json()["status"] == "ok"
    assert "Two-step login is now off" in mailbox(client).to(EMAIL)[-1].body


async def test_without_2fa_there_is_nothing_to_turn_off_or_renew(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    body = {"password": DEFAULT_PASSWORD, "code": "123456"}
    for path in ("/api/v1/users/me/mfa/totp/disable", "/api/v1/users/me/mfa/recovery-codes"):
        response = await client.post(path, json=body, headers=headers)
        assert response.status_code == 409
        assert response.json()["code"] == "mfa_not_enabled"


async def test_managing_2fa_is_limited_per_account(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    answers = [
        (
            await client.post(
                "/api/v1/users/me/mfa/totp", json={"password": "wrong"}, headers=headers
            )
        ).status_code
        for _ in range(6)
    ]
    assert answers == [403] * 5 + [429]


async def test_new_recovery_codes_replace_the_old_ones(client: httpx.AsyncClient) -> None:
    headers, secret, old = await _with_2fa(client)
    path = "/api/v1/users/me/mfa/recovery-codes"

    refused = await client.post(
        path, json={"password": DEFAULT_PASSWORD, "code": "000000"}, headers=headers
    )
    renewed = await client.post(
        path, json={"password": DEFAULT_PASSWORD, "code": totp_code(secret, 1)}, headers=headers
    )

    assert refused.status_code == 400
    assert renewed.status_code == 200
    new = renewed.json()["recovery_codes"]
    assert len(new) == 10
    assert not set(new) & set(old)
    stale = await _mfa(client, await _challenge(client), old[2], method="recovery_code")
    fresh = await _mfa(client, await _challenge(client), new[0], method="recovery_code")
    assert stale.status_code == 400
    assert fresh.status_code == 200


async def test_verifying_the_address_is_no_way_around_2fa(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await _with_2fa(client)
    user_id = await _user_id(app)
    async with app.state.db.session_factory() as session:
        service = IdentityService(session, make_settings(), app.state.event_bus)
        code = await service._new_code(user_id, CodePurpose.VERIFY)
        await session.commit()
        with pytest.raises(InvalidCodeError):
            await service.verify_email(EMAIL, code, DEFAULT_PASSWORD)


# --- limits, export, clean-up ------------------------------------------------------------------


async def test_second_factor_codes_are_limited_per_account(client: httpx.AsyncClient) -> None:
    _, secret, _ = await _with_2fa(client)
    wrong = _wrong(totp_code(secret, 1))
    answers = []
    for _ in range(2):
        token = await _challenge(client)
        answers += [(await _mfa(client, token, wrong)).status_code for _ in range(5)]
    limited = await _mfa(client, await _challenge(client), totp_code(secret, 1))

    assert answers == [400] * 10
    assert limited.status_code == 429
    assert limited.json()["code"] == "too_many_attempts"
    assert int(limited.headers["Retry-After"]) > 0


async def test_the_export_says_2fa_is_on_and_holds_no_secret(client: httpx.AsyncClient) -> None:
    headers, secret, codes = await _with_2fa(client)

    response = await client.get("/api/v1/privacy/export", headers=headers)

    assert response.json()["account"]["two_factor"] == {"totp": True, "recovery_codes_left": 10}
    assert secret not in response.text
    assert not any(
        code in response.text or code.replace("-", "") in response.text for code in codes
    )


async def test_expired_challenges_are_purged(app: FastAPI, client: httpx.AsyncClient) -> None:
    await _with_2fa(client)
    await _challenge(client)
    fresh = await _challenge(client)
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_mfa_challenges SET expires_at = now() - interval '1 minute' "
                "WHERE jti_hash = (SELECT jti_hash FROM identity_mfa_challenges LIMIT 1)"
            )
        )

    await purge_attempts(make_settings(), app.state.db, lambda: datetime.now(UTC))

    async with app.state.db.engine.begin() as conn:
        left = (await conn.execute(text("SELECT count(*) FROM identity_mfa_challenges"))).scalar()
    assert left == 1
    assert fresh


async def test_a_challenge_expires_after_five_minutes(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await _with_2fa(client)
    await _challenge(client)
    async with app.state.db.engine.begin() as conn:
        expires = (
            await conn.execute(text("SELECT expires_at FROM identity_mfa_challenges"))
        ).scalar_one()
    assert timedelta(minutes=4) < expires - datetime.now(UTC) <= timedelta(minutes=5)


# --- review findings ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("age", "removed"),
    [(timedelta(days=7) - timedelta(minutes=5), True), (timedelta(days=7, minutes=5), False)],
)
async def test_a_reset_removes_2fa_turned_on_less_than_seven_days_ago(
    app: FastAPI, client: httpx.AsyncClient, age: timedelta, removed: bool
) -> None:
    headers, _, _ = await _with_2fa(client)
    await _age_factor(app, age)

    reset = await _reset(client)

    if removed:  # someone who took over the account cannot lock the owner out
        assert reset.json() == {"status": "ok"}
        assert (await client.get("/api/v1/users/me/mfa", headers=headers)).json() == {
            **NO_BACKUP,
            "totp": False,
            "recovery_codes_left": 0,
        }
        assert "Two-step login is now off" in mailbox(client).to(EMAIL)[-1].body
        assert (await _login(client, NEW_PASSWORD)).json()["status"] == "ok"
    else:
        assert reset.json()["status"] == "mfa_required"
        assert (await client.get("/api/v1/users/me/mfa", headers=headers)).json()["totp"] is True
        assert (await _login(client, NEW_PASSWORD)).status_code == 401


async def test_the_mfa_on_mail_names_the_seven_day_way_back(client: httpx.AsyncClient) -> None:
    await _with_2fa(client)
    body = mailbox(client).to(EMAIL)[-1].body
    assert "within 7 days" in body
    assert "removes two-step login and logs out every device" in body


async def test_turning_2fa_on_or_off_ends_every_session(client: httpx.AsyncClient) -> None:
    await register(client)
    verified = await client.post(
        "/api/v1/auth/verify",
        json={"email": EMAIL, "code": last_code(client, EMAIL), "password": DEFAULT_PASSWORD},
    )
    headers = {"Authorization": f"Bearer {verified.json()['access_token']}"}
    secret, codes = await enable_totp(client, headers)

    stale = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": verified.json()["refresh_token"]}
    )
    assert stale.status_code == 401

    fresh = await _mfa(client, await _challenge(client), totp_code(secret, 1))
    off = await client.post(
        "/api/v1/users/me/mfa/totp/disable",
        json={"password": DEFAULT_PASSWORD, "code": codes[0]},
        headers=headers,
    )
    assert off.status_code == 204
    after_off = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": fresh.json()["refresh_token"]}
    )
    assert after_off.status_code == 401


async def test_the_same_code_twice_at_once_logs_in_once(client: httpx.AsyncClient) -> None:
    _, secret, _ = await _with_2fa(client)
    code = totp_code(secret, 1)
    first, second = await _challenge(client), await _challenge(client)

    answers = await asyncio.gather(_mfa(client, first, code), _mfa(client, second, code))

    # The second waits on the TOTP row; by then the login has used up every waiting step of the
    # account, so it is refused as expired (a code is never accepted twice either way).
    assert sorted(a.status_code for a in answers) == [200, 401]


async def test_secrets_and_tokens_are_never_cached(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    started = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    confirmed = await client.post(
        "/api/v1/users/me/mfa/totp/confirm",
        json={"code": totp_code(started.json()["secret"])},
        headers=headers,
    )
    login = await _login(client)
    for response in (started, confirmed, login):
        assert response.headers["cache-control"] == "no-store"


async def test_a_confirmed_secret_is_never_replaced(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await _with_2fa(client)
    user_id = await _user_id(app)
    async with app.state.db.session_factory() as session:
        repo = IdentityRepository(session)
        before = (await repo.get_totp(user_id)).secret_sealed  # type: ignore[union-attr]
        assert await repo.put_totp(user_id, b"another", datetime.now(UTC)) is False
        after = (await repo.get_totp(user_id)).secret_sealed  # type: ignore[union-attr]
        await session.commit()
    assert after == before


async def test_the_daily_mfa_limit_counts_only_wrong_codes(app: FastAPI) -> None:
    day = datetime(2026, 12, 9, 0, 0, tzinfo=UTC)
    account = str(uuid.uuid4())
    settings = make_settings()
    async with app.state.db.session_factory() as session:
        # 25 right codes in a day, spread so the 15-minute limits never bind: no 429.
        for i in range(25):
            limiter = AttemptLimiter(
                session, settings, now=lambda i=i: day + timedelta(minutes=16 * i)
            )
            await limiter.check(AttemptAction.MFA, f"10.0.0.{i}", account)
        later = AttemptLimiter(session, settings, now=lambda: day + timedelta(hours=10))
        for _ in range(20):
            await later.record_failure(AttemptAction.MFA, account)
        with pytest.raises(TooManyAttemptsError):
            await later.check(AttemptAction.MFA, "10.0.1.1", account)
