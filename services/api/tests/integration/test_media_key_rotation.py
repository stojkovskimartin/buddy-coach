"""Rotating the media key (ADR-0020): photos, authenticator secrets and recovery codes before,
during and after, and a previous key removed too early."""

from __future__ import annotations

import asyncio
import io
import json
import os
import sys
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image
from sqlalchemy import text

from buddy_coach import maintenance
from buddy_coach.core.config import DEV_MEDIA_KEY
from buddy_coach.core.events import InProcessEventBus
from buddy_coach.core.security import media_derived_keyring, seal, unseal
from buddy_coach.identity.repository import IdentityRepository
from buddy_coach.identity.service import TOTP_KEY_LABEL, IdentityService
from buddy_coach.main import create_app
from tests.support import (
    DEFAULT_PASSWORD,
    PRODUCTION_MEDIA_KEY,
    ApiClient,
    allow_ai_coach,
    enable_totp,
    mailbox,
    make_settings,
    register_and_login,
    totp_code,
)

pytestmark = pytest.mark.integration

EMAIL = "athlete@example.com"
BEFORE: dict[str, Any] = {}  # the development key, id 1
AFTER: dict[str, Any] = {"media_key": PRODUCTION_MEDIA_KEY, "media_key_id": 2}
DURING: dict[str, Any] = {
    **AFTER,
    "media_key_previous": DEV_MEDIA_KEY,
    "media_key_previous_id": 1,
}
Server = Callable[[dict[str, Any]], httpx.AsyncClient]


@pytest.fixture
def server(app: FastAPI, client: httpx.AsyncClient, database_url: str, tmp_path: Path) -> Server:
    """The API restarted with other media key settings, on the same database and photo folder."""

    def start(keys: dict[str, Any]) -> httpx.AsyncClient:
        restarted = create_app(
            make_settings(database_url=database_url, media_dir=str(tmp_path), **keys),
            database=app.state.db,
            mailer=mailbox(client),
        )
        transport = httpx.ASGITransport(app=restarted)
        return ApiClient(mailbox(client), transport=transport, base_url="http://test")

    return start


@pytest.fixture
def job(database_url: str, tmp_path: Path) -> Callable[..., Any]:
    """Run a maintenance command with the given media key settings."""

    async def run(command: str, keys: dict[str, Any]) -> tuple[str, bool]:
        settings = make_settings(database_url=database_url, media_dir=str(tmp_path), **keys)
        return await maintenance._run(command, settings)

    return run


async def _photo(client: httpx.AsyncClient, headers: dict[str, str]) -> str:
    out = io.BytesIO()
    Image.new("RGB", (300, 300), "green").save(out, format="JPEG")
    response = await client.post(
        "/api/v1/photos",
        params={"kind": "meal"},
        content=out.getvalue(),
        headers={**headers, "Content-Type": "image/jpeg"},
    )
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


def _files(root: Path) -> dict[Path, bytes]:
    return {p: p.read_bytes() for p in root.rglob("*.jpg")}


async def _login(
    client: httpx.AsyncClient, method: str, code: str, email: str = EMAIL
) -> httpx.Response:
    step = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": DEFAULT_PASSWORD}
    )
    assert step.json()["status"] == "mfa_required"
    return await client.post(
        "/api/v1/auth/mfa",
        json={"mfa_token": step.json()["mfa_token"], "method": method, "code": code},
    )


async def _app_code_works(
    app: FastAPI, client: httpx.AsyncClient, secret: str, email: str = EMAIL
) -> bool:
    async with app.state.db.engine.begin() as conn:  # this step's code may be used again
        await conn.execute(text("UPDATE identity_totp SET last_used_step = NULL"))
    return (await _login(client, "totp", totp_code(secret), email)).status_code == 200


async def test_a_whole_rotation(app: FastAPI, server: Server, job: Callable[..., Any]) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    photo = await _photo(old, headers)
    secret, codes = await enable_totp(old, headers)
    url = f"/api/v1/photos/{photo}/image"

    during = server(DURING)
    assert (await during.get(url, headers=headers)).status_code == 200
    assert await _app_code_works(app, during, secret)
    assert (await _login(during, "recovery_code", codes[0])).status_code == 200

    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "photo files: 0 encrypted, 2 reencrypted, 0 already, 0 skipped, 0 unreadable" in report
    assert "authenticator secrets: 1 resealed, 0 already, 0 unreadable" in report
    assert "0 current key, 1 previous key, 0 missing key" in report
    assert "STILL NEEDED: recovery codes of 1 account(s)" in report

    again, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "0 reencrypted, 2 already" in again
    assert "0 resealed, 1 already" in again

    # The app works, an old recovery code still does, and a wrong one is only a wrong code.
    assert await _app_code_works(app, during, secret)
    assert (await _login(during, "recovery_code", codes[1])).status_code == 200
    used = await _login(during, "recovery_code", codes[1])
    assert (used.status_code, used.json()["code"]) == (400, "invalid_code")

    async with app.state.db.engine.begin() as conn:
        await conn.execute(text("UPDATE identity_totp SET last_used_step = NULL"))
    renewed = await during.post(
        "/api/v1/users/me/mfa/recovery-codes",
        json={"password": DEFAULT_PASSWORD, "code": totp_code(secret)},
        headers=headers,
    )
    assert renewed.status_code == 200, renewed.text
    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "Nothing needs the previous key any more" in report

    new = server(AFTER)
    assert (await new.get(url, headers=headers)).status_code == 200
    assert await _app_code_works(app, new, secret)
    fresh = renewed.json()["recovery_codes"][0]
    assert (await _login(new, "recovery_code", fresh)).status_code == 200
    report, ok = await job("rotate-media-key", AFTER)
    assert ok
    assert "Everything is under the current key" in report


@pytest.mark.parametrize(
    "keys",
    [AFTER, {"media_key": PRODUCTION_MEDIA_KEY}],
    ids=["previous key removed before the job", "key changed without a new id"],
)
async def test_a_missing_key_is_a_server_fault_and_the_job_fails(
    server: Server, job: Callable[..., Any], keys: dict[str, Any], tmp_path: Path
) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    photo = await _photo(old, headers)
    secret, codes = await enable_totp(old, headers)
    files = _files(tmp_path)

    broken = server(keys)
    assert (await broken.get(f"/api/v1/photos/{photo}/image", headers=headers)).status_code == 500
    # A server fault (500 internal_error), never a 400 "wrong code".
    totp_failed = await _login(broken, "totp", totp_code(secret, 1))
    assert totp_failed.status_code == 500
    assert totp_failed.json()["code"] == "internal_error"
    code_failed = await _login(broken, "recovery_code", codes[0])
    assert code_failed.status_code == 500
    assert code_failed.json()["code"] == "internal_error"

    report, ok = await job("rotate-media-key", keys)
    assert not ok
    assert "2 unreadable" in report
    assert "1 unreadable" in report
    assert "PROBLEM" in report
    assert "Nothing needs" not in report
    assert _files(tmp_path) == files

    # Nothing was lost: with both keys the rotation goes on.
    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "2 reencrypted" in report
    assert (await _login(server(DURING), "recovery_code", codes[0])).status_code == 200


async def test_the_key_removed_while_old_recovery_codes_remain(
    app: FastAPI, server: Server, job: Callable[..., Any]
) -> None:
    old = server(BEFORE)
    secret, codes = await enable_totp(old, await register_and_login(old))
    await job("rotate-media-key", DURING)

    new = server(AFTER)
    assert await _app_code_works(app, new, secret)  # re-sealed
    failed = await _login(new, "recovery_code", codes[0])
    assert failed.status_code == 500
    assert failed.json()["code"] == "internal_error"
    report, ok = await job("rotate-media-key", AFTER)
    assert not ok
    assert "1 missing key" in report


async def test_old_recovery_codes_can_be_dropped_to_finish(
    app: FastAPI, server: Server, job: Callable[..., Any]
) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    secret, codes = await enable_totp(old, headers)
    other = await register_and_login(server(DURING), "other@example.com")
    await enable_totp(server(DURING), other)  # codes under the new key stay
    await job("rotate-media-key", DURING)

    assert await job("drop-old-recovery-codes", DURING) == (
        "10 removed, 0 account(s) skipped",
        True,
    )
    assert await job("drop-old-recovery-codes", DURING) == (
        "0 removed, 0 account(s) skipped",
        True,
    )

    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "1 current key, 0 previous key" in report
    assert "Nothing needs the previous key any more" in report
    new = server(AFTER)
    status = await new.get("/api/v1/users/me/mfa", headers=headers)
    assert (status.json()["totp"], status.json()["recovery_codes_left"]) == (True, 0)
    assert (await _login(new, "recovery_code", codes[0])).status_code == 400
    assert await _app_code_works(app, new, secret)


def test_the_command_exits_with_1_when_a_key_is_missing(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def failed(*_: object) -> tuple[str, bool]:
        return "PROBLEM", False

    monkeypatch.setattr(maintenance, "_run", failed)
    monkeypatch.setattr(maintenance, "get_settings", lambda: None)
    monkeypatch.setattr("sys.argv", ["maintenance", "rotate-media-key"])
    with pytest.raises(SystemExit) as exit_info:
        maintenance.main()
    assert exit_info.value.code == 1
    assert "PROBLEM" in capsys.readouterr().out


SWAPPED: dict[str, Any] = {"media_key": PRODUCTION_MEDIA_KEY}  # the new key under the old id


async def test_what_was_written_while_the_key_had_the_wrong_id_is_not_lost(
    app: FastAPI, server: Server, job: Callable[..., Any]
) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    old_photo = await _photo(old, headers)
    secret, codes = await enable_totp(old, headers)
    swapped = server(SWAPPED)
    new_photo = await _photo(swapped, headers)  # names id 1, but the new key wrote it
    other = await register_and_login(swapped, "other@example.com")
    other_secret, other_codes = await enable_totp(swapped, other)

    async def everything_works(client: httpx.AsyncClient, code: int) -> None:
        for photo in (old_photo, new_photo):
            image = await client.get(f"/api/v1/photos/{photo}/image", headers=headers)
            assert image.status_code == 200
        assert await _app_code_works(app, client, secret)
        assert await _app_code_works(app, client, other_secret, "other@example.com")
        assert (await _login(client, "recovery_code", codes[code])).status_code == 200
        other_login = await _login(client, "recovery_code", other_codes[code], "other@example.com")
        assert other_login.status_code == 200

    during = server(DURING)
    await everything_works(during, 0)
    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "4 reencrypted, 0 already, 0 skipped, 0 unreadable" in report
    assert "2 resealed, 0 already, 0 unreadable" in report
    await everything_works(during, 1)

    assert (await job("drop-old-recovery-codes", DURING))[1]
    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "0 reencrypted, 4 already" in report
    assert "Nothing needs the previous key any more" in report
    new = server(AFTER)
    for photo in (old_photo, new_photo):
        image = await new.get(f"/api/v1/photos/{photo}/image", headers=headers)
        assert image.status_code == 200
    assert await _app_code_works(app, new, secret)
    assert await _app_code_works(app, new, other_secret, "other@example.com")
    report, ok = await job("rotate-media-key", AFTER)
    assert ok
    assert "Everything is under the current key" in report


@pytest.mark.parametrize("first_id", [1, 2], ids=["ids swapped", "second rotation, ids copied"])
async def test_a_file_under_the_current_id_but_the_previous_key_is_not_already_done(
    app: FastAPI, server: Server, job: Callable[..., Any], first_id: int
) -> None:
    """What the previous key wrote names the id the current key has now: photos and secrets are
    repaired, and the recovery codes, which cannot be, count as the previous key's."""
    new_key: dict[str, Any] = {"media_key": PRODUCTION_MEDIA_KEY, "media_key_id": first_id}
    both = {
        **new_key,
        "media_key_previous": DEV_MEDIA_KEY,
        "media_key_previous_id": 3 - first_id,
    }
    old = server({"media_key": DEV_MEDIA_KEY, "media_key_id": first_id})
    headers = await register_and_login(old)
    await _photo(old, headers)
    secret, codes = await enable_totp(old, headers)

    report, ok = await job("rotate-media-key", both)
    assert ok
    assert "2 reencrypted, 0 already" in report
    assert "1 resealed, 0 already" in report
    assert "STILL NEEDED: recovery codes of 1 account(s)" in report
    report, ok = await job("rotate-media-key", both)
    assert ok
    assert "0 resealed, 1 already" in report
    assert "STILL NEEDED: recovery codes of 1 account(s)" in report
    assert (await _login(server(both), "recovery_code", codes[0])).status_code == 200

    # The previous key removed all the same: a problem, never a wrong code.
    report, ok = await job("rotate-media-key", new_key)
    assert not ok
    assert "1 missing key" in report
    assert "PROBLEM" in report
    failed = await _login(server(new_key), "recovery_code", codes[1])
    assert failed.status_code == 500
    assert failed.json()["code"] == "internal_error"
    assert await _app_code_works(app, server(new_key), secret)


async def _codes_by_key(app: FastAPI) -> dict[int, int]:
    async with app.state.db.engine.connect() as conn:
        rows = await conn.execute(
            text("SELECT key_id, count(*) FROM identity_recovery_codes GROUP BY key_id")
        )
        return {row[0]: row[1] for row in rows}


async def test_relabelling_one_accounts_codes_leaves_the_others_alone(
    app: FastAPI, server: Server, job: Callable[..., Any]
) -> None:
    """The new key got the old one's id. Only the account from before has mislabelled codes; the
    codes another account made with the new key are right and must survive the clean-up."""
    both = {
        **SWAPPED,
        "media_key_previous": DEV_MEDIA_KEY,
        "media_key_previous_id": 2,
    }
    old = server(BEFORE)
    _, old_codes = await enable_totp(old, await register_and_login(old))
    during = server(both)
    other = await register_and_login(during, "other@example.com")
    _, new_codes = await enable_totp(during, other)

    report, ok = await job("rotate-media-key", both)
    assert ok
    assert "1 current key, 1 previous key, 0 missing key" in report
    assert await _codes_by_key(app) == {1: 10, 2: 10}

    assert await job("drop-old-recovery-codes", both) == ("10 removed, 0 account(s) skipped", True)
    login = await _login(during, "recovery_code", new_codes[0], "other@example.com")
    assert login.status_code == 200
    assert (await _login(during, "recovery_code", old_codes[0])).status_code == 400


async def test_codes_renewed_before_the_job_keep_the_new_keys_id(
    app: FastAPI, server: Server, job: Callable[..., Any]
) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    secret, _ = await enable_totp(old, headers)
    async with app.state.db.engine.begin() as conn:  # this step's code may be used again
        await conn.execute(text("UPDATE identity_totp SET last_used_step = NULL"))
    renewed = await server(DURING).post(
        "/api/v1/users/me/mfa/recovery-codes",
        json={"password": DEFAULT_PASSWORD, "code": totp_code(secret)},
        headers=headers,
    )
    assert renewed.status_code == 200, renewed.text

    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "authenticator secrets: 1 resealed" in report
    assert "Nothing needs the previous key any more" in report
    assert await _codes_by_key(app) == {2: 10}


async def test_the_command_exits_with_1_when_only_the_id_is_wrong(
    app: FastAPI,
    server: Server,
    database_url: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    new = server(AFTER)
    await enable_totp(new, await register_and_login(new))
    async with app.state.db.engine.begin() as conn:
        await conn.execute(text("DELETE FROM identity_recovery_codes"))  # only the secret is left
    settings = make_settings(database_url=database_url, media_dir=str(tmp_path), **SWAPPED)
    monkeypatch.setattr(maintenance, "get_settings", lambda: settings)
    monkeypatch.setattr("sys.argv", ["maintenance", "rotate-media-key"])
    with pytest.raises(SystemExit) as exit_info:
        await asyncio.to_thread(maintenance.main)
    assert exit_info.value.code == 1
    out = capsys.readouterr().out
    assert "0 unreadable, 1 wrong id" in out
    assert "0 missing key" in out


async def test_codes_are_not_dropped_before_the_app_secret_is_resealed(
    server: Server, job: Callable[..., Any]
) -> None:
    old = server(BEFORE)
    _, codes = await enable_totp(old, await register_and_login(old))

    for keys in (AFTER, DURING):  # the previous key removed, or the rotation not run yet
        report, ok = await job("drop-old-recovery-codes", keys)
        assert not ok
        assert "0 removed, 1 account(s) skipped" in report
    assert (await _login(server(DURING), "recovery_code", codes[0])).status_code == 200


async def test_codes_are_not_dropped_when_the_id_line_is_lost_after_a_rotation(
    server: Server, job: Callable[..., Any]
) -> None:
    new = server(AFTER)
    _, codes = await enable_totp(new, await register_and_login(new))

    for _ in range(2):  # also after the job
        report, ok = await job("drop-old-recovery-codes", SWAPPED)
        assert not ok
        assert "0 removed, 1 account(s) skipped" in report
        assert not (await job("rotate-media-key", SWAPPED))[1]
    assert (await _login(server(AFTER), "recovery_code", codes[0])).status_code == 200


async def test_a_lost_id_line_is_named_and_changes_no_secret(
    app: FastAPI, server: Server, job: Callable[..., Any]
) -> None:
    new = server(AFTER)
    secret, _ = await enable_totp(new, await register_and_login(new))

    async def sealed() -> bytes:
        async with app.state.db.engine.begin() as conn:
            found = await conn.execute(text("SELECT secret_sealed FROM identity_totp"))
            return bytes(found.scalar_one())

    before = await sealed()
    report, ok = await job("rotate-media-key", SWAPPED)
    assert not ok
    assert "0 resealed, 0 already, 0 unreadable, 1 wrong id" in report
    assert "Put the right BUDDY_MEDIA_KEY_ID back" in report
    assert report.endswith("Remove no key until this is solved.")
    assert await sealed() == before

    assert (await job("rotate-media-key", AFTER))[1]
    assert await _app_code_works(app, server(AFTER), secret)


async def _damage_one(client: httpx.AsyncClient, root: Path) -> tuple[Path, str]:
    """One of two files of a new photo changed by a bit; its path and the photo's id."""
    photo = await _photo(client, await register_and_login(client))
    path, data = next(iter(_files(root).items()))
    path.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
    return path, photo


async def test_one_unreadable_photo_is_a_problem(
    server: Server, job: Callable[..., Any], tmp_path: Path
) -> None:
    await _damage_one(server(BEFORE), tmp_path)

    for command in ("rotate-media-key", "encrypt-photos"):
        report, ok = await job(command, BEFORE)
        assert not ok
        assert "1 already, 0 skipped, 1 unreadable" in report
        assert "PROBLEM" in report
    assert "the new version is already running" in report  # encrypt-photos, in a deploy

    # The verdict on the previous key comes with the problem.
    report, ok = await job("rotate-media-key", DURING)
    assert not ok
    assert "PROBLEM" in report
    assert "Apart from the unreadable photo files, nothing needs a previous key" in report
    assert "may need a key that is not configured" in report
    await enable_totp(server(BEFORE), await register_and_login(server(BEFORE), "b@example.com"))
    report, ok = await job("rotate-media-key", DURING)
    assert not ok
    assert "PROBLEM" in report
    assert "STILL NEEDED: recovery codes of 1 account(s)" in report


async def test_the_command_names_an_unreadable_photo_on_stderr(
    server: Server, database_url: str, tmp_path: Path
) -> None:
    path, photo = await _damage_one(server(BEFORE), tmp_path)
    settings = make_settings()
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        "buddy_coach.maintenance",
        "rotate-media-key",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env={
            **os.environ,
            "BUDDY_ENVIRONMENT": "test",
            "BUDDY_DATABASE_URL": database_url,
            "BUDDY_JWT_SECRET": settings.jwt_secret.get_secret_value(),
            "BUDDY_MEDIA_KEY": DEV_MEDIA_KEY,
            "BUDDY_MEDIA_DIR": str(tmp_path),
        },
    )
    out, err = await process.communicate()
    assert process.returncode == 1
    assert b"PROBLEM" in out
    assert photo.encode() not in out
    [line] = err.decode().strip().splitlines()
    logged = json.loads(line)
    assert (logged["msg"], logged["user_id"], logged["photo_id"]) == (
        "photo_unreadable",
        path.parent.name,
        photo,
    )


async def test_a_pending_enrolment_survives_the_rotation(
    server: Server, job: Callable[..., Any]
) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    started = await old.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert "1 resealed" in report

    confirmed = await server(AFTER).post(
        "/api/v1/users/me/mfa/totp/confirm",
        json={"code": totp_code(started.json()["secret"])},
        headers=headers,
    )
    assert confirmed.status_code == 200, confirmed.text


async def test_a_new_enrolment_during_the_job_is_not_overwritten(
    app: FastAPI, server: Server
) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    await old.post(
        "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    settings = make_settings(**DURING)
    keys = media_derived_keyring(settings, TOTP_KEY_LABEL)
    async with app.state.db.session_factory() as enrolling, app.state.db.session_factory() as own:
        [user_id] = await IdentityRepository(enrolling).totp_user_ids()
        newer = seal(keys, b"NEWERSECRET", user_id.bytes)
        assert await IdentityRepository(enrolling).put_totp(user_id, newer, datetime.now(UTC))
        service = IdentityService(own, settings, InProcessEventBus())
        job = asyncio.create_task(service.reseal_totp_secrets())
        done, _ = await asyncio.wait({job}, timeout=1)
        assert not done  # waits for the row
        await enrolling.commit()
        assert await job == {"already": 1}
        factor = await IdentityRepository(own).get_totp(user_id)
        assert factor is not None
        assert unseal(keys, factor.secret_sealed, user_id.bytes) == b"NEWERSECRET"


async def _chat(client: httpx.AsyncClient, headers: dict[str, str], message: str) -> None:
    sent = await client.post("/api/v1/coach/chat", json={"message": message}, headers=headers)
    assert sent.status_code == 200, sent.text


async def _said(client: httpx.AsyncClient, headers: dict[str, str]) -> list[str]:
    page = (await client.get("/api/v1/coach/conversation", headers=headers)).json()
    return [turn["message"] for turn in page["turns"]]


async def test_conversations_with_the_coach_are_rotated(
    app: FastAPI, server: Server, job: Callable[..., Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(maintenance.ConversationService.reseal, "__defaults__", (2,))  # batches
    old = server(BEFORE)
    ana = await register_and_login(old)
    ben = await register_and_login(old, "ben@example.com")
    for headers in (ana, ben):
        await allow_ai_coach(old, headers)
    for i in range(4):
        await _chat(old, ana, f"question {i}")
    await _chat(old, ana, "my chest hurts")
    await _chat(old, ben, "Ben's question")
    async with app.state.db.engine.begin() as conn:  # one the coach could not answer
        await conn.execute(
            text(
                "UPDATE coach_turns SET agent = NULL, replied_at = NULL, reply_sealed = NULL "
                "WHERE position = 2"
            )
        )
    all_said = [*(f"question {i}" for i in range(4)), "my chest hurts"]
    during = server(DURING)
    assert await _said(during, ana) == all_said
    await _chat(during, ben, "after the change")

    report, ok = await job("rotate-media-key", DURING)
    assert ok
    counts = "exchanges with the coach: {}, 0 unreadable, 0 wrong id"
    assert counts.format("6 resealed, 1 already") in report
    assert "Nothing needs the previous key any more" in report
    report, ok = await job("rotate-media-key", DURING)
    assert ok
    assert counts.format("0 resealed, 7 already") in report

    new = server(AFTER)
    assert await _said(new, ana) == all_said
    assert await _said(new, ben) == ["Ben's question", "after the change"]
    page = (await new.get("/api/v1/coach/conversation", headers=ana)).json()
    assert page["flag"]["safety_category"] == "emergency"
    assert page["turns"][1]["reply"] is None
    report, ok = await job("rotate-media-key", AFTER)
    assert ok
    assert "Everything is under the current key" in report


async def test_a_key_removed_before_the_conversations_were_rotated_is_a_problem(
    server: Server, job: Callable[..., Any]
) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    await allow_ai_coach(old, headers)
    await _chat(old, headers, "hello")

    report, ok = await job("rotate-media-key", AFTER)
    assert not ok
    assert "exchanges with the coach: 0 resealed, 0 already, 1 unreadable" in report
    assert "PROBLEM" in report
    assert report.endswith("Remove no key until this is solved.")

    assert (await job("rotate-media-key", DURING))[1]  # nothing was lost
    assert await _said(server(AFTER), headers) == ["hello"]


async def test_an_answer_stored_during_the_rotation_is_kept(app: FastAPI, server: Server) -> None:
    old = server(BEFORE)
    headers = await register_and_login(old)
    await allow_ai_coach(old, headers)
    await _chat(old, headers, "hello")
    settings = make_settings(**DURING)
    async with app.state.db.session_factory() as answering, app.state.db.session_factory() as own:
        await answering.execute(text("UPDATE coach_turns SET language = 'de'"))  # holds the row
        service = maintenance.ConversationService(own, settings, now=maintenance.get_clock())
        job = asyncio.create_task(service.reseal())
        done, _ = await asyncio.wait({job}, timeout=1)
        assert not done  # waits for the row
        await answering.commit()
        assert await job == {"resealed": 1}
    page = (await server(AFTER).get("/api/v1/coach/conversation", headers=headers)).json()
    assert [(t["message"], t["language"]) for t in page["turns"]] == [("hello", "de")]
