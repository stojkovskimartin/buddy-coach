"""The data export as a ZIP with the photos, decrypted (ADR-0019)."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import tracemalloc
import uuid
import zipfile
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image
from sqlalchemy import text
from starlette.types import Message

from buddy_coach.core.deps import get_clock
from buddy_coach.core.errors import NotFoundError
from buddy_coach.media.deps import get_photo_storage
from tests.support import DEFAULT_PASSWORD, VALID_PROFILE, asgi_request, register_and_login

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


# --- large accounts, places and the browser's download (ADR-0025) -----------------------------

TICKET_URL = f"{API}/privacy/export/ticket"
DOWNLOAD_URL = f"{API}/privacy/export/download"


async def _many_meals(app: FastAPI, count: int) -> None:
    """Diary entries of the only account, written by the database."""
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO meals_entries (id, user_id, eaten_at, day, meal, name, grams, kcal, "
                "protein_g, carbs_g, fat_g, source) "
                "SELECT gen_random_uuid(), u.id, now(), current_date, 'lunch', "
                "'Porridge ' || n, 100, 350, 12, 60, 7, 'manual' "
                "FROM identity_users u, generate_series(1, :count) n"
            ),
            {"count": count},
        )


async def _stays() -> Message:
    await asyncio.Event().wait()
    raise AssertionError


async def _export_works(client: httpx.AsyncClient, headers: dict[str, str]) -> None:
    _open(await client.get(ZIP_URL, headers=headers))


async def test_a_large_account_is_sent_without_holding_it_in_memory(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client, "a@example.com")
    count = 30_000  # ten entries a day for eight years; about 9 MB of JSON
    await _many_meals(app, count)
    pieces: list[bytes] = []

    async def send(message: Message) -> None:
        pieces.append(message.get("body", b""))

    tracemalloc.start()
    try:
        await app(asgi_request(ZIP_URL, headers), _stays, send)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()

    archive = zipfile.ZipFile(io.BytesIO(b"".join(pieces)))
    assert archive.testzip() is None
    size = archive.getinfo("data.json").file_size
    assert len(json.loads(archive.read("data.json"))["meals"]) == count
    assert size > 7_000_000
    kept = sum(len(p) for p in pieces)  # what this test itself collects
    assert peak - kept < 8_000_000, f"peak {peak:,} bytes for {size:,} bytes of JSON"
    assert max(len(p) for p in pieces) < 1_000_000


async def test_one_zip_at_a_time_per_account_and_two_on_the_server(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    accounts = [await _athlete(client, f"{name}@example.com") for name in "abc"]
    go_on = asyncio.Event()
    waiting = asyncio.Semaphore(0)

    async def slow_send(message: Message) -> None:
        if message["type"] == "http.response.start":
            waiting.release()
            await go_on.wait()

    running = [
        asyncio.create_task(app(asgi_request(ZIP_URL, headers), _stays, slow_send))
        for headers in accounts[:2]
    ]
    for _ in running:
        await waiting.acquire()

    # More often than the 3 exports an hour: a refusal for want of a place uses up none.
    for url, method in [(ZIP_URL, "GET"), (TICKET_URL, "POST")] * 2:
        own = await client.request(method, url, headers=accounts[0])
        assert (own.status_code, own.json()["code"]) == (429, "export_running")
        other = await client.request(method, url, headers=accounts[2])
        assert (other.status_code, other.json()["code"]) == (503, "export_unavailable")

    go_on.set()
    await asyncio.gather(*running)
    await _export_works(client, accounts[2])


async def test_a_browser_that_leaves_frees_the_place(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client, "a@example.com")
    started = asyncio.Event()

    async def blocked(message: Message) -> None:
        started.set()
        await asyncio.Event().wait()

    async def leaves() -> Message:
        await started.wait()
        return {"type": "http.disconnect"}

    await app(asgi_request(ZIP_URL, headers), leaves, blocked)

    await _export_works(client, headers)


@pytest.mark.parametrize("limit", ["SEND_TIMEOUT_S", "EXPORT_LIMIT_S"])
async def test_a_browser_that_takes_nothing_or_too_long_is_cut_off(
    app: FastAPI,
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    limit: str,
) -> None:
    headers = await _athlete(client, "a@example.com")
    sent: list[Message] = []

    async def blocked(message: Message) -> None:
        sent.append(message)
        await asyncio.Event().wait()

    caplog.set_level(logging.WARNING)
    with monkeypatch.context() as patch:
        patch.setattr(f"buddy_coach.privacy.router.{limit}", 0)
        await app(asgi_request(ZIP_URL, headers), _stays, blocked)

    assert not any(m["type"] == "http.response.body" and not m.get("more_body", True) for m in sent)
    aborted = [r for r in caplog.records if r.message == "export_stream_aborted"]
    assert len(aborted) == 1
    assert aborted[0].exc_info is None
    assert not any(r.message == "unhandled_error" for r in caplog.records)
    await _export_works(client, headers)


async def test_an_export_that_fails_before_it_starts_frees_the_place(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await _athlete(client, "a@example.com")

    async def fails(*_: object) -> None:
        raise NotFoundError("Gone.")

    with monkeypatch.context() as patch:
        patch.setattr("buddy_coach.privacy.service.PrivacyService.archive", fails)
        assert (await client.get(ZIP_URL, headers=headers)).status_code == 404

    await _export_works(client, headers)


async def test_a_ticket_opens_nothing_once_the_account_is_deleted(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client, "a@example.com")
    assert (await client.post(TICKET_URL, headers=headers)).status_code == 204
    deleted = await client.post(
        f"{API}/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert deleted.status_code == 204

    response = await client.get(DOWNLOAD_URL)

    assert response.status_code == 404
    assert response.headers["content-type"] == "application/problem+json"


async def test_a_browser_downloads_the_zip_once_with_a_ticket(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    headers = await _athlete(client, "a@example.com")
    other = await _athlete(client, "b@example.com")
    photo = await _upload(client, headers, "progress", "green")
    foreign = await _upload(client, other, "progress", "blue")

    answer = await client.post(TICKET_URL, headers=headers)

    assert answer.status_code == 204
    assert answer.content == b""
    assert answer.headers["cache-control"] == "no-store"
    cookie = answer.headers["set-cookie"]
    ticket = cookie.split(";")[0].removeprefix("buddy_export=")
    assert len(ticket) >= 43  # 256 random bits
    for attribute in ["HttpOnly", "SameSite=strict", f"Path={DOWNLOAD_URL}", "Max-Age=30"]:
        assert attribute in cookie

    # No Authorization header: the browser opens the address, the cookie comes with it.
    response = await client.get(DOWNLOAD_URL)

    archive = _open(response)
    assert set(archive.namelist()) == {"data.json", f"photos/progress/{photo}.jpg"}
    assert foreign not in archive.read("data.json").decode()
    assert json.loads(archive.read("data.json"))["account"]["email"] == "a@example.com"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["content-disposition"].startswith("attachment;")

    again = await client.get(DOWNLOAD_URL)
    assert (again.status_code, again.json()["code"]) == (410, "export_ticket_expired")
    assert not [r for r in caplog.records if ticket in str(vars(r))]


async def test_a_ticket_expires_and_works_for_nothing_else(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client, "a@example.com")
    assert (await client.get(DOWNLOAD_URL)).status_code == 410  # no ticket at all
    assert (await client.get(DOWNLOAD_URL, headers=headers)).status_code == 410  # nor a login

    issued = await client.post(TICKET_URL, headers=headers)
    ticket = issued.headers["set-cookie"].split(";")[0].removeprefix("buddy_export=")
    as_bearer = {"Authorization": f"Bearer {ticket}"}
    assert (await client.get(ZIP_URL, headers=as_bearer)).status_code == 401
    app.dependency_overrides[get_clock] = lambda: lambda: NOW + timedelta(seconds=30)
    late = await client.get(DOWNLOAD_URL)
    assert (late.status_code, late.json()["code"]) == (410, "export_ticket_expired")


async def test_tickets_need_a_login_and_count_as_exports(client: httpx.AsyncClient) -> None:
    assert (await client.post(TICKET_URL)).status_code == 401
    headers = await _athlete(client, "a@example.com")
    for _ in range(3):
        assert (await client.post(TICKET_URL, headers=headers)).status_code == 204
    for method, url in [("POST", TICKET_URL), ("GET", ZIP_URL)]:
        refused = await client.request(method, url, headers=headers)
        assert (refused.status_code, refused.json()["code"]) == (429, "too_many_attempts")
