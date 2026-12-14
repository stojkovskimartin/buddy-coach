"""The backup address and the recovery after a lost phone and lost recovery codes (ADR-0018):
confirming and removing the address, notices to both addresses, reset codes to both, the address
never logs in or replaces the second factor; a recovery starts from a waiting step, stays one,
is cancelled by a login with the second factor or in the settings, and after 7 days lets a reset
with the e-mailed code remove two-step login."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core import clock
from buddy_coach.maintenance import purge_attempts
from tests.support import (
    DEFAULT_PASSWORD,
    enable_totp,
    last_code,
    mailbox,
    make_settings,
    register_and_login,
    totp_code,
)

pytestmark = pytest.mark.integration

EMAIL = "athlete@example.com"
BACKUP = "athlete.backup@example.org"
NEW_PASSWORD = "a-brand-new-password"
ME_MFA = "/api/v1/users/me/mfa"
BACKUP_PATH = "/api/v1/users/me/backup-email"
RECOVERY = "/api/v1/auth/mfa/recovery"
NOTICE = "Buddy Coach security notice"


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


def _mails(client: httpx.AsyncClient, to: str) -> list[str]:
    return [m.body for m in mailbox(client).to(to)]


def _notices(client: httpx.AsyncClient, to: str) -> list[str]:
    return [m.body for m in mailbox(client).to(to) if m.subject == NOTICE]


async def _set_backup(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    email: str = BACKUP,
    code: str | None = None,
    password: str = DEFAULT_PASSWORD,
) -> httpx.Response:
    body: dict[str, str] = {"email": email, "password": password}
    if code is not None:
        body["code"] = code
    return await client.put(BACKUP_PATH, json=body, headers=headers)


async def _confirmed_backup(
    client: httpx.AsyncClient, headers: dict[str, str], code: str | None = None
) -> None:
    assert (await _set_backup(client, headers, code=code)).status_code == 202
    verified = await client.post(
        f"{BACKUP_PATH}/verify", json={"code": last_code(client, BACKUP)}, headers=headers
    )
    assert verified.status_code == 204, verified.text


async def _status(client: httpx.AsyncClient, headers: dict[str, str]) -> dict[str, object]:
    response = await client.get(ME_MFA, headers=headers)
    assert response.status_code == 200, response.text
    body: dict[str, object] = response.json()
    return body


async def _challenge(client: httpx.AsyncClient, password: str = DEFAULT_PASSWORD) -> str:
    response = await client.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})
    assert response.json()["status"] == "mfa_required", response.text
    return str(response.json()["mfa_token"])


async def _age_factor(app: FastAPI, days: int = 8) -> None:
    """Pretend two-step login was turned on ``days`` ago (past the 7-day reset grace)."""
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE identity_totp SET confirmed_at = now() - make_interval(days => :d)"),
            {"d": days},
        )


async def _reset(client: httpx.AsyncClient, password: str = NEW_PASSWORD) -> httpx.Response:
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    return await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": last_code(client, EMAIL), "new_password": password},
    )


async def _with_2fa_and_backup(
    app: FastAPI, client: httpx.AsyncClient
) -> tuple[dict[str, str], str, list[str]]:
    """An account with two-step login turned on 8 days ago and a backup address confirmed after
    it (one confirmed before must be confirmed again); returns fresh headers (turning it on
    ended the sessions), the secret and the unused recovery codes."""
    headers = await register_and_login(client)
    secret, codes = await enable_totp(client, headers)
    await _age_factor(app)
    headers = await _login_with_code(client, codes[0])
    await _confirmed_backup(client, headers, code=codes[1])
    return headers, secret, codes[2:]


async def _login_with_code(client: httpx.AsyncClient, code: str) -> dict[str, str]:
    """Log in with the password and a recovery code; returns the headers."""
    tokens = await client.post(
        "/api/v1/auth/mfa",
        json={"mfa_token": await _challenge(client), "method": "recovery_code", "code": code},
    )
    assert tokens.status_code == 200, tokens.text
    return {"Authorization": f"Bearer {tokens.json()['access_token']}"}


async def _reset_with(
    client: httpx.AsyncClient, inbox: str, password: str = NEW_PASSWORD
) -> httpx.Response:
    """Ask for reset codes and use the one sent to ``inbox``."""
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    return await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": last_code(client, inbox), "new_password": password},
    )


async def _recovery_rows(app: FastAPI) -> list[tuple[object, ...]]:
    async with app.state.db.engine.begin() as conn:
        rows = await conn.execute(
            text(
                "SELECT eligible_at, cancelled_at, completed_at FROM identity_mfa_recoveries "
                "ORDER BY requested_at"
            )
        )
        return [tuple(row) for row in rows.all()]


# --- the backup address ------------------------------------------------------------------------


async def test_a_backup_address_is_confirmed_with_the_code_sent_to_it(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)

    added = await _set_backup(client, headers, email="  Athlete.Backup@Example.org ")

    assert added.status_code == 202
    assert added.json() == {"status": "check_email"}
    code = last_code(client, BACKUP)
    assert "backup e-mail address" in _mails(client, BACKUP)[-1]
    assert code not in "".join(_mails(client, EMAIL))
    assert "backup e-mail address was added" in _notices(client, EMAIL)[-1]
    assert (await _status(client, headers))["backup_email"] == {
        "address": "a***@example.org",
        "verified": False,
    }
    wrong = await client.post(
        f"{BACKUP_PATH}/verify", json={"code": f"{(int(code) + 1) % 10**6:06d}"}, headers=headers
    )
    assert wrong.status_code == 400
    assert wrong.json()["code"] == "invalid_code"

    right = await client.post(f"{BACKUP_PATH}/verify", json={"code": code}, headers=headers)

    assert right.status_code == 204
    assert (await _status(client, headers))["backup_email"] == {
        "address": "a***@example.org",
        "verified": True,
    }
    again = await client.post(f"{BACKUP_PATH}/verify", json={"code": code}, headers=headers)
    assert again.status_code == 400  # used up


async def test_setting_the_backup_address_needs_the_password_and_with_2fa_a_code(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    wrong_password = await _set_backup(client, headers, password="not-the-password")
    assert wrong_password.status_code == 403
    assert wrong_password.json()["code"] == "invalid_password"
    unauthenticated = await client.put(
        BACKUP_PATH, json={"email": BACKUP, "password": DEFAULT_PASSWORD}
    )
    assert unauthenticated.status_code == 401
    secret, _ = await enable_totp(client, headers)  # the access token stays valid

    without_code = await _set_backup(client, headers)
    wrong_code = await _set_backup(client, headers, code="000000")
    with_code = await _set_backup(client, headers, code=totp_code(secret, 1))

    assert without_code.status_code == 400
    assert without_code.json()["code"] == "invalid_code"
    assert wrong_code.status_code == 400
    assert with_code.status_code == 202
    assert not mailbox(client).to(BACKUP)[:-1]  # only the accepted one sent a code


async def test_the_backup_address_must_differ_from_the_account_address(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)

    same = await _set_backup(client, headers, email="ATHLETE@example.com")

    assert same.status_code == 422
    assert same.json()["code"] == "backup_email_same"
    assert (await _status(client, headers))["backup_email"] is None


async def test_two_accounts_may_share_a_backup_address(client: httpx.AsyncClient) -> None:
    first = await register_and_login(client)
    second = await register_and_login(client, "partner@example.com")

    assert (await _set_backup(client, first)).status_code == 202
    assert (await _set_backup(client, second)).status_code == 202


async def test_a_new_backup_address_replaces_the_old_one_and_tells_it(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)
    other = "other@example.net"

    assert (await _set_backup(client, headers, email=other)).status_code == 202

    assert "backup e-mail address was added" in _notices(client, BACKUP)[-1]
    assert (await _status(client, headers))["backup_email"] == {
        "address": "o***@example.net",
        "verified": False,
    }
    # Until the new address is confirmed, notices go to the account's address alone.
    await enable_totp(client, headers)
    assert "Two-step login is now on" in _notices(client, EMAIL)[-1]
    assert not any("Two-step login is now on" in body for body in _mails(client, other))
    assert not any("Two-step login is now on" in body for body in _mails(client, BACKUP))


async def test_removing_the_backup_address_needs_the_password_and_tells_both(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)
    remove = f"{BACKUP_PATH}/remove"

    wrong = await client.post(remove, json={"password": "not-the-password"}, headers=headers)
    assert wrong.status_code == 403
    removed = await client.post(remove, json={"password": DEFAULT_PASSWORD}, headers=headers)

    assert removed.status_code == 204
    assert (await _status(client, headers))["backup_email"] is None
    assert "was removed" in _notices(client, EMAIL)[-1]
    assert "was removed" in _notices(client, BACKUP)[-1]
    before = len(mailbox(client).to(BACKUP))
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    assert len(mailbox(client).to(BACKUP)) == before  # no reset code for a removed address
    again = await client.post(remove, json={"password": DEFAULT_PASSWORD}, headers=headers)
    assert again.status_code == 204


async def test_removing_it_with_2fa_needs_a_code(app: FastAPI, client: httpx.AsyncClient) -> None:
    headers, _, codes = await _with_2fa_and_backup(app, client)
    remove = f"{BACKUP_PATH}/remove"

    without = await client.post(remove, json={"password": DEFAULT_PASSWORD}, headers=headers)
    with_code = await client.post(
        remove, json={"password": DEFAULT_PASSWORD, "code": codes[0]}, headers=headers
    )

    assert without.status_code == 400
    assert with_code.status_code == 204


async def test_security_notices_go_to_both_confirmed_addresses(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers, secret, codes = await _with_2fa_and_backup(app, client)

    headers = await _login_with_code(client, codes[0])
    off = await client.post(
        f"{ME_MFA}/totp/disable",
        json={"password": DEFAULT_PASSWORD, "code": totp_code(secret, 1)},
        headers=headers,
    )
    assert off.status_code == 204
    reset = await _reset(client)
    assert reset.json() == {"status": "ok"}

    for address in (EMAIL, BACKUP):
        notices = _notices(client, address)
        assert any("Recovery codes left: 7" in body for body in notices), address
        assert any("Two-step login is now off" in body for body in notices), address
        assert "password of your Buddy Coach account was just changed" in notices[-1], address
        assert "Backup e-mail address of this account: a***@example.org" in notices[-1]


async def test_turning_2fa_on_asks_to_confirm_the_backup_address_again(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)
    codes_before = len(mailbox(client).to(BACKUP))

    _, recovery_codes = await enable_totp(client, headers)

    notice = _notices(client, EMAIL)[-1]
    assert "Two-step login is now on" in notice
    assert "a***@example.org gets no mail until it is confirmed again" in notice
    assert not any("Two-step login is now on" in body for body in _mails(client, BACKUP))
    assert len(mailbox(client).to(BACKUP)) == codes_before + 1  # a new code to confirm it
    headers = await _login_with_code(client, recovery_codes[0])
    assert (await _status(client, headers))["backup_email"] == {
        "address": "a***@example.org",
        "verified": False,
    }
    before = len(mailbox(client).to(BACKUP))
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})
    assert len(mailbox(client).to(BACKUP)) == before  # no reset code until confirmed again
    again = await client.post(
        f"{BACKUP_PATH}/verify", json={"code": last_code(client, BACKUP)}, headers=headers
    )
    assert again.status_code == 204
    assert (await _status(client, headers))["backup_email"] == {
        "address": "a***@example.org",
        "verified": True,
    }


async def test_the_mfa_on_notice_says_when_there_is_no_backup_address(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)

    await enable_totp(client, headers)

    assert "This account has no backup e-mail address." in _notices(client, EMAIL)[-1]


async def test_an_unconfirmed_backup_address_gets_no_notices_and_no_reset_codes(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    assert (await _set_backup(client, headers)).status_code == 202

    await enable_totp(client, headers)
    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})

    assert len(mailbox(client).to(BACKUP)) == 1  # only its own code


async def test_forgot_sends_the_reset_code_to_the_backup_address_too(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)

    await client.post("/api/v1/auth/password/forgot", json={"email": EMAIL})

    # Each inbox gets a code of its own, so the server knows which one proved itself.
    primary, backup = last_code(client, EMAIL), last_code(client, BACKUP)
    assert primary != backup
    reset = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": backup, "new_password": NEW_PASSWORD},
    )
    assert reset.json() == {"status": "ok"}  # without 2FA the backup inbox may reset
    used_up = await client.post(
        "/api/v1/auth/password/reset",
        json={"email": EMAIL, "code": primary, "new_password": "yet-another-password"},
    )
    assert used_up.status_code == 400  # one reset per pair of codes


async def test_the_backup_address_never_logs_in_or_asks_for_a_reset(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    await _confirmed_backup(client, headers)
    before = len(mailbox(client).to(BACKUP))

    login = await client.post(
        "/api/v1/auth/login", json={"email": BACKUP, "password": DEFAULT_PASSWORD}
    )
    forgot = await client.post("/api/v1/auth/password/forgot", json={"email": BACKUP})

    assert login.status_code == 401
    assert forgot.status_code == 202
    assert len(mailbox(client).to(BACKUP)) == before


async def test_a_reset_code_from_the_backup_address_never_replaces_the_second_factor(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await _with_2fa_and_backup(app, client)

    reset = await _reset_with(client, BACKUP)

    assert reset.json()["status"] == "mfa_required"
    old = await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": DEFAULT_PASSWORD}
    )
    assert old.json()["status"] == "mfa_required"  # nothing changed without the factor


async def test_the_backup_code_never_removes_2fa_turned_on_recently(
    app: FastAPI, client: httpx.AsyncClient, frozen: FrozenClock
) -> None:
    headers = await register_and_login(client)
    _, codes = await enable_totp(client, headers)  # turned on just now: inside the 7 days
    headers = await _login_with_code(client, codes[0])
    await _confirmed_backup(client, headers, code=codes[1])

    by_backup = await _reset_with(client, BACKUP)
    assert by_backup.json()["status"] == "mfa_required"
    assert (await _status(client, headers))["totp"] is True
    frozen.at += timedelta(minutes=2)  # new codes at most once a minute

    by_account = await _reset_with(client, EMAIL)
    assert by_account.json() == {"status": "ok"}  # the account's own inbox still may
    assert (await _status(client, headers))["totp"] is False


async def test_a_reset_step_proven_by_the_backup_code_cannot_start_a_recovery(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await _with_2fa_and_backup(app, client)
    reset = await _reset_with(client, BACKUP)

    started = await client.post(RECOVERY, json={"mfa_token": reset.json()["mfa_token"]})

    assert started.status_code == 403
    assert started.json()["code"] == "recovery_needs_account_address"
    assert await _recovery_rows(app) == []


async def test_after_the_wait_the_backup_code_still_needs_the_factor(
    app: FastAPI, client: httpx.AsyncClient, frozen: FrozenClock
) -> None:
    await _with_2fa_and_backup(app, client)
    started = await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})
    assert started.status_code == 202
    frozen.at += timedelta(days=8)

    by_backup = await _reset_with(client, BACKUP)
    assert by_backup.json()["status"] == "mfa_required"
    frozen.at += timedelta(minutes=2)  # new codes at most once a minute
    by_account = await _reset_with(client, EMAIL)
    assert by_account.json() == {"status": "ok"}
    assert "two-step login was removed" in _notices(client, BACKUP)[-1]


# --- recovery after a lost phone and lost recovery codes ---------------------------------------


async def test_a_recovery_starts_only_from_a_waiting_step_and_tells_both_addresses(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers, secret, _ = await _with_2fa_and_backup(app, client)
    forged = await client.post(RECOVERY, json={"mfa_token": "not-a-token"})
    assert forged.status_code == 401
    assert forged.json()["code"] == "mfa_expired"
    access = await client.post(RECOVERY, json={"mfa_token": headers["Authorization"][7:]})
    assert access.status_code == 401  # an access token is no second step
    token = await _challenge(client)

    started = await client.post(RECOVERY, json={"mfa_token": token})

    assert started.status_code == 202, started.text
    assert started.json()["status"] == "recovery_pending"
    eligible = datetime.fromisoformat(started.json()["eligible_at"])
    assert timedelta(days=7) - timedelta(minutes=1) < eligible - datetime.now(UTC)
    assert eligible - datetime.now(UTC) <= timedelta(days=7)
    when = eligible.strftime("%Y-%m-%d %H:%M UTC")
    for address in (EMAIL, BACKUP):
        assert when in _notices(client, address)[-1], address
        assert "cancel it in the settings" in _notices(client, address)[-1]
    recovery = (await _status(client, headers))["recovery"]
    assert isinstance(recovery, dict)
    assert datetime.fromisoformat(str(recovery["eligible_at"])) == eligible
    # The step is used up: a code found later needs a new login.
    finished = await client.post(
        "/api/v1/auth/mfa",
        json={"mfa_token": token, "method": "totp", "code": totp_code(secret, 1)},
    )
    assert finished.status_code == 401
    assert finished.json()["code"] == "mfa_expired"


async def test_a_reset_step_can_start_a_recovery_too(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await _with_2fa_and_backup(app, client)
    reset = await _reset(client)
    assert reset.json()["status"] == "mfa_required"

    started = await client.post(RECOVERY, json={"mfa_token": reset.json()["mfa_token"]})

    assert started.status_code == 202


async def test_only_one_recovery_is_open_and_a_second_start_keeps_its_date(
    app: FastAPI, client: httpx.AsyncClient, frozen: FrozenClock
) -> None:
    await _with_2fa_and_backup(app, client)
    first = await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})
    mails = len(mailbox(client).sent)
    frozen.at += timedelta(minutes=2)  # a waiting step lives 5 minutes

    second = await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})

    assert second.status_code == 202
    assert second.json()["eligible_at"] == first.json()["eligible_at"]
    assert len(mailbox(client).sent) == mails  # no new notices
    assert len(await _recovery_rows(app)) == 1


async def test_a_login_with_the_second_factor_cancels_the_recovery(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    _, secret, _ = await _with_2fa_and_backup(app, client)
    await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})

    login = await client.post(
        "/api/v1/auth/mfa",
        json={
            "mfa_token": await _challenge(client),
            "method": "totp",
            "code": totp_code(secret, 1),
        },
    )

    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    assert (await _status(client, headers))["recovery"] is None
    [(_, cancelled_at, completed_at)] = await _recovery_rows(app)
    assert cancelled_at is not None
    assert completed_at is None
    for address in (EMAIL, BACKUP):
        assert "was cancelled" in _notices(client, address)[-1], address


async def test_the_owner_cancels_the_recovery_in_the_settings(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers, _, _ = await _with_2fa_and_backup(app, client)
    await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})
    cancel = f"{ME_MFA}/recovery/cancel"
    assert (await client.post(cancel)).status_code == 401

    cancelled = await client.post(cancel, headers=headers)

    assert cancelled.status_code == 204
    assert (await _status(client, headers))["recovery"] is None
    assert "was cancelled" in _notices(client, BACKUP)[-1]
    mails = len(mailbox(client).sent)
    assert (await client.post(cancel, headers=headers)).status_code == 204
    assert len(mailbox(client).sent) == mails  # nothing open: no notice
    # Cancelled: after 7 days a reset still needs the second factor.
    reset = await _reset(client)
    assert reset.json()["status"] == "mfa_required"


async def test_turning_2fa_off_closes_the_recovery(app: FastAPI, client: httpx.AsyncClient) -> None:
    headers, _, codes = await _with_2fa_and_backup(app, client)
    await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})

    off = await client.post(
        f"{ME_MFA}/totp/disable",
        json={"password": DEFAULT_PASSWORD, "code": codes[0]},
        headers=headers,
    )

    assert off.status_code == 204
    [(_, cancelled_at, _)] = await _recovery_rows(app)
    assert cancelled_at is not None


@pytest.mark.parametrize(
    ("after", "removed"),
    [
        (timedelta(days=7) - timedelta(seconds=1), False),
        (timedelta(days=7), True),
        (timedelta(days=9), True),
    ],
)
async def test_after_seven_days_a_reset_with_the_mailed_code_removes_2fa(
    app: FastAPI,
    client: httpx.AsyncClient,
    frozen: FrozenClock,
    after: timedelta,
    removed: bool,
) -> None:
    headers, _, _ = await _with_2fa_and_backup(app, client)
    started_at = frozen.at
    started = await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})
    assert started.status_code == 202
    frozen.at = started_at + after

    reset = await _reset(client)

    # The access token issued before stays valid until it expires (15 minutes at most).
    status = await _status(client, headers)
    if not removed:
        assert reset.json()["status"] == "mfa_required"
        assert status["totp"] is True
        assert status["recovery"] is not None
        return
    assert reset.json() == {"status": "ok"}
    assert status == {
        "totp": False,
        "recovery_codes_left": 0,
        "backup_email": {"address": "a***@example.org", "verified": True},
        "recovery": None,
    }
    [(_, cancelled_at, completed_at)] = await _recovery_rows(app)
    assert cancelled_at is None
    assert completed_at is not None
    for address in (EMAIL, BACKUP):
        assert "two-step login was removed" in _notices(client, address)[-1], address
    old = await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": DEFAULT_PASSWORD}
    )
    assert old.status_code == 401
    new = await client.post("/api/v1/auth/login", json={"email": EMAIL, "password": NEW_PASSWORD})
    assert new.json()["status"] == "ok"  # no second factor any more
    async with app.state.db.engine.begin() as conn:
        live = await conn.execute(
            text("SELECT count(*) FROM identity_refresh_tokens WHERE revoked_at IS NULL")
        )
        assert live.scalar_one() == 1  # every earlier session ended; only the login above


async def test_a_reset_without_a_recovery_still_needs_the_factor_after_seven_days(
    app: FastAPI, client: httpx.AsyncClient, frozen: FrozenClock
) -> None:
    await _with_2fa_and_backup(app, client)
    frozen.at += timedelta(days=30)

    reset = await _reset(client)

    assert reset.json()["status"] == "mfa_required"


async def test_starting_a_recovery_is_limited_per_account(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    await enable_totp(client, headers)
    answers = [
        (await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})).status_code
        for _ in range(4)
    ]

    assert answers == [202, 202, 202, 429]


async def test_recovery_answers_are_never_cached(app: FastAPI, client: httpx.AsyncClient) -> None:
    await _with_2fa_and_backup(app, client)

    started = await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})

    assert started.headers["cache-control"] == "no-store"


async def test_changing_the_backup_address_is_limited_per_account(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)

    answers = [
        (await _set_backup(client, headers, password="not-the-password")).status_code
        for _ in range(6)
    ]

    assert answers == [403] * 5 + [429]


# --- review: settings proofs, waiting steps, clean-up ------------------------------------------


@pytest.mark.parametrize("change", ["renew", "set_backup", "remove_backup"])
async def test_proving_the_factor_in_the_settings_cancels_an_open_recovery(
    app: FastAPI, client: httpx.AsyncClient, change: str
) -> None:
    headers, _, codes = await _with_2fa_and_backup(app, client)
    assert (
        await client.post(RECOVERY, json={"mfa_token": await _challenge(client)})
    ).status_code == 202
    if change == "renew":
        response = await client.post(
            f"{ME_MFA}/recovery-codes",
            json={"password": DEFAULT_PASSWORD, "code": codes[0]},
            headers=headers,
        )
        left = "Recovery codes left: 10"
    elif change == "set_backup":
        response = await _set_backup(client, headers, email="new@example.net", code=codes[0])
        left = "Recovery codes left: 7"
    else:
        response = await client.post(
            f"{BACKUP_PATH}/remove",
            json={"password": DEFAULT_PASSWORD, "code": codes[0]},
            headers=headers,
        )
        left = "Recovery codes left: 7"

    assert response.status_code in {200, 202, 204}, response.text
    assert (await _status(client, headers))["recovery"] is None
    [(_, cancelled_at, _)] = await _recovery_rows(app)
    assert cancelled_at is not None
    notices = _notices(client, EMAIL)
    assert any("was cancelled" in body for body in notices)
    assert any(left in body for body in notices)


async def test_a_login_uses_up_every_waiting_step_of_the_account(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    _, _, codes = await _with_2fa_and_backup(app, client)
    other = await _challenge(client)

    await _login_with_code(client, codes[0])

    late = await client.post(
        "/api/v1/auth/mfa", json={"mfa_token": other, "method": "recovery_code", "code": codes[1]}
    )
    assert late.status_code == 401
    assert late.json()["code"] == "mfa_expired"


async def test_the_clean_up_removes_stale_backup_addresses_and_old_recoveries(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    assert (await _set_backup(client, headers)).status_code == 202
    user_id = None
    async with app.state.db.engine.begin() as conn:
        user_id = (
            await conn.execute(text("SELECT id FROM identity_users WHERE email = :e"), {"e": EMAIL})
        ).scalar_one()
        now = datetime.now(UTC)
        for requested, cancelled in ((100, 95), (20, 15), (2, None)):
            await conn.execute(
                text(
                    "INSERT INTO identity_mfa_recoveries "
                    "(id, user_id, requested_at, eligible_at, cancelled_at) "
                    "VALUES (gen_random_uuid(), :u, :r, :e, :c)"
                ),
                {
                    "u": user_id,
                    "r": now - timedelta(days=requested),
                    "e": now - timedelta(days=requested - 7),
                    "c": now - timedelta(days=cancelled) if cancelled else None,
                },
            )
    await purge_attempts(make_settings(), app.state.db, lambda: datetime.now(UTC))
    assert (await _status(client, headers))["backup_email"] is not None  # fresh: kept
    assert len(await _recovery_rows(app)) == 2  # the one closed 95 days ago is gone

    await purge_attempts(
        make_settings(), app.state.db, lambda: datetime.now(UTC) + timedelta(days=2)
    )

    assert (await _status(client, headers))["backup_email"] is None  # never confirmed
    assert len(await _recovery_rows(app)) == 2
