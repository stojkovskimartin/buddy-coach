"""Accounts v2 (ADR-0011): e-mail verification, password reset by code, attempt limits and the
nightly clean-up of unconfirmed accounts."""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core.errors import TooManyAttemptsError
from buddy_coach.core.mail import CapturingMailer, MailMessage
from buddy_coach.identity.domain import AttemptAction
from buddy_coach.identity.limits import AttemptLimiter
from buddy_coach.identity.service import IdentityService
from buddy_coach.maintenance import purge_attempts, purge_unverified_accounts
from tests.support import DEFAULT_PASSWORD, SIGN_UP_CONSENT, last_code, register, register_and_login

pytestmark = pytest.mark.integration

EMAIL = "athlete@example.com"
NEW_PASSWORD = "a-brand-new-password"


async def _login(client: httpx.AsyncClient, password: str = DEFAULT_PASSWORD) -> httpx.Response:
    return await client.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})


async def _verify(
    client: httpx.AsyncClient, code: str, email: str = EMAIL, password: str = DEFAULT_PASSWORD
) -> httpx.Response:
    return await client.post(
        "/api/v1/auth/verify", json={"email": email, "code": code, "password": password}
    )


def _wrong(code: str) -> str:
    return f"{(int(code) + 1) % 1_000_000:06d}"


async def _age_codes(app: FastAPI, interval: timedelta) -> None:
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_email_codes SET "
                "created_at = created_at - make_interval(secs => :s), "
                "expires_at = expires_at - make_interval(secs => :s)"
            ),
            {"s": interval.total_seconds()},
        )


# --- verification ------------------------------------------------------------------------------


async def test_the_code_confirms_the_address_and_logs_in(client: httpx.AsyncClient) -> None:
    await register(client)
    verified = await _verify(client, f" {last_code(client, EMAIL)} ")
    assert verified.status_code == 200
    me = await client.get(
        "/api/v1/users/me",
        headers={"Authorization": f"Bearer {verified.json()['access_token']}"},
    )
    assert me.json()["email"] == EMAIL
    assert (await _login(client)).status_code == 200
    again = await _verify(client, last_code(client, EMAIL))
    assert again.status_code == 400  # a code works once


async def test_login_before_verification_says_so_only_after_a_correct_password(
    client: httpx.AsyncClient,
) -> None:
    await register(client)
    wrong = await _login(client, "wrong-password-123")
    assert wrong.status_code == 401
    right = await _login(client)
    assert right.status_code == 403
    assert right.json()["code"] == "email_not_verified"


async def test_verifying_needs_the_password_of_the_newest_sign_up(
    client: httpx.AsyncClient,
) -> None:
    await register(client)
    code = last_code(client, EMAIL)
    wrong = await _verify(client, code, password="not-the-password")
    assert wrong.status_code == 400
    assert wrong.json()["code"] == "invalid_code"
    assert (await _verify(client, code)).status_code == 200  # the code was not used up


async def test_signing_up_first_with_someone_elses_address_does_not_take_the_account(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    attacker_password, victim_password = "attacker-password-1", "victim-password-12"
    await register(client, EMAIL, attacker_password)  # the attacker cannot read the inbox
    await register(client, EMAIL, victim_password)  # the owner signs up later
    code = last_code(client, EMAIL)  # still the first code (resend cooldown), in the inbox

    assert (await _verify(client, code, password=attacker_password)).status_code == 400
    assert (await _verify(client, code, password=victim_password)).status_code == 200
    assert (await _login(client, attacker_password)).status_code == 401
    assert (await _login(client, victim_password)).status_code == 200
    async with app.state.db.engine.connect() as conn:
        consents = await conn.scalar(text("SELECT count(*) FROM consent_records"))
    assert consents == 1  # the same decision again adds no row


async def test_wrong_unknown_and_expired_codes_get_one_answer(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register(client)
    code = last_code(client, EMAIL)
    wrong = await _verify(client, _wrong(code))
    unknown = await _verify(client, code, "ghost@example.com")
    assert wrong.status_code == unknown.status_code == 400
    assert wrong.json()["code"] == unknown.json()["code"] == "invalid_code"
    assert wrong.json()["detail"] == unknown.json()["detail"]

    await _age_codes(app, timedelta(minutes=16))
    assert (await _verify(client, code)).status_code == 400  # expired


async def test_a_code_is_burned_after_five_wrong_tries(client: httpx.AsyncClient) -> None:
    await register(client)
    code = last_code(client, EMAIL)
    for _ in range(5):
        assert (await _verify(client, _wrong(code))).status_code == 400
    assert (await _verify(client, code)).status_code == 400


@pytest.mark.parametrize("code", ["12345", "1234567", "abcdef", "١٢٣٤٥٦"])
async def test_a_code_is_six_ascii_digits(client: httpx.AsyncClient, code: str) -> None:
    response = await _verify(client, code)
    assert response.status_code == 422


async def test_resend_sends_a_new_code_after_a_minute_and_says_nothing_otherwise(
    app: FastAPI, client: httpx.AsyncClient, mailer: CapturingMailer
) -> None:
    await register(client)
    resend = {"email": EMAIL}
    assert (await client.post("/api/v1/auth/verify/resend", json=resend)).status_code == 202
    assert len(mailer.to(EMAIL)) == 1  # cooldown
    await _age_codes(app, timedelta(seconds=61))
    response = await client.post(
        "/api/v1/auth/verify/resend", json=resend, headers={"Accept-Language": "mk-MK,mk;q=0.9"}
    )
    assert response.status_code == 202
    assert response.json() == {"status": "check_email"}
    assert mailer.to(EMAIL)[-1].subject == "Твојот код за Buddy Coach"
    assert (await _verify(client, last_code(client, EMAIL))).status_code == 200

    unknown = await client.post("/api/v1/auth/verify/resend", json={"email": "ghost@example.com"})
    verified = await client.post("/api/v1/auth/verify/resend", json=resend)
    assert unknown.status_code == verified.status_code == 202
    assert mailer.to("ghost@example.com") == []
    assert len(mailer.to(EMAIL)) == 2  # a verified address gets no code


# --- password reset ------------------------------------------------------------------------------


async def test_forgot_password_mails_only_existing_accounts(
    client: httpx.AsyncClient, mailer: CapturingMailer
) -> None:
    await register_and_login(client)
    for email in (EMAIL, "ghost@example.com"):
        response = await client.post("/api/v1/auth/password/forgot", json={"email": email})
        assert response.status_code == 202
        assert response.json() == {"status": "check_email"}
    assert mailer.to("ghost@example.com") == []
    assert mailer.to(EMAIL)[-1].subject == "Your Buddy Coach password reset code"


async def test_reset_sets_the_password_and_logs_out_every_device(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    session = (await _login(client)).json()
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    code = last_code(client, EMAIL)

    wrong = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": _wrong(code), "new_password": NEW_PASSWORD},
    )
    assert wrong.status_code == 400
    assert wrong.json()["code"] == "invalid_code"
    short = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": code, "new_password": "short"},
    )
    assert short.status_code == 422
    reset = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": code, "new_password": NEW_PASSWORD},
    )
    assert reset.status_code == 200
    assert reset.json() == {"status": "ok"}

    assert (await _login(client)).status_code == 401
    assert (await _login(client, NEW_PASSWORD)).status_code == 200
    refresh = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": session["refresh_token"]}
    )
    assert refresh.status_code == 401
    reused = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": code, "new_password": "yet-another-password"},
    )
    assert reused.status_code == 400


async def test_a_reset_confirms_an_unverified_address(client: httpx.AsyncClient) -> None:
    await register(client)
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    reset = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": last_code(client, EMAIL), "new_password": NEW_PASSWORD},
    )
    assert reset.status_code == 200
    assert (await _login(client, NEW_PASSWORD)).status_code == 200


# --- mail delivery -------------------------------------------------------------------------------


class _BrokenMailer:
    async def send(self, message: MailMessage) -> None:
        msg = f"refused {message.to}"
        raise ConnectionError(msg)


async def test_a_failing_mail_server_does_not_fail_the_sign_up_and_logs_no_address(
    app: FastAPI, client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    app.state.mailer = _BrokenMailer()
    with caplog.at_level(logging.DEBUG):
        response = await client.post(
            "/api/v1/auth/register",
            json={"email": EMAIL, "password": DEFAULT_PASSWORD, **SIGN_UP_CONSENT},
        )
    assert response.status_code == 202
    failures = [r for r in caplog.records if r.getMessage() == "mail_send_failed"]
    assert [getattr(r, "error", None) for r in failures] == ["ConnectionError"]
    for record in caplog.records:
        assert EMAIL not in record.getMessage()
        assert EMAIL not in str(record.__dict__)


# --- attempt limits ------------------------------------------------------------------------------


async def test_login_is_limited_per_account_with_retry_after(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    for _ in range(10):
        assert (await _login(client, "wrong-password-123")).status_code == 401
    limited = await _login(client)  # even the right password waits
    assert limited.status_code == 429
    assert limited.json()["code"] == "too_many_attempts"
    retry_after = int(limited.headers["Retry-After"])
    assert 0 < retry_after <= 15 * 60
    assert limited.json()["retry_after"] == retry_after


async def test_the_ip_limit_ignores_x_forwarded_for_from_the_client(
    client: httpx.AsyncClient,
) -> None:
    # Tests run uvicorn's view without proxy headers, as production does for anyone but Caddy:
    # a client claiming another address in X-Forwarded-For is still counted as itself.
    for n in range(30):
        response = await client.post(
            "/api/v1/auth/login",
            json={"email": f"user{n}@example.com", "password": "wrong-password-123"},
            headers={"X-Forwarded-For": f"203.0.113.{n}"},
        )
        assert response.status_code == 401
    limited = await client.post(
        "/api/v1/auth/login",
        json={"email": "fresh@example.com", "password": "wrong-password-123"},
        headers={"X-Forwarded-For": "198.51.100.7"},
    )
    assert limited.status_code == 429


async def test_sign_up_codes_and_reset_are_limited_per_account(
    client: httpx.AsyncClient,
) -> None:
    cases = [
        ("/api/v1/auth/register", 5, {"password": DEFAULT_PASSWORD, **SIGN_UP_CONSENT}),
        ("/api/v1/auth/verify/resend", 5, {}),
        ("/api/v1/auth/password/forgot", 5, {}),
        ("/api/v1/auth/verify", 10, {"code": "000000", "password": DEFAULT_PASSWORD}),
        ("/api/v1/auth/password/reset", 10, {"code": "000000", "new_password": NEW_PASSWORD}),
    ]
    for index, (path, limit, extra) in enumerate(cases):
        body = {"email": f"limit{index}@example.com", **extra}
        for _ in range(limit):
            assert (await client.post(path, json=body)).status_code != 429, path
        assert (await client.post(path, json=body)).status_code == 429, path


async def test_reset_codes_have_a_daily_cap_per_account(app: FastAPI) -> None:
    day = datetime(2026, 12, 3, 0, 0, tzinfo=UTC)
    async with app.state.db.session_factory() as session:
        for n in range(21):  # every 20 minutes from a new address: only the daily cap applies
            at = day + timedelta(minutes=20 * n)
            limiter = AttemptLimiter(session, app.state.settings, now=lambda at=at: at)
            check = limiter.check(AttemptAction.RESET, f"192.0.2.{n}", EMAIL)
            if n < 20:
                await check
            else:
                with pytest.raises(TooManyAttemptsError) as raised:
                    await check
                assert raised.value.retry_after > 3600  # until the day's window ends


async def test_parallel_sign_ups_and_resends_do_not_fail(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    body = {"email": EMAIL, "password": DEFAULT_PASSWORD, **SIGN_UP_CONSENT}
    sign_ups = await asyncio.gather(
        *(client.post("/api/v1/auth/register", json=body) for _ in range(3))
    )
    assert [r.status_code for r in sign_ups] == [202, 202, 202]
    await _age_codes(app, timedelta(minutes=2))
    resends = await asyncio.gather(
        *(client.post("/api/v1/auth/verify/resend", json={"email": EMAIL}) for _ in range(3))
    )
    assert [r.status_code for r in resends] == [202, 202, 202]
    async with app.state.db.engine.connect() as conn:
        codes = await conn.scalar(text("SELECT count(*) FROM identity_email_codes"))
    assert codes == 1
    assert (await _verify(client, last_code(client, EMAIL))).status_code == 200


async def test_account_deletion_is_limited_so_the_password_cannot_be_guessed(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    for _ in range(5):
        wrong = await client.post(
            "/api/v1/account/delete", json={"password": "not-the-password"}, headers=headers
        )
        assert wrong.status_code == 403
    limited = await client.post(
        "/api/v1/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert limited.status_code == 429


async def test_limits_store_neither_addresses_nor_e_mails(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await _login(client)
    async with app.state.db.engine.connect() as conn:
        rows = (await conn.execute(text("SELECT key_hmac FROM identity_rate_limits"))).all()
    assert len(rows) == 2  # one for the IP address, one for the account
    for (key,) in rows:
        assert len(key) == 64
        assert "@" not in key
        assert "127.0.0.1" not in key


async def test_limits_can_be_turned_off_for_the_end_to_end_tests(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    app.state.settings = app.state.settings.model_copy(update={"attempt_limits": False})
    for _ in range(12):
        assert (await _login(client, "wrong-password-123")).status_code == 401


# --- nightly clean-up ----------------------------------------------------------------------------


async def test_unconfirmed_accounts_are_deleted_after_seven_days(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register(client, "old@example.com")
    await register(client, "recent@example.com")
    await register_and_login(client, "verified@example.com")
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_users SET created_at = now() - interval '8 days' "
                "WHERE email IN ('old@example.com', 'verified@example.com')"
            )
        )
    now = datetime.now(UTC)

    removed = await purge_unverified_accounts(app.state.settings, app.state.db, lambda: now)

    assert removed == 1
    async with app.state.db.engine.connect() as conn:
        emails = (await conn.execute(text("SELECT email FROM identity_users"))).scalars().all()
        consents = await conn.scalar(text("SELECT count(*) FROM consent_records"))
        codes = await conn.scalar(text("SELECT count(*) FROM identity_email_codes"))
    assert sorted(emails) == ["recent@example.com", "verified@example.com"]
    assert consents == 2
    assert codes == 1  # the recent account's


async def test_an_account_verified_after_the_purge_listed_it_stays(
    app: FastAPI, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await register_and_login(client)  # verified, so the purge must keep it
    user_id = uuid.UUID((await client.get("/api/v1/users/me", headers=headers)).json()["id"])

    async def stale_list(self: IdentityService, cutoff: datetime) -> list[uuid.UUID]:
        return [user_id]  # read while it was still unverified

    monkeypatch.setattr(IdentityService, "unverified_before", stale_list)
    now = datetime.now(UTC)

    assert await purge_unverified_accounts(app.state.settings, app.state.db, lambda: now) == 0
    async with app.state.db.engine.connect() as conn:
        users = await conn.scalar(text("SELECT count(*) FROM identity_users"))
        consents = await conn.scalar(text("SELECT count(*) FROM consent_records"))
    assert (users, consents) == (1, 1)


async def test_expired_codes_and_ended_windows_are_purged(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register(client, "a@example.com")
    await register(client, "b@example.com")
    await _age_codes(app, timedelta(minutes=20))

    async def counts() -> tuple[int, int]:
        async with app.state.db.engine.connect() as conn:
            codes = await conn.scalar(text("SELECT count(*) FROM identity_email_codes"))
            windows = await conn.scalar(text("SELECT count(*) FROM identity_rate_limits"))
        return int(codes or 0), int(windows or 0)

    now = datetime.now(UTC)
    assert await purge_attempts(app.state.settings, app.state.db, lambda: now) == 2
    assert await counts() == (0, 3)  # the windows are still running: one IP, two accounts

    later = now + timedelta(hours=25)  # past the longest window (a day)
    assert await purge_attempts(app.state.settings, app.state.db, lambda: later) == 3
    assert await counts() == (0, 0)


async def test_expired_sessions_are_purged_and_a_stolen_rotated_token_is_still_recognised(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    """Rows go a day after their token expired, revoked or not (ADR-0024). A rotated token that
    has not expired keeps its row however long ago it was rotated: used again, it still ends
    every session."""
    await register_and_login(client, EMAIL)
    rotated = (await _login(client)).json()["refresh_token"]
    answer = await client.post("/api/v1/auth/refresh", json={"refresh_token": rotated})
    current = answer.json()["refresh_token"]
    now = datetime.now(UTC)
    old, fresh = now - timedelta(hours=25), now - timedelta(hours=23)
    async with app.state.db.engine.begin() as conn:
        # Rotated 29 days ago, still valid for hours: the case that must not be forgotten.
        await conn.execute(
            text("UPDATE identity_refresh_tokens SET revoked_at = :at WHERE revoked_at < now()"),
            {"at": now - timedelta(days=29)},
        )
        for name, expires_at, reason in [
            ("old-open", old, None),
            ("old-rotated", old, "rotated"),
            ("old-logout", old, "logout"),
            ("fresh-open", fresh, None),
            ("fresh-logout", fresh, "logout"),
        ]:
            await conn.execute(
                text(
                    "INSERT INTO identity_refresh_tokens "
                    "(id, user_id, jti_hash, expires_at, revoked_at, revoked_reason) "
                    "SELECT :id, id, :name, :expires_at, :revoked_at, :reason FROM identity_users"
                ),
                {
                    "id": uuid.uuid4(),
                    "name": name,
                    "expires_at": expires_at,
                    "revoked_at": expires_at if reason else None,
                    "reason": reason,
                },
            )

    assert await purge_attempts(app.state.settings, app.state.db, lambda: now) == 3
    assert await purge_attempts(app.state.settings, app.state.db, lambda: now) == 0

    async with app.state.db.engine.connect() as conn:
        rows = (await conn.execute(text("SELECT jti_hash FROM identity_refresh_tokens"))).scalars()
        names = set(rows)
    assert {n for n in names if n.startswith(("old", "fresh"))} == {"fresh-open", "fresh-logout"}
    assert len(names) == 2 + 3  # the sign-up's session, the rotated one and its successor

    reuse = await client.post("/api/v1/auth/refresh", json={"refresh_token": rotated})
    assert reuse.status_code == 401
    after = await client.post("/api/v1/auth/refresh", json={"refresh_token": current})
    assert after.status_code == 401
