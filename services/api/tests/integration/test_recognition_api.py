"""Food recognition over HTTP: off by default, consent first, only the user's own meal photos,
one request at a time, and nothing but the re-encoded photo goes to the model."""

from __future__ import annotations

import io
import logging
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime
from pathlib import Path

import anyio
import httpx
import pytest
from fastapi import FastAPI
from PIL import Image
from sqlalchemy import text

from buddy_coach.core.db import Database
from buddy_coach.core.deps import get_clock
from buddy_coach.core.mail import CapturingMailer
from buddy_coach.main import create_app
from buddy_coach.media.deps import get_photo_storage
from buddy_coach.models_registry import Base
from buddy_coach.recognition import service
from buddy_coach.recognition.domain import RecognitionFailedError
from buddy_coach.recognition.providers import DEV_ANSWER
from tests.support import (
    VALID_PROFILE,
    ApiClient,
    RecordingEventBus,
    agree,
    make_settings,
    register_and_login,
)

pytestmark = pytest.mark.integration

NOW = datetime(2026, 11, 18, 11, 0, tzinfo=UTC)
STATUS = "/api/v1/food-recognition/status"
SECRET_ANSWER = '{"dish": "Secret dish", "items": [{"name": "secret food", "grams": "a lot"}]}'


class FakeVision:
    """Records the images it is sent; answers with ``answer`` (or fails), optionally after
    ``release`` is set."""

    def __init__(self) -> None:
        self.images: list[bytes] = []
        self.answer = DEV_ANSWER
        self.fail = False
        self.release: anyio.Event | None = None
        self.started = anyio.Event()

    async def describe(self, image: bytes) -> str:
        self.images.append(image)
        self.started.set()
        if self.release is not None:
            await self.release.wait()
        if self.fail:
            raise RecognitionFailedError
        return self.answer


@pytest.fixture
def vision() -> FakeVision:
    return FakeVision()


@pytest.fixture
async def app(
    database_url: str,
    event_bus: RecordingEventBus,
    vision: FakeVision,
    tmp_path: Path,
    mailer: CapturingMailer,
) -> AsyncIterator[FastAPI]:
    """The app with the dev vision provider configured and the fake in its place."""
    database = Database(database_url, use_null_pool=True)
    settings = make_settings(database_url=database_url, vision_provider="dev")
    application = create_app(
        settings,
        database=database,
        event_bus=event_bus,
        vision_provider=vision,
        mailer=mailer,
    )
    application.dependency_overrides[get_clock] = lambda: lambda: NOW
    # The app's own storage (encrypted at rest), with its files in the temporary folder.
    on_disk = settings.model_copy(update={"media_dir": str(tmp_path)})
    application.dependency_overrides[get_photo_storage] = lambda: get_photo_storage(on_disk)
    yield application
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    async with database.engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} CASCADE"))
    await database.dispose()


def _starts(root: Path) -> set[bytes]:
    return {p.read_bytes()[:4] for p in root.rglob("*.jpg")}


def _jpeg(size: tuple[int, int] = (2000, 1500)) -> bytes:
    out = io.BytesIO()
    exif = Image.Exif()
    exif[0x8825] = {2: (46.0, 57.0, 0.0)}  # a GPS position
    Image.new("RGB", size, "orange").save(out, format="JPEG", exif=exif)
    return out.getvalue()


async def _athlete(
    client: httpx.AsyncClient, email: str = "athlete@example.com", *, allow: bool = True
) -> dict[str, str]:
    headers = await register_and_login(client, email)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    if allow:
        allowed = await client.put(
            "/api/v1/privacy/consents/food_photos_ai", json=agree("food_photos_ai"), headers=headers
        )
        assert allowed.status_code == 200
    return headers


async def _photo(client: httpx.AsyncClient, headers: dict[str, str], kind: str = "meal") -> str:
    response = await client.post(
        "/api/v1/photos",
        params={"kind": kind},
        content=_jpeg(),
        headers={**headers, "Content-Type": "image/jpeg"},
    )
    assert response.status_code == 201, response.text
    photo_id: str = response.json()["id"]
    return photo_id


def _recognise(photo_id: str) -> str:
    return f"/api/v1/photos/{photo_id}/recognition"


async def test_a_meal_photo_is_recognised(client: httpx.AsyncClient, vision: FakeVision) -> None:
    headers = await _athlete(client)
    photo_id = await _photo(client, headers)

    response = await client.post(_recognise(photo_id), headers=headers)

    assert response.status_code == 200, response.text
    assert response.json() == {
        "dish": "Pasta with tomato sauce",
        "items": [
            {"name": "pasta", "grams": 180},
            {"name": "tomato sauce", "grams": 100},
            {"name": "parmesan", "grams": 15},
        ],
        "provider": "dev",
    }
    # Nothing is logged in the diary until the user adds an item.
    day = await client.get("/api/v1/meals/entries", headers=headers)
    assert day.json()["entries"] == []


async def test_the_model_gets_the_photo_shrunk_to_768_px_without_metadata(
    client: httpx.AsyncClient, vision: FakeVision
) -> None:
    headers = await _athlete(client)
    await client.post(_recognise(await _photo(client, headers)), headers=headers)
    (image,) = vision.images
    with Image.open(io.BytesIO(image)) as sent:
        assert (sent.format, sent.size) == ("JPEG", (768, 576))
        assert not sent.getexif()


async def test_an_encrypted_photo_is_decrypted_for_the_model(
    client: httpx.AsyncClient, vision: FakeVision, tmp_path: Path
) -> None:
    headers = await _athlete(client)
    photo_id = await _photo(client, headers)
    assert _starts(tmp_path) == {b"BCE1"}  # full and thumbnail, both encrypted

    assert (await client.post(_recognise(photo_id), headers=headers)).status_code == 200
    (image,) = vision.images
    assert image.startswith(b"\xff\xd8\xff")


async def test_the_status_names_the_recipient(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client, allow=False)
    response = await client.get(STATUS, headers=headers)
    assert response.json() == {
        "enabled": True,
        "provider_label": "none: answers come from the app itself",
    }
    assert (await client.get(STATUS)).status_code == 401


async def test_the_status_names_a_hosted_model_by_its_host_only(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    headers = await _athlete(client, allow=False)
    app.state.settings = make_settings(
        database_url=app.state.settings.database_url,
        vision_provider="openai_compatible",
        vision_base_url="https://user:secret@vision.example.com/v1?token=secret",
        vision_model="some-vision-model",
        vision_api_key="secret-key",
    )
    response = await client.get(STATUS, headers=headers)
    assert response.json() == {"enabled": True, "provider_label": "vision.example.com"}
    assert "secret" not in response.text


@pytest.mark.parametrize("purpose", ["food_photos_ai", "health_data"])
async def test_without_consent_no_photo_goes_to_the_model(
    client: httpx.AsyncClient, app: FastAPI, vision: FakeVision, purpose: str
) -> None:
    headers = await _athlete(client, allow=purpose == "health_data")
    photo_id = await _photo(client, headers)
    if purpose == "health_data":
        # An older account without the health-data consent (it cannot be withdrawn by API).
        async with app.state.db.engine.begin() as conn:
            await conn.execute(
                text("UPDATE consent_records SET granted = false WHERE purpose = 'health_data'")
            )

    response = await client.post(_recognise(photo_id), headers=headers)

    assert response.status_code == 403
    assert (response.json()["code"], response.json()["purpose"]) == ("consent_required", purpose)
    assert vision.images == []


async def test_withdrawn_consent_stops_recognition(
    client: httpx.AsyncClient, vision: FakeVision
) -> None:
    headers = await _athlete(client)
    photo_id = await _photo(client, headers)
    await client.put(
        "/api/v1/privacy/consents/food_photos_ai", json={"granted": False}, headers=headers
    )
    assert (await client.post(_recognise(photo_id), headers=headers)).status_code == 403
    assert vision.images == []


async def test_only_the_users_own_meal_photos(
    client: httpx.AsyncClient, vision: FakeVision
) -> None:
    owner = await _athlete(client)
    meal = await _photo(client, owner)
    progress = await _photo(client, owner, "progress")
    avatar = await _photo(client, owner, "avatar")
    other = await _athlete(client, "other@example.com")

    for photo_id, headers in [
        (meal, other),
        (progress, owner),
        (avatar, owner),
        ("00000000-0000-0000-0000-000000000000", owner),
    ]:
        response = await client.post(_recognise(photo_id), headers=headers)
        assert (response.status_code, response.json()["code"]) == (404, "not_found")
    assert vision.images == []
    assert (await client.post(_recognise(meal))).status_code == 401


async def test_a_model_failure_is_a_502(client: httpx.AsyncClient, vision: FakeVision) -> None:
    headers = await _athlete(client)
    vision.fail = True
    response = await client.post(_recognise(await _photo(client, headers)), headers=headers)
    assert response.status_code == 502
    assert (response.json()["code"], response.json()["detail"]) == (
        "provider_error",
        "Could not recognise the photo.",
    )


async def test_an_unusable_answer_is_a_502_and_is_never_logged(
    client: httpx.AsyncClient, vision: FakeVision, caplog: pytest.LogCaptureFixture
) -> None:
    headers = await _athlete(client)
    photo_id = await _photo(client, headers)
    vision.answer = SECRET_ANSWER
    with caplog.at_level(logging.DEBUG):
        response = await client.post(_recognise(photo_id), headers=headers)
    assert response.status_code == 502
    assert "secret" not in response.text.lower()
    assert "secret" not in caplog.text.lower()


async def test_one_recognition_per_user_at_a_time(
    client: httpx.AsyncClient, vision: FakeVision
) -> None:
    headers = await _athlete(client)
    photo_id = await _photo(client, headers)
    vision.release = anyio.Event()
    results: list[httpx.Response] = []

    async def first() -> None:
        results.append(await client.post(_recognise(photo_id), headers=headers))

    async with anyio.create_task_group() as group:
        group.start_soon(first)
        with anyio.fail_after(5):
            await vision.started.wait()
        busy = await client.post(_recognise(photo_id), headers=headers)
        vision.release.set()

    assert (busy.status_code, busy.json()["code"]) == (429, "recognition_busy")
    assert results[0].status_code == 200
    again = await client.post(_recognise(photo_id), headers=headers)
    assert again.status_code == 200  # free again once the first one finished


async def test_no_database_transaction_is_open_while_the_model_works(
    client: httpx.AsyncClient, app: FastAPI, vision: FakeVision
) -> None:
    headers = await _athlete(client)
    photo_id = await _photo(client, headers)
    vision.release = anyio.Event()
    results: list[httpx.Response] = []

    async def recognise() -> None:
        results.append(await client.post(_recognise(photo_id), headers=headers))

    async with anyio.create_task_group() as group:
        group.start_soon(recognise)
        with anyio.fail_after(5):
            await vision.started.wait()
        async with app.state.db.engine.connect() as conn:
            states = (
                (
                    await conn.execute(
                        text(
                            "SELECT state FROM pg_stat_activity"
                            " WHERE datname = current_database() AND pid <> pg_backend_pid()"
                        )
                    )
                )
                .scalars()
                .all()
            )
        vision.release.set()
    # Neither a transaction left open nor an idle connection held by the waiting request: the
    # test app has no pool, so a released connection is closed.
    assert states == []
    assert results[0].status_code == 200


async def test_a_request_waiting_too_long_for_the_model_gives_up(
    client: httpx.AsyncClient, vision: FakeVision, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await _athlete(client)
    photo_id = await _photo(client, headers)
    monkeypatch.setattr(service, "QUEUE_WAIT_S", 0.2)
    other = object()  # another request holds the model; requests run in tasks of their own
    await service.MODEL_SLOT.acquire_on_behalf_of(other)
    try:
        response = await client.post(_recognise(photo_id), headers=headers)
    finally:
        service.MODEL_SLOT.release_on_behalf_of(other)
    assert (response.status_code, response.json()["code"]) == (503, "recognition_unavailable")
    assert vision.images == []
    again = await client.post(_recognise(photo_id), headers=headers)
    assert again.status_code == 200  # the user's slot was let go


@pytest.fixture
async def off_client(
    database_url: str, event_bus: RecordingEventBus, mailer: CapturingMailer
) -> AsyncIterator[httpx.AsyncClient]:
    """An app with the default settings: food recognition off."""
    database = Database(database_url, use_null_pool=True)
    application = create_app(
        make_settings(database_url=database_url),
        database=database,
        event_bus=event_bus,
        mailer=mailer,
    )
    transport = httpx.ASGITransport(app=application)
    async with ApiClient(mailer, transport=transport, base_url="http://test") as http:
        yield http
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    async with database.engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} CASCADE"))
    await database.dispose()


async def test_when_off_the_status_says_so_and_recognition_is_not_found(
    off_client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(off_client)
    status = await off_client.get(STATUS, headers=headers)
    assert status.json() == {"enabled": False, "provider_label": None}
    response = await off_client.post(
        _recognise("00000000-0000-0000-0000-000000000000"), headers=headers
    )
    assert (response.status_code, response.json()["code"]) == (404, "not_found")


@pytest.fixture(autouse=True)
def _no_leftover_users() -> Iterator[None]:
    yield
    assert set() == service._RUNNING  # every request let go of its user
