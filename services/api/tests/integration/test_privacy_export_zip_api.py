"""The data export as a ZIP with the photos, decrypted (ADR-0019)."""

from __future__ import annotations

import io
import json
import uuid
import zipfile
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image

from buddy_coach.core.deps import get_clock
from buddy_coach.media.deps import get_photo_storage
from tests.support import VALID_PROFILE, register_and_login

pytestmark = pytest.mark.integration

API = "/api/v1"
ZIP_URL = f"{API}/privacy/export.zip"
NOW = datetime(2026, 11, 19, 9, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def setup(app: FastAPI, tmp_path: Path) -> Iterator[Path]:
    app.dependency_overrides[get_clock] = lambda: lambda: NOW
    # The app's own storage (encrypted), with its files in the temporary folder.
    settings = app.state.settings.model_copy(update={"media_dir": str(tmp_path)})
    app.dependency_overrides[get_photo_storage] = lambda: get_photo_storage(settings)
    yield tmp_path
    app.dependency_overrides.clear()


def _jpeg(colour: str) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (400, 300), colour).save(out, format="JPEG")
    return out.getvalue()


async def _athlete(client: httpx.AsyncClient, email: str) -> dict[str, str]:
    headers = await register_and_login(client, email)
    profile = await client.put(f"{API}/profile", json=VALID_PROFILE, headers=headers)
    assert profile.status_code == 200, profile.text
    return headers


async def _upload(
    client: httpx.AsyncClient, headers: dict[str, str], kind: str, colour: str
) -> str:
    response = await client.post(
        f"{API}/photos",
        params={"kind": kind},
        content=_jpeg(colour),
        headers={**headers, "Content-Type": "image/jpeg"},
    )
    assert response.status_code == 201, response.text
    photo_id: str = response.json()["id"]
    return photo_id


def _stored(root: Path, pattern: str) -> list[Path]:
    return sorted(root.rglob(pattern))


def _open(response: httpx.Response) -> zipfile.ZipFile:
    assert response.status_code == 200, response.text
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    assert archive.testzip() is None
    return archive


async def test_the_zip_has_the_json_export_and_every_photo_decrypted(
    client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client, "a@example.com")
    progress = await _upload(client, headers, "progress", "green")
    meal = await _upload(client, headers, "meal", "red")
    other = await _athlete(client, "b@example.com")
    foreign = await _upload(client, other, "progress", "blue")

    response = await client.get(ZIP_URL, headers=headers)

    archive = _open(response)
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["content-disposition"] == (
        'attachment; filename="buddy-coach-export-2026-11-19.zip"'
    )
    assert response.headers["cache-control"] == "no-store"
    assert sorted(archive.namelist()) == sorted(
        ["data.json", f"photos/progress/{progress}.jpg", f"photos/meal/{meal}.jpg"]
    )
    assert foreign not in response.content.decode("latin-1")

    data = json.loads(archive.read("data.json"))
    assert data.pop("export_errors") == []
    assert data == (await client.get(f"{API}/privacy/export", headers=headers)).json()

    for kind, photo_id in [("progress", progress), ("meal", meal)]:
        image = archive.read(f"photos/{kind}/{photo_id}.jpg")
        assert image.startswith(b"\xff\xd8\xff")
        original = await client.get(f"{API}/photos/{photo_id}/image", headers=headers)
        assert image == original.content  # the original size, as the app serves it
    # On disk the files are encrypted; none of them is in the ZIP as stored.
    on_disk = {p.read_bytes() for p in _stored(setup, "*.jpg")}
    assert not on_disk & {archive.read(n) for n in archive.namelist()}


async def test_an_unreadable_photo_is_listed_and_left_out(
    client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client, "a@example.com")
    kept = await _upload(client, headers, "progress", "green")
    broken = await _upload(client, headers, "progress", "red")
    (path,) = _stored(setup, f"{broken}.jpg")
    path.write_bytes(b"BCE1\x01" + bytes(64))  # changed on disk: does not decrypt

    archive = _open(await client.get(ZIP_URL, headers=headers))

    assert sorted(archive.namelist()) == sorted(["data.json", f"photos/progress/{kept}.jpg"])
    data = json.loads(archive.read("data.json"))
    assert data["export_errors"] == [{"photo_id": broken}]
    assert sorted(p["id"] for p in data["photos"]) == sorted([kept, broken])


async def test_a_cut_off_photo_file_is_listed_and_the_zip_still_completes(
    client: httpx.AsyncClient, setup: Path
) -> None:
    headers = await _athlete(client, "a@example.com")
    short = await _upload(client, headers, "meal", "red")
    (path,) = _stored(setup, f"{short}.jpg")
    path.write_bytes(b"BCE1\x01")  # a write that stopped part-way

    archive = _open(await client.get(ZIP_URL, headers=headers))

    assert archive.namelist() == ["data.json"]
    assert json.loads(archive.read("data.json"))["export_errors"] == [{"photo_id": short}]


async def test_a_missing_photo_file_is_listed(client: httpx.AsyncClient, setup: Path) -> None:
    headers = await _athlete(client, "a@example.com")
    gone = await _upload(client, headers, "meal", "red")
    for path in _stored(setup, f"{gone}*.jpg"):
        path.unlink()

    archive = _open(await client.get(ZIP_URL, headers=headers))

    assert archive.namelist() == ["data.json"]
    assert json.loads(archive.read("data.json"))["export_errors"] == [{"photo_id": gone}]


async def test_the_zip_works_without_the_health_data_consent(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client, "a@example.com")
    photo = await _upload(client, headers, "progress", "green")
    withdrawn = await client.put(
        f"{API}/privacy/consents/health_data", json={"granted": False}, headers=headers
    )
    assert withdrawn.status_code == 200, withdrawn.text
    assert (await client.get(f"{API}/photos", headers=headers)).status_code == 403

    archive = _open(await client.get(ZIP_URL, headers=headers))

    assert f"photos/progress/{photo}.jpg" in archive.namelist()


async def test_three_zips_an_hour_per_account(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client, "a@example.com")
    for _ in range(3):
        assert (await client.get(ZIP_URL, headers=headers)).status_code == 200

    refused = await client.get(ZIP_URL, headers=headers)

    assert refused.status_code == 429
    assert refused.json()["code"] == "too_many_attempts"
    assert int(refused.headers["retry-after"]) > 0
    # Another account is not held up, and the JSON export has no such limit.
    other = await _athlete(client, "b@example.com")
    assert (await client.get(ZIP_URL, headers=other)).status_code == 200
    assert (await client.get(f"{API}/privacy/export", headers=headers)).status_code == 200


async def test_the_zip_needs_a_login(client: httpx.AsyncClient) -> None:
    assert (await client.get(ZIP_URL)).status_code == 401


async def test_the_photo_entries_are_named_by_kind_and_id_only(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client, "a@example.com")
    photo = await _upload(client, headers, "avatar", "green")

    archive = _open(await client.get(ZIP_URL, headers=headers))

    (entry,) = [i for i in archive.infolist() if i.filename != "data.json"]
    assert entry.filename == f"photos/avatar/{uuid.UUID(photo)}.jpg"
    assert entry.compress_type == zipfile.ZIP_STORED
    assert entry.date_time == (2026, 11, 19, 9, 0, 0)
