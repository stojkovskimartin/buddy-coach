"""The nightly jobs: purge of expired meal photos and sweep of photo folders without an account."""

from __future__ import annotations

import io
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image
from sqlalchemy import text

from buddy_coach.core.deps import get_clock
from buddy_coach.core.security import media_keyring
from buddy_coach.maintenance import (
    encrypt_photos,
    purge_attempts,
    purge_meal_photos,
    sweep_photo_folders,
)
from buddy_coach.media.deps import get_photo_storage
from buddy_coach.media.storage import MAGIC, EncryptedPhotoStorage, LocalPhotoStorage
from tests.support import DEFAULT_PASSWORD, VALID_PROFILE, register_and_login

pytestmark = pytest.mark.integration

URL = "/api/v1/photos"
UPLOADED_AT = datetime(2026, 11, 18, 23, 30, tzinfo=UTC)  # 19 Nov in Zurich


@pytest.fixture(autouse=True)
def storage(app: FastAPI, tmp_path: Path) -> Iterator[EncryptedPhotoStorage]:
    store = EncryptedPhotoStorage(
        LocalPhotoStorage(str(tmp_path)), media_keyring(app.state.settings)
    )
    app.dependency_overrides[get_clock] = lambda: lambda: UPLOADED_AT
    app.dependency_overrides[get_photo_storage] = lambda: store
    yield store
    app.dependency_overrides.pop(get_clock, None)
    app.dependency_overrides.pop(get_photo_storage, None)


def _files(root: Path) -> list[str]:
    return sorted(p.name for p in root.rglob("*.jpg"))


def _folders(root: Path) -> set[str]:
    return {p.name for p in root.iterdir() if p.is_dir()}


def _jpeg() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (300, 300), "green").save(out, format="JPEG")
    return out.getvalue()


async def _upload(client: httpx.AsyncClient, headers: dict[str, str], kind: str) -> str:
    response = await client.post(
        URL,
        params={"kind": kind},
        content=_jpeg(),
        headers={**headers, "Content-Type": "image/jpeg"},
    )
    assert response.status_code == 201, response.text
    photo_id: str = response.json()["id"]
    return photo_id


async def _athlete(client: httpx.AsyncClient, email: str) -> dict[str, str]:
    headers = await register_and_login(client, email)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    return headers


async def _ids(client: httpx.AsyncClient, headers: dict[str, str]) -> set[str]:
    photos = (
        await client.get(URL, params={"from": "2026-11-01", "to": "2026-11-30"}, headers=headers)
    ).json()
    return {p["id"] for p in photos}


async def test_purge_removes_only_meal_photos_past_the_retention_period(
    app: FastAPI, client: httpx.AsyncClient, storage: EncryptedPhotoStorage, tmp_path: Path
) -> None:
    headers = await _athlete(client, "athlete@example.com")
    meal = await _upload(client, headers, "meal")
    progress = await _upload(client, headers, "progress")
    settings, database = app.state.settings, app.state.db

    # 90 days after 19 Nov is 17 Feb: still kept on that day (in Zurich), gone the day after.
    last_day = datetime(2027, 2, 17, 12, 0, tzinfo=UTC)
    assert await purge_meal_photos(settings, database, storage, lambda: last_day) == 0
    assert await _ids(client, headers) == {meal, progress}

    next_day = datetime(2027, 2, 17, 23, 30, tzinfo=UTC)  # already 18 Feb in Zurich
    assert await purge_meal_photos(settings, database, storage, lambda: next_day) == 1
    assert await _ids(client, headers) == {progress}
    assert [name for name in _files(tmp_path) if meal in name] == []
    assert len([name for name in _files(tmp_path) if progress in name]) == 2


async def test_sweep_removes_folders_without_an_account_only(
    app: FastAPI, client: httpx.AsyncClient, storage: EncryptedPhotoStorage, tmp_path: Path
) -> None:
    headers = await _athlete(client, "athlete@example.com")
    kept = await _upload(client, headers, "progress")
    orphan = uuid.uuid4()
    await storage.put(orphan, uuid.uuid4(), b"full", b"thumb")
    (tmp_path / "not-a-user").mkdir()  # anything else in the folder is left alone

    assert await sweep_photo_folders(app.state.settings, app.state.db, storage) == 1
    assert await sweep_photo_folders(app.state.settings, app.state.db, storage) == 0

    assert str(orphan) not in _folders(tmp_path)
    assert "not-a-user" in _folders(tmp_path)
    assert await _ids(client, headers) == {kept}
    assert len(_files(tmp_path)) == 2


async def test_a_folder_that_cannot_be_removed_is_not_counted(
    app: FastAPI, storage: EncryptedPhotoStorage, tmp_path: Path
) -> None:
    class Stuck(LocalPhotoStorage):
        async def delete_user(self, user_id: uuid.UUID) -> None:
            raise PermissionError("denied")

    await storage.put(uuid.uuid4(), uuid.uuid4(), b"full", b"thumb")

    stuck = Stuck(str(tmp_path))
    assert await sweep_photo_folders(app.state.settings, app.state.db, stuck) == 0
    assert len(_files(tmp_path)) == 2


async def test_encrypt_photos_encrypts_plain_files_of_existing_photos_once(
    app: FastAPI, client: httpx.AsyncClient, storage: EncryptedPhotoStorage, tmp_path: Path
) -> None:
    headers = await _athlete(client, "athlete@example.com")
    legacy = await _upload(client, headers, "progress")
    current = await _upload(client, headers, "meal")
    (user_id,) = _folders(tmp_path)
    plain = LocalPhotoStorage(str(tmp_path))
    jpeg = _jpeg()
    # Files from before encryption: plain JPEGs, with a record and without one.
    await plain.put(uuid.UUID(user_id), uuid.UUID(legacy), jpeg, jpeg)
    orphan = uuid.uuid4()
    await plain.put(uuid.UUID(user_id), orphan, jpeg, jpeg)
    settings, database = app.state.settings, app.state.db

    first = await encrypt_photos(settings, database, storage)
    assert dict(first) == {"encrypted": 2, "already": 2, "skipped": 2}
    second = await encrypt_photos(settings, database, storage)
    assert dict(second) == {"already": 4, "skipped": 2}

    folder = tmp_path / user_id
    for photo_id in (legacy, current):
        assert (folder / f"{photo_id}.jpg").read_bytes().startswith(MAGIC)
        assert (folder / f"{photo_id}_thumb.jpg").read_bytes().startswith(MAGIC)
    assert (folder / f"{orphan}.jpg").read_bytes() == jpeg  # no record: left alone
    assert not list(folder.glob("*.tmp"))
    image = await client.get(f"{URL}/{legacy}/image", headers=headers)
    assert image.content == jpeg


async def test_encrypt_photos_with_nothing_stored(
    app: FastAPI, storage: EncryptedPhotoStorage
) -> None:
    assert sum((await encrypt_photos(app.state.settings, app.state.db, storage)).values()) == 0


async def test_purge_removes_only_stale_unconfirmed_totp_secrets(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    # Start TOTP enrolment for three accounts: stale pending, restarted pending, and confirmed.
    stale_headers = await _athlete(client, "stale@example.com")
    restarted_headers = await _athlete(client, "restarted@example.com")
    confirmed_headers = await _athlete(client, "confirmed@example.com")

    for hdrs in (stale_headers, restarted_headers, confirmed_headers):
        resp = await client.post(
            "/api/v1/users/me/mfa/totp", json={"password": DEFAULT_PASSWORD}, headers=hdrs
        )
        assert resp.status_code == 200, resp.text

    now = UPLOADED_AT
    old = now - timedelta(days=2)
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE identity_totp SET created_at = :old"),
            {"old": old},
        )
        confirmed_id = (await client.get("/api/v1/users/me", headers=confirmed_headers)).json()[
            "id"
        ]
        await conn.execute(
            text("UPDATE identity_totp SET confirmed_at = :old WHERE user_id = CAST(:uid AS uuid)"),
            {"old": old, "uid": confirmed_id},
        )

    # Restarting enrolment must refresh created_at so the immediate purge keeps it.
    assert (
        await client.post(
            "/api/v1/users/me/mfa/totp",
            json={"password": DEFAULT_PASSWORD},
            headers=restarted_headers,
        )
    ).status_code == 200

    # At UPLOADED_AT, only the untouched stale unconfirmed secret is removed.
    assert await purge_attempts(app.state.settings, app.state.db, lambda: now) == 1
    stale_id = (await client.get("/api/v1/users/me", headers=stale_headers)).json()["id"]
    restarted_id = (await client.get("/api/v1/users/me", headers=restarted_headers)).json()["id"]
    async with app.state.db.engine.connect() as conn:
        remaining = {
            str(uid)
            for uid in (await conn.execute(text("SELECT user_id FROM identity_totp"))).scalars()
        }
    assert stale_id not in remaining
    assert restarted_id in remaining
    assert confirmed_id in remaining
