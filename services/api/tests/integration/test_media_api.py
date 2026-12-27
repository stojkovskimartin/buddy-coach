"""Photos with a frozen clock (19 Nov in Zurich) and files in a temporary folder."""

from __future__ import annotations

import asyncio
import io
import logging
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image

from buddy_coach.core.deps import get_clock
from buddy_coach.media import domain
from buddy_coach.media.deps import get_photo_storage
from buddy_coach.media.domain import MAX_UPLOAD_BYTES
from buddy_coach.media.storage import LocalPhotoStorage
from tests.support import VALID_PROFILE, register_and_login

pytestmark = pytest.mark.integration

URL = "/api/v1/photos"


@pytest.fixture(autouse=True)
def setup(app: FastAPI, tmp_path: Path) -> Iterator[Path]:
    now = {"at": datetime(2026, 11, 18, 23, 30, tzinfo=UTC)}
    app.state.now = now
    app.dependency_overrides[get_clock] = lambda: lambda: now["at"]
    # The app's own storage (encrypted), with its files in the temporary folder.
    settings = app.state.settings.model_copy(update={"media_dir": str(tmp_path)})
    app.dependency_overrides[get_photo_storage] = lambda: get_photo_storage(settings)
    yield tmp_path
    app.dependency_overrides.pop(get_clock, None)
    app.dependency_overrides.pop(get_photo_storage, None)


def _files(root: Path) -> list[str]:
    return sorted(p.name for p in root.rglob("*.jpg"))


def _owner_folder(root: Path) -> str:
    (folder,) = [p.name for p in root.iterdir() if p.is_dir()]
    return folder


def _contents(root: Path) -> list[bytes]:
    return [p.read_bytes() for p in sorted(root.rglob("*.jpg"))]


def _jpeg(size: tuple[int, int] = (2000, 1500)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, "green").save(out, format="JPEG")
    return out.getvalue()


async def _athlete(client: httpx.AsyncClient, email: str = "athlete@example.com") -> dict[str, str]:
    headers = await register_and_login(client, email)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    return headers


async def _upload(
    client: httpx.AsyncClient, headers: dict[str, str], kind: str, data: bytes
) -> httpx.Response:
    return await client.post(
        URL, params={"kind": kind}, content=data, headers={**headers, "Content-Type": "image/jpeg"}
    )


async def test_upload_list_download_and_delete(client: httpx.AsyncClient, setup: Path) -> None:
    headers = await _athlete(client)
    created = await _upload(client, headers, "progress", _jpeg())
    assert created.status_code == 201
    photo = created.json()
    assert (photo["kind"], photo["day"], photo["width"], photo["height"]) == (
        "progress",
        "2026-11-19",
        1280,
        960,
    )

    listed = (await client.get(URL, params={"kind": "progress"}, headers=headers)).json()
    assert [p["id"] for p in listed] == [photo["id"]]

    image = await client.get(
        f"{URL}/{photo['id']}/image", params={"size": "thumb"}, headers=headers
    )
    assert image.headers["content-type"] == "image/jpeg"
    assert image.headers["cache-control"] == "private, no-store"
    with Image.open(io.BytesIO(image.content)) as thumb:
        assert max(thumb.size) == 320

    assert len(_files(setup)) == 2
    assert (await client.delete(f"{URL}/{photo['id']}", headers=headers)).status_code == 204
    assert _files(setup) == []
    assert (await client.get(f"{URL}/{photo['id']}/image", headers=headers)).status_code == 404


async def test_a_new_avatar_replaces_the_old_one(
    app: FastAPI, client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client)
    first = (await _upload(client, headers, "avatar", _jpeg((300, 300)))).json()
    second = (await _upload(client, headers, "avatar", _jpeg((300, 300)))).json()
    listed = (await client.get(URL, params={"kind": "avatar"}, headers=headers)).json()
    assert [p["id"] for p in listed] == [second["id"]]
    app.state.now["at"] = datetime(2028, 1, 1, tzinfo=UTC)  # the avatar is not tied to a period
    later = (await client.get(URL, params={"kind": "avatar"}, headers=headers)).json()
    assert [p["id"] for p in later] == [second["id"]]
    assert not any(first["id"] in name for name in _files(setup))


async def test_meal_photos_expire_but_progress_photos_stay(
    app: FastAPI, client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client)
    old_meal = (await _upload(client, headers, "meal", _jpeg((300, 300)))).json()
    progress = (await _upload(client, headers, "progress", _jpeg((300, 300)))).json()
    app.state.now["at"] = datetime(2027, 3, 1, 12, 0, tzinfo=UTC)  # more than 90 days later
    await _upload(client, headers, "meal", _jpeg((300, 300)))
    everything = (
        await client.get(URL, params={"from": "2026-11-01", "to": "2027-03-01"}, headers=headers)
    ).json()
    ids = {p["id"] for p in everything}
    assert old_meal["id"] not in ids
    assert progress["id"] in ids
    assert not any(old_meal["id"] in name for name in _files(setup))  # its files are gone too


async def test_photos_are_private_and_validated(client: httpx.AsyncClient) -> None:
    owner = await _athlete(client)
    other = await _athlete(client, "other@example.com")
    photo = (await _upload(client, owner, "meal", _jpeg((300, 300)))).json()
    assert (await client.get(f"{URL}/{photo['id']}/image", headers=other)).status_code == 404
    assert (await client.delete(f"{URL}/{photo['id']}", headers=other)).status_code == 404
    assert (await client.get(URL, headers=other)).json() == []

    assert (await _upload(client, owner, "meal", b"<svg></svg>")).status_code == 422
    assert (await _upload(client, owner, "selfie", _jpeg((300, 300)))).status_code == 422
    too_big = await _upload(client, owner, "meal", b"\0" * (MAX_UPLOAD_BYTES + 1))
    assert too_big.status_code == 413
    assert too_big.json()["code"] == "payload_too_large"

    async def chunks():  # no Content-Length: the cap applies while streaming
        for _ in range(11):
            yield b"\0" * (1024 * 1024)

    streamed = await client.post(URL, params={"kind": "meal"}, content=chunks(), headers=owner)
    assert streamed.status_code == 413


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", URL),
        ("POST", f"{URL}?kind=meal"),
        ("GET", f"{URL}/00000000-0000-0000-0000-000000000000/image"),
    ],
)
async def test_photos_need_authentication(
    client: httpx.AsyncClient, method: str, path: str
) -> None:
    assert (await client.request(method, path)).status_code == 401


async def test_files_on_disk_are_encrypted_and_the_image_is_still_a_jpeg(
    client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client)
    photo = (await _upload(client, headers, "progress", _jpeg((600, 400)))).json()

    on_disk = _contents(setup)
    assert len(on_disk) == 2
    for data in on_disk:
        assert not data.startswith(b"\xff\xd8")
        assert data.startswith(b"BCE1\x01")

    for size, edge in (("full", 600), ("thumb", 320)):
        image = await client.get(
            f"{URL}/{photo['id']}/image", params={"size": size}, headers=headers
        )
        assert image.status_code == 200
        assert image.headers["content-type"] == "image/jpeg"
        assert image.content.startswith(b"\xff\xd8\xff")
        with Image.open(io.BytesIO(image.content)) as decoded:
            assert max(decoded.size) == edge


async def test_the_21st_meal_photo_of_a_day_is_refused_before_it_is_read(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    small = _jpeg((64, 64))
    for _ in range(20):
        assert (await _upload(client, headers, "meal", small)).status_code == 201

    refused = await _upload(client, headers, "meal", b"not even a photo")  # never read: 429
    assert refused.status_code == 429
    assert refused.headers["content-type"] == "application/problem+json"
    body = refused.json()
    assert (body["code"], body["limit"]) == ("photo_quota_exceeded", 20)
    assert "20 meal photos per day" in body["detail"]

    # Other kinds have their own limit; the next day (in the user's time zone) starts afresh.
    assert (await _upload(client, headers, "progress", small)).status_code == 201
    app.state.now["at"] = datetime(2026, 11, 19, 23, 30, tzinfo=UTC)  # 20 Nov in Zurich
    assert (await _upload(client, headers, "meal", small)).status_code == 201
    # Another user is not affected.
    other = await _athlete(client, "other@example.com")
    app.state.now["at"] = datetime(2026, 11, 18, 23, 30, tzinfo=UTC)
    assert (await _upload(client, other, "meal", small)).status_code == 201


async def test_the_account_total_counts_every_kind_and_day(
    app: FastAPI, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(domain, "MAX_PHOTOS_PER_USER", 3)
    headers = await _athlete(client)
    small = _jpeg((64, 64))
    assert (await _upload(client, headers, "meal", small)).status_code == 201
    assert (await _upload(client, headers, "progress", small)).status_code == 201
    app.state.now["at"] = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)
    assert (await _upload(client, headers, "meal", small)).status_code == 201

    refused = await _upload(client, headers, "progress", small)
    assert refused.status_code == 429
    assert (refused.json()["code"], refused.json()["limit"]) == ("photo_quota_exceeded", 3)


async def test_uploads_at_the_same_moment_cannot_pass_the_limit_together(
    client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client)
    small = _jpeg((64, 64))
    for _ in range(18):
        assert (await _upload(client, headers, "meal", small)).status_code == 201

    # All four pass the first check (18 of 20); the lock lets only two of them in.
    results = await asyncio.gather(*(_upload(client, headers, "meal", small) for _ in range(4)))

    assert sorted(r.status_code for r in results) == [201, 201, 429, 429]
    assert len(_files(setup)) == 2 * 20  # the refused uploads' files are removed again
    listed = (await client.get(URL, params={"kind": "meal"}, headers=headers)).json()
    assert len(listed) == 20


async def _upload_with_id(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    kind: str,
    data: bytes,
    client_id: uuid.UUID,
) -> httpx.Response:
    return await client.post(
        URL,
        params={"kind": kind, "id": str(client_id)},
        content=data,
        headers={**headers, "Content-Type": "image/jpeg"},
    )


async def test_retry_with_same_id_returns_existing_photo_even_at_quota(
    client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client)
    small = _jpeg((64, 64))
    for _ in range(19):
        assert (await _upload(client, headers, "meal", small)).status_code == 201

    client_id = uuid.uuid4()
    first = await _upload_with_id(client, headers, "meal", small, client_id)
    assert first.status_code == 201
    photo = first.json()

    # Retrying photo #20/20 returns the existing photo before quota or body checks.
    replay = await _upload_with_id(client, headers, "meal", b"not even a photo", client_id)
    assert replay.status_code == 201
    assert replay.json() == photo
    assert len(_files(setup)) == 2 * 20


async def test_concurrent_uploads_with_same_id_store_once_without_deleting_files(
    client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client)
    small = _jpeg((64, 64))
    client_id = uuid.uuid4()

    results = await asyncio.gather(
        *(_upload_with_id(client, headers, "meal", small, client_id) for _ in range(4))
    )

    assert [r.status_code for r in results] == [201, 201, 201, 201]
    ids = {r.json()["id"] for r in results}
    assert len(ids) == 1
    photo_id = next(iter(ids))
    assert len(_files(setup)) == 2
    img = await client.get(f"{URL}/{photo_id}/image", headers=headers)
    assert img.status_code == 200
    assert img.content.startswith(b"\xff\xd8\xff")


async def test_same_upload_id_is_scoped_per_user(client: httpx.AsyncClient) -> None:
    owner = await _athlete(client)
    other = await _athlete(client, "other@example.com")
    small = _jpeg((64, 64))
    client_id = uuid.uuid4()

    first = await _upload_with_id(client, owner, "meal", small, client_id)
    second = await _upload_with_id(client, other, "meal", small, client_id)

    assert first.status_code == 201
    assert second.status_code == 201
    assert first.json()["id"] != second.json()["id"]


async def test_reusing_upload_id_for_another_kind_returns_409(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    small = _jpeg((64, 64))
    client_id = uuid.uuid4()

    assert (await _upload_with_id(client, headers, "meal", small, client_id)).status_code == 201
    conflict = await _upload_with_id(client, headers, "progress", small, client_id)
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "conflict"


async def test_retrying_deleted_photo_id_recreates_it(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    small = _jpeg((64, 64))
    client_id = uuid.uuid4()

    first = (await _upload_with_id(client, headers, "meal", small, client_id)).json()
    assert (await client.delete(f"{URL}/{first['id']}", headers=headers)).status_code == 204
    second = await _upload_with_id(client, headers, "meal", small, client_id)
    assert second.status_code == 201
    assert second.json()["id"] == first["id"]


async def test_meal_photos_past_retention_do_not_count_towards_the_total(
    app: FastAPI, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(domain, "MAX_PHOTOS_PER_USER", 1)
    headers = await _athlete(client)
    small = _jpeg((64, 64))
    assert (await _upload(client, headers, "meal", small)).status_code == 201
    assert (await _upload(client, headers, "progress", small)).status_code == 429

    # 91 days later the meal photo is past retention (still stored until the next upload).
    app.state.now["at"] = datetime(2027, 2, 18, 12, 0, tzinfo=UTC)
    assert (await _upload(client, headers, "progress", small)).status_code == 201


async def test_a_plain_file_is_a_logged_500_once_plain_reads_are_off(
    app: FastAPI, client: httpx.AsyncClient, setup: Path, caplog: pytest.LogCaptureFixture
) -> None:
    headers = await _athlete(client)
    photo_id = (await _upload(client, headers, "progress", _jpeg((64, 64)))).json()["id"]
    owner = uuid.UUID(_owner_folder(setup))
    plain = _jpeg((64, 64))
    await LocalPhotoStorage(str(setup)).put(owner, uuid.UUID(photo_id), plain, plain)
    strict = app.state.settings.model_copy(
        update={"media_dir": str(setup), "media_read_plaintext": False}
    )
    app.dependency_overrides[get_photo_storage] = lambda: get_photo_storage(strict)

    with caplog.at_level(logging.ERROR):
        response = await client.get(f"{URL}/{photo_id}/image", headers=headers)

    assert response.status_code == 500
    assert response.json()["code"] == "photo_unreadable"
    assert [
        (r.message, r.__dict__.get("user_id"), r.__dict__.get("photo_id"))
        for r in caplog.records
        if r.message == "photo_unreadable"
    ] == [("photo_unreadable", str(owner), photo_id)]
