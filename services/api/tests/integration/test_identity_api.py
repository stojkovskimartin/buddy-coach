from __future__ import annotations

import asyncio
import re
import time
import uuid

import httpx
import jwt
import pytest
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from buddy_coach.core.errors import ConflictError
from buddy_coach.core.mail import CapturingMailer
from buddy_coach.core.security import TokenType, create_token, sha256_hex
from buddy_coach.identity.events import UserRegistered
from buddy_coach.identity.service import IdentityService
from tests.support import (
    DEFAULT_PASSWORD,
    SIGN_UP_CONSENT,
    RecordingEventBus,
    last_code,
    register,
    register_and_login,
)

pytestmark = pytest.mark.integration


async def _login(client: httpx.AsyncClient, email: str = "athlete@example.com") -> dict[str, str]:
    response = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": DEFAULT_PASSWORD}
    )
    assert response.status_code == 200, response.text
    tokens: dict[str, str] = response.json()
    return tokens


async def _sid_and_row(app: FastAPI, tokens: dict[str, str]) -> tuple[str, uuid.UUID]:
    """The session a token pair names, and the row of its refresh token."""
    unverified = {"verify_signature": False}
    jti = jwt.decode(tokens["refresh_token"], options=unverified)["jti"]
    async with app.state.db.engine.connect() as conn:
        row = await conn.scalar(
            text("SELECT id FROM identity_refresh_tokens WHERE jti_hash = :jti"),
            {"jti": sha256_hex(jti)},
        )
    assert isinstance(row, uuid.UUID)
    return str(jwt.decode(tokens["access_token"], options=unverified)["sid"]), row


async def _end_row(app: FastAPI, row: uuid.UUID, reason: str) -> None:
    """End one refresh token directly in the database."""
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now(), revoked_reason = :reason "
                "WHERE id = :id"
            ),
            {"id": row, "reason": reason},
        )


async def test_register_answers_check_email_and_mails_a_code(
    client: httpx.AsyncClient, event_bus: RecordingEventBus, mailer: CapturingMailer
) -> None:
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "  New.Athlete@Example.com ",
            "password": DEFAULT_PASSWORD,
            **SIGN_UP_CONSENT,
        },
    )
    assert response.status_code == 202
    assert response.json() == {"status": "check_email"}
    assert any(isinstance(e, UserRegistered) for e in event_bus.published)
    [mail] = mailer.to("new.athlete@example.com")
    assert "Enter this code" in mail.body
    assert mail.subject == "Your Buddy Coach code"
    assert last_code(client, "new.athlete@example.com") not in mail.subject


async def test_register_answers_the_same_for_a_taken_email_and_changes_nothing(
    app: FastAPI, client: httpx.AsyncClient, mailer: CapturingMailer, event_bus: RecordingEventBus
) -> None:
    await register_and_login(client, "dup@example.com")
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "DUP@example.com",
            "password": "another-password-123",
            **SIGN_UP_CONSENT,
            "locale": "mk",
        },
    )
    assert response.status_code == 202
    assert response.json() == {"status": "check_email"}
    exists = mailer.to("dup@example.com")[-1]
    assert exists.subject == "Веќе имаш сметка на Buddy Coach"
    assert not re.search(r"\d{6}", exists.body)  # no code: nothing to confirm
    assert sum(isinstance(e, UserRegistered) for e in event_bus.published) == 1
    async with app.state.db.engine.connect() as conn:
        consents = await conn.scalar(text("SELECT count(*) FROM consent_records"))
    assert consents == 1  # the sign-up consent of the first registration only
    old = await client.post(
        "/api/v1/auth/login", json={"email": "dup@example.com", "password": DEFAULT_PASSWORD}
    )
    assert old.status_code == 200  # the password did not change


async def test_registering_again_while_unverified_mails_a_new_code(
    app: FastAPI, client: httpx.AsyncClient, mailer: CapturingMailer
) -> None:
    await register(client, "slow@example.com")
    first = last_code(client, "slow@example.com")
    await register(client, "slow@example.com")
    assert len(mailer.to("slow@example.com")) == 1  # within the resend cooldown: no new mail
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE identity_email_codes SET created_at = now() - interval '2 minutes'")
        )
    await register(client, "slow@example.com")
    assert len(mailer.to("slow@example.com")) == 2
    second = last_code(client, "slow@example.com")
    assert first != second  # (one chance in a million to be equal)
    old = await client.post(
        "/api/v1/auth/verify",
        json={"email": "slow@example.com", "code": first, "password": DEFAULT_PASSWORD},
    )
    assert old.status_code == 400  # only the newest code is valid
    new = await client.post(
        "/api/v1/auth/verify",
        json={"email": "slow@example.com", "code": second, "password": DEFAULT_PASSWORD},
    )
    assert new.status_code == 200


async def test_closed_registration_refuses_new_accounts_but_not_logins(
    app: FastAPI, client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    await register_and_login(client, "early@example.com")
    app.state.settings = app.state.settings.model_copy(update={"registration_open": False})

    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "late@example.com",
            "password": DEFAULT_PASSWORD,
            **SIGN_UP_CONSENT,
        },
    )

    assert response.status_code == 403
    assert response.json()["code"] == "registration_closed"
    assert await _login(client, "early@example.com")
    login = await client.post(
        "/api/v1/auth/login", json={"email": "late@example.com", "password": DEFAULT_PASSWORD}
    )
    assert login.status_code == 401
    assert sum(isinstance(e, UserRegistered) for e in event_bus.published) == 1


async def test_short_password_is_rejected(client: httpx.AsyncClient) -> None:
    response = await client.post(
        "/api/v1/auth/register",
        json={"email": "a@example.com", "password": "short", **SIGN_UP_CONSENT},
    )
    assert response.status_code == 422


async def test_login_errors_do_not_reveal_whether_email_exists(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    wrong_password = await client.post(
        "/api/v1/auth/login", json={"email": "athlete@example.com", "password": "wrong-password"}
    )
    unknown_user = await client.post(
        "/api/v1/auth/login", json={"email": "ghost@example.com", "password": "wrong-password"}
    )
    assert wrong_password.status_code == unknown_user.status_code == 401
    assert wrong_password.json()["detail"] == unknown_user.json()["detail"]


async def test_me_returns_current_user(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    response = await client.get("/api/v1/users/me", headers=headers)
    assert response.status_code == 200
    assert response.json()["email"] == "athlete@example.com"


async def test_me_rejects_garbage_token(client: httpx.AsyncClient) -> None:
    response = await client.get("/api/v1/users/me", headers={"Authorization": "Bearer nope"})
    assert response.status_code == 401


async def test_refresh_token_cannot_be_used_as_access_token(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    tokens = await _login(client)
    response = await client.get(
        "/api/v1/users/me", headers={"Authorization": f"Bearer {tokens['refresh_token']}"}
    )
    assert response.status_code == 401


async def test_refresh_rotates_tokens(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    first = await _login(client)
    rotated = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert rotated.status_code == 200
    assert rotated.json()["refresh_token"] != first["refresh_token"]


async def test_parallel_refresh_with_same_token_is_not_treated_as_theft(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    tokens = await _login(client)
    body = {"refresh_token": tokens["refresh_token"]}
    first, second = await asyncio.gather(
        client.post("/api/v1/auth/refresh", json=body),
        client.post("/api/v1/auth/refresh", json=body),
    )
    assert first.status_code == second.status_code == 200
    for pair in (first.json(), second.json()):
        again = await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": pair["refresh_token"]}
        )
        assert again.status_code == 200


async def test_reuse_after_grace_window_revokes_the_family(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    first = await _login(client)
    second = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    # The successor was used, so replaying the first token is real reuse (not a lost answer).
    third = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": second["refresh_token"]})
    ).json()
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_at IS NOT NULL"
            )
        )

    reuse = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert reuse.status_code == 401
    after_reuse = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": third["refresh_token"]}
    )
    assert after_reuse.status_code == 401


async def test_lost_refresh_answer_recovers_once_and_supersedes_unused_successor(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    first = await _login(client)
    lost = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_reason = 'rotated'"
            )
        )

    recovered = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert recovered.status_code == 200
    third = recovered.json()

    # Wait past the 10-second recovery grace window: a second replay of T1 revokes everything.
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_reason = 'superseded'"
            )
        )
    second_retry = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert second_retry.status_code == 401
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": third["refresh_token"]})
    ).status_code == 401
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": lost["refresh_token"]})
    ).status_code == 401


async def test_using_superseded_successor_revokes_the_family(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    first = await _login(client)
    lost = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_reason = 'rotated'"
            )
        )
    recovered = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()

    theft = await client.post("/api/v1/auth/refresh", json={"refresh_token": lost["refresh_token"]})
    assert theft.status_code == 401
    assert (
        await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": recovered["refresh_token"]}
        )
    ).status_code == 401


async def test_lost_refresh_recovery_is_refused_after_recovery_window(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    first = await _login(client)
    lost = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '49 hours' "
                "WHERE revoked_reason = 'rotated'"
            )
        )

    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).status_code == 401
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": lost["refresh_token"]})
    ).status_code == 401


async def test_logout_on_rotated_token_revokes_unused_successor(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    first = await _login(client)
    lost = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_reason = 'rotated'"
            )
        )

    logout = await client.post(
        "/api/v1/auth/logout", json={"refresh_token": first["refresh_token"]}
    )
    assert logout.status_code == 204
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": lost["refresh_token"]})
    ).status_code == 401
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).status_code == 401


async def test_grace_and_recovery_cannot_resurrect_a_logged_out_or_reset_successor(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    first = await _login(client)
    lost = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    # Password reset / logout revokes T2 right after T1 rotated.
    assert (
        await client.post("/api/v1/auth/logout", json={"refresh_token": lost["refresh_token"]})
    ).status_code == 204

    # Even inside the 10-second grace window, T1 must not issue a new session.
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).status_code == 401


async def test_logout_revokes_refresh_token(client: httpx.AsyncClient) -> None:
    await register_and_login(client)
    tokens = await _login(client)
    logout = await client.post(
        "/api/v1/auth/logout", json={"refresh_token": tokens["refresh_token"]}
    )
    assert logout.status_code == 204
    refresh = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert refresh.status_code == 401


async def test_logout_with_invalid_token_is_a_no_op(client: httpx.AsyncClient) -> None:
    response = await client.post("/api/v1/auth/logout", json={"refresh_token": "garbage"})
    assert response.status_code == 204


async def test_a_failing_consent_step_keeps_no_account_and_is_not_a_conflict(
    app: FastAPI, event_bus: RecordingEventBus
) -> None:
    async def failing_consent(_: object) -> None:
        raise IntegrityError("INSERT INTO consent_records", {}, Exception("check violation"))

    database = app.state.db
    async with database.session_factory() as session:
        service = IdentityService(session, app.state.settings, event_bus)
        with pytest.raises(IntegrityError) as raised:
            await service.register(
                "fails@example.com", DEFAULT_PASSWORD, before_commit=failing_consent
            )
    assert not isinstance(raised.value, ConflictError)
    async with database.engine.connect() as conn:
        count = await conn.scalar(
            text("SELECT count(*) FROM identity_users WHERE email = 'fails@example.com'")
        )
    assert count == 0
    assert not any(isinstance(e, UserRegistered) for e in event_bus.published)


async def test_active_sessions_list_marks_current_across_rotation_and_client_kinds(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    mobile = await _login(client)
    web_login = await client.post(
        "/api/v1/auth/web/login",
        json={"email": "athlete@example.com", "password": DEFAULT_PASSWORD},
        headers={"Origin": "http://localhost:5173"},
    )
    assert web_login.status_code == 200
    web_access = web_login.json()["access_token"]

    listed = await client.get(
        "/api/v1/users/me/sessions",
        headers={"Authorization": f"Bearer {mobile['access_token']}"},
    )
    assert listed.status_code == 200
    rows = listed.json()
    assert len(rows) == 3  # /auth/verify + /auth/login + /auth/web/login
    assert {row["client_kind"] for row in rows} == {"mobile", "web"}
    current_before = next(row for row in rows if row["is_current"])
    assert current_before["client_kind"] == "mobile"
    assert sum(1 for row in rows if row["is_current"]) == 1

    # Rotating the mobile session keeps its id and is_current.
    rotated = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": mobile["refresh_token"]})
    ).json()
    after_rotate = (
        await client.get(
            "/api/v1/users/me/sessions",
            headers={"Authorization": f"Bearer {rotated['access_token']}"},
        )
    ).json()
    assert len(after_rotate) == 3
    current_row = next(row for row in after_rotate if row["is_current"])
    assert current_row["client_kind"] == "mobile"
    assert current_row["id"] == current_before["id"]

    # Web token sees itself as current.
    web_listed = (
        await client.get(
            "/api/v1/users/me/sessions",
            headers={"Authorization": f"Bearer {web_access}"},
        )
    ).json()
    assert next(row for row in web_listed if row["is_current"])["client_kind"] == "web"


async def test_remote_revoke_returns_401_without_logging_out_other_devices(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client)
    first = await _login(client)
    second = await _login(client)
    headers_first = {"Authorization": f"Bearer {first['access_token']}"}

    sessions = (await client.get("/api/v1/users/me/sessions", headers=headers_first)).json()
    other = next(row for row in sessions if not row["is_current"])

    revoked = await client.delete(f"/api/v1/users/me/sessions/{other['id']}", headers=headers_first)
    assert revoked.status_code == 204

    # Using the remotely revoked refresh token fails with 401 and must NOT revoke `first`.
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": second["refresh_token"]})
    ).status_code == 401
    still_alive = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert still_alive.status_code == 200


async def test_remote_revoke_of_rotated_child_never_triggers_family_revocation(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    await register_and_login(client)
    first = await _login(client)
    keeper = await _login(client)
    rotated = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    headers_keeper = {"Authorization": f"Bearer {keeper['access_token']}"}

    sessions = (await client.get("/api/v1/users/me/sessions", headers=headers_keeper)).json()
    child = next(row for row in sessions if not row["is_current"])
    assert (
        await client.delete(f"/api/v1/users/me/sessions/{child['id']}", headers=headers_keeper)
    ).status_code == 204
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": rotated["refresh_token"]})
    ).status_code == 401

    # Replaying the parent token (inside grace or ADR-0031 recovery window) returns 401
    # without revoking the keeper session.
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).status_code == 401
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now() - interval '60 seconds' "
                "WHERE revoked_reason = 'rotated'"
            )
        )
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).status_code == 401
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": keeper["refresh_token"]})
    ).status_code == 200


async def test_revoke_other_sessions_and_cross_user_404(
    client: httpx.AsyncClient,
) -> None:
    await register_and_login(client, "alice@example.com")
    await register_and_login(client, "bob@example.com")
    alice_one = await _login(client, "alice@example.com")
    alice_two = await _login(client, "alice@example.com")
    bob = await _login(client, "bob@example.com")

    bob_headers = {"Authorization": f"Bearer {bob['access_token']}"}
    bob_session_id = (await client.get("/api/v1/users/me/sessions", headers=bob_headers)).json()[0][
        "id"
    ]
    alice_headers = {"Authorization": f"Bearer {alice_one['access_token']}"}

    # Alice cannot revoke Bob's session.
    cross = await client.delete(
        f"/api/v1/users/me/sessions/{bob_session_id}", headers=alice_headers
    )
    assert cross.status_code == 404

    # Alice revokes all her other sessions; hers stays active, Bob's stays active.
    cleared = await client.delete("/api/v1/users/me/sessions", headers=alice_headers)
    assert cleared.status_code == 204
    assert (
        await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": alice_two["refresh_token"]}
        )
    ).status_code == 401
    assert (
        await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": alice_one["refresh_token"]}
        )
    ).status_code == 200
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": bob["refresh_token"]})
    ).status_code == 200


async def test_legacy_access_token_without_sid_still_works(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    me = (await client.get("/api/v1/users/me", headers=headers)).json()
    legacy_access, _ = create_token(uuid.UUID(me["id"]), TokenType.ACCESS, app.state.settings)
    listed = await client.get(
        "/api/v1/users/me/sessions", headers={"Authorization": f"Bearer {legacy_access}"}
    )
    assert listed.status_code == 200
    rows = listed.json()
    assert len(rows) == 1
    assert rows[0]["is_current"] is False

    # Legacy access token cannot revoke "other" sessions safely; returns 409 and keeps the session.
    conflict = await client.delete(
        "/api/v1/users/me/sessions", headers={"Authorization": f"Bearer {legacy_access}"}
    )
    assert conflict.status_code == 409
    assert (
        await client.get(
            "/api/v1/users/me/sessions", headers={"Authorization": f"Bearer {legacy_access}"}
        )
    ).json()[0]["id"] == rows[0]["id"]


@pytest.mark.parametrize("sibling_reason", ["superseded", "logout", None])
async def test_remote_revoke_mixed_children_never_triggers_family_revocation(
    client: httpx.AsyncClient, app: FastAPI, sibling_reason: str | None
) -> None:
    await register_and_login(client)
    first = await _login(client)
    keeper = await _login(client)
    child_one = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    # Second sibling issued inside the 10-second grace window from the same rotated parent.
    child_two = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    assert (await _sid_and_row(app, child_one))[0] == (await _sid_and_row(app, child_two))[0]

    # One sibling revoked on its own (a session is ended as a whole; this is the state an ending
    # from before session ids left behind), the other one logged out, superseded or active.
    await _end_row(app, (await _sid_and_row(app, child_one))[1], "revoked")
    if sibling_reason == "logout":
        await client.post("/api/v1/auth/logout", json={"refresh_token": child_two["refresh_token"]})
    elif sibling_reason == "superseded":
        await _end_row(app, (await _sid_and_row(app, child_two))[1], "superseded")

    # Replaying the rotated parent must return 401 WITHOUT wiping the keeper session.
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).status_code == 401
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": keeper["refresh_token"]})
    ).status_code == 200


async def test_malformed_sid_claim_is_rejected_with_401(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    me = (await client.get("/api/v1/users/me", headers=headers)).json()
    settings = app.state.settings
    now_ts = int(time.time())
    bad_token = jwt.encode(
        {
            "sub": me["id"],
            "typ": "access",
            "jti": "bad-sid-jti",
            "iss": settings.jwt_issuer,
            "aud": settings.jwt_audience,
            "iat": now_ts,
            "exp": now_ts + 300,
            "sid": "not-a-uuid",
        },
        settings.jwt_secret.get_secret_value(),
        algorithm=settings.jwt_algorithm,
    )
    response = await client.get(
        "/api/v1/users/me/sessions", headers={"Authorization": f"Bearer {bad_token}"}
    )
    assert response.status_code == 401


async def test_revoke_session_returns_404_for_missing_revoked_and_expired(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await register_and_login(client)
    keeper = await _login(client)
    await _login(client)
    await _login(client)
    headers = {"Authorization": f"Bearer {keeper['access_token']}"}
    assert (
        await client.delete(f"/api/v1/users/me/sessions/{uuid.uuid4()}", headers=headers)
    ).status_code == 404

    sessions = (await client.get("/api/v1/users/me/sessions", headers=headers)).json()
    non_current = [row["id"] for row in sessions if not row["is_current"]]
    # Revoke once -> 204; twice -> 404.
    assert (
        await client.delete(f"/api/v1/users/me/sessions/{non_current[0]}", headers=headers)
    ).status_code == 204
    assert (
        await client.delete(f"/api/v1/users/me/sessions/{non_current[0]}", headers=headers)
    ).status_code == 404

    # Expire another session row directly -> 404.
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET expires_at = now() - interval '1 hour' "
                "WHERE id = CAST(:id AS uuid)"
            ),
            {"id": non_current[1]},
        )
    assert (
        await client.delete(f"/api/v1/users/me/sessions/{non_current[1]}", headers=headers)
    ).status_code == 404


@pytest.mark.parametrize("reason", ["mfa_changed", "reset"])
async def test_refresh_after_reset_or_mfa_change_logs_session_ended_without_revoking_new_sessions(
    app: FastAPI, client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture, reason: str
) -> None:
    await register_and_login(client)
    old = await _login(client)
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now(), revoked_reason = :reason "
                "WHERE revoked_at IS NULL"
            ),
            {"reason": reason},
        )
    fresh = await _login(client)
    with caplog.at_level("INFO", logger="buddy_coach.identity.service"):
        replay = await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": old["refresh_token"]}
        )
    assert replay.status_code == 401
    ended = [r for r in caplog.records if r.getMessage() == "session_ended"]
    assert len(ended) == 1
    assert ended[0].levelname == "INFO"
    assert getattr(ended[0], "reason", None) == reason
    assert "refresh_token_reuse" not in [r.getMessage() for r in caplog.records]
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": fresh["refresh_token"]})
    ).status_code == 200


@pytest.mark.parametrize("reason", ["mfa_changed", "reset"])
async def test_rotated_parent_of_ended_child_logs_session_ended_without_revoking_new_sessions(
    app: FastAPI, client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture, reason: str
) -> None:
    await register_and_login(client)
    first = await _login(client)
    await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE identity_refresh_tokens SET revoked_at = now(), revoked_reason = :reason "
                "WHERE revoked_at IS NULL"
            ),
            {"reason": reason},
        )
    fresh = await _login(client)
    with caplog.at_level("INFO", logger="buddy_coach.identity.service"):
        replay = await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
        )
    assert replay.status_code == 401
    ended = [r for r in caplog.records if r.getMessage() == "session_ended"]
    assert len(ended) == 1
    assert ended[0].levelname == "INFO"
    assert getattr(ended[0], "reason", None) == reason
    assert "refresh_token_reuse" not in [r.getMessage() for r in caplog.records]
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": fresh["refresh_token"]})
    ).status_code == 200


async def test_rotated_parent_with_ended_revoked_and_active_sibling_revokes_family(
    app: FastAPI, client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    await register_and_login(client)
    first = await _login(client)
    keeper = await _login(client)
    child_one = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    child_two = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()
    child_three = (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    ).json()

    # Simulate [reset, revoked, active] siblings on the same rotated parent.
    await _end_row(app, (await _sid_and_row(app, child_one))[1], "reset")
    await _end_row(app, (await _sid_and_row(app, child_two))[1], "revoked")

    with caplog.at_level("INFO", logger="buddy_coach.identity.service"):
        replay = await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
        )
    assert replay.status_code == 401
    messages = [r.getMessage() for r in caplog.records]
    assert "refresh_token_reuse" in messages
    assert "session_ended" not in messages
    # Both the escaped active sibling and the other session must be revoked.
    assert (
        await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": child_three["refresh_token"]}
        )
    ).status_code == 401
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": keeper["refresh_token"]})
    ).status_code == 401
