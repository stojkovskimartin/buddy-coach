"""Workouts and training load with a frozen clock: 2026-11-18 23:30 UTC (19 Nov in Zurich)."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from starlette.types import Message

from buddy_coach.core.deps import get_clock
from buddy_coach.workouts.domain import ActivityType, LoadSource, WorkoutSource
from buddy_coach.workouts.events import WorkoutsChanged
from buddy_coach.workouts.fit import MAX_FIT_BYTES
from buddy_coach.workouts.models import Workout
from buddy_coach.workouts.router import FIT_DECODING
from buddy_coach.workouts.uploads import MAX_UPLOADS
from tests.support import FIT_RUN as RUN_SESSION
from tests.support import (
    VALID_PROFILE,
    RecordingEventBus,
    asgi_request,
    fit_file,
    register_and_login,
)

pytestmark = pytest.mark.integration

NOW = datetime(2026, 11, 18, 23, 30, tzinfo=UTC)


@pytest.fixture(autouse=True)
def frozen_clock(app: FastAPI) -> Iterator[None]:
    app.dependency_overrides[get_clock] = lambda: lambda: NOW
    yield
    app.dependency_overrides.pop(get_clock, None)


async def _athlete(client: httpx.AsyncClient, email: str = "athlete@example.com") -> dict[str, str]:
    headers = await register_and_login(client, email)
    assert (
        await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    ).status_code == 200
    return headers


def _garmin_run(external_id: str = "garmin-1", **fields: Any) -> dict[str, Any]:
    return {
        "source": "garmin",
        "external_id": external_id,
        "activity": "running",
        "started_at": "2026-11-18T23:10:00+00:00",  # 00:10 on 19 Nov in Zurich
        "duration_min": 50,
        "distance_km": 10.2,
        "avg_hr": 160,
        "max_hr": 178,
        "kcal": 720,
        **fields,
    }


async def test_import_is_idempotent_and_keeps_the_athletes_feedback(
    client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    headers = await _athlete(client)
    first = await client.post(
        "/api/v1/workouts/import", json={"workouts": [_garmin_run()]}, headers=headers
    )
    assert first.json() == {"created": 1, "updated": 0, "skipped": 0, "rejected": []}

    [run] = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert run["day"] == "2026-11-19"  # the athlete's day, not UTC
    assert run["load_source"] == "heart_rate"

    rated = await client.patch(
        f"/api/v1/workouts/{run['id']}/feedback", json={"rpe": 8, "feeling": 2}, headers=headers
    )
    assert rated.json()["load"] == 400
    assert rated.json()["load_source"] == "rpe"

    again = await client.post(
        "/api/v1/workouts/import",
        json={"workouts": [_garmin_run(distance_km=10.4)]},
        headers=headers,
    )
    assert again.json() == {"created": 0, "updated": 1, "skipped": 0, "rejected": []}
    [synced] = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert (synced["distance_km"], synced["rpe"], synced["feeling"], synced["load"]) == (
        10.4,
        8,
        2,
        400,
    )
    assert sum(isinstance(e, WorkoutsChanged) for e in event_bus.published) == 3


async def test_concurrent_syncs_of_the_same_workouts_create_them_once(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    body = {"workouts": [_garmin_run(str(n)) for n in range(20)]}
    responses = await asyncio.gather(
        *(client.post("/api/v1/workouts/import", json=body, headers=headers) for _ in range(4))
    )
    assert [r.status_code for r in responses] == [200] * 4
    assert sum(r.json()["created"] for r in responses) == 20
    listed = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert len(listed) == 20


async def test_a_device_rpe_never_overwrites_the_athletes_rating(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await client.post(
        "/api/v1/workouts/import", json={"workouts": [_garmin_run()]}, headers=headers
    )
    [run] = (await client.get("/api/v1/workouts", headers=headers)).json()
    await client.patch(
        f"/api/v1/workouts/{run['id']}/feedback", json={"rpe": 8, "pain": True}, headers=headers
    )
    resync = _garmin_run(rpe=4, feeling=5, pain=False)
    await client.post("/api/v1/workouts/import", json={"workouts": [resync]}, headers=headers)
    [after] = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert (after["rpe"], after["pain"], after["load"]) == (8, True, 400)
    assert after["feeling"] == 5  # was empty, so the device may fill it


async def test_future_workouts_are_refused(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    later = _garmin_run(started_at="2026-11-19T02:00:00+00:00")  # 2.5 h after "now"
    response = await client.post(
        "/api/v1/workouts/import", json={"workouts": [later]}, headers=headers
    )
    assert response.status_code == 422
    drift = _garmin_run(started_at="2026-11-19T00:15:00+00:00")  # 45 min clock drift is fine
    response = await client.post(
        "/api/v1/workouts/import", json={"workouts": [drift]}, headers=headers
    )
    assert response.status_code == 200


async def test_easy_long_activities_stay_out_of_the_load_summary(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    ski_day = {
        "source": "apple_health",
        "external_id": "ski",
        "activity": "alpine_skiing",
        "started_at": "2026-11-18T09:00:00+01:00",
        "duration_min": 360,
    }
    await client.post("/api/v1/workouts/import", json={"workouts": [ski_day]}, headers=headers)
    load = (await client.get("/api/v1/training/load", headers=headers)).json()
    assert load["ramp"]["this_week_load"] == 0
    assert "alpine_skiing" in load["excluded_activities"]
    assert len((await client.get("/api/v1/workouts", headers=headers)).json()) == 1


async def test_the_same_id_from_two_sources_is_two_workouts(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    body = {"workouts": [_garmin_run("1"), {**_garmin_run("1"), "source": "strava"}]}
    assert (await client.post("/api/v1/workouts/import", json=body, headers=headers)).json() == {
        "created": 2,
        "updated": 0,
        "skipped": 0,
        "rejected": [],
    }


async def test_manual_workout_and_delete(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    created = await client.post(
        "/api/v1/workouts",
        json={
            "activity": "strength",
            "started_at": "2026-11-18T18:00:00+01:00",
            "duration_min": 45,
            "rpe": 6,
            "pain": True,
        },
        headers=headers,
    )
    assert created.status_code == 201
    body = created.json()
    assert (body["source"], body["load"], body["pain"], body["day"]) == (
        "manual",
        270,
        True,
        "2026-11-18",
    )
    deleted = await client.delete(f"/api/v1/workouts/{body['id']}", headers=headers)
    assert deleted.status_code == 204
    assert (await client.get("/api/v1/workouts", headers=headers)).json() == []
    again = await client.delete(f"/api/v1/workouts/{body['id']}", headers=headers)
    assert again.status_code == 404


async def test_a_deleted_workout_stays_gone_after_a_resync(
    client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    headers = await _athlete(client)
    # Non-overlapping start times on the same local day (2026-11-19 in Zurich) so deduplication
    # keeps both until one is deleted.
    later = _garmin_run("garmin-2", started_at="2026-11-19T00:10:00+00:00", rpe=5)
    await client.post(
        "/api/v1/workouts/import",
        json={"workouts": [_garmin_run(), later]},
        headers=headers,
    )
    runs = (await client.get("/api/v1/workouts", headers=headers)).json()
    gone = next(r for r in runs if r["rpe"] is None)
    load_before = (await client.get("/api/v1/training/load", headers=headers)).json()
    assert load_before["today"]["load"] == 250 + gone["load"]

    event_bus.published.clear()
    assert (
        await client.delete(f"/api/v1/workouts/{gone['id']}", headers=headers)
    ).status_code == 204
    assert [
        e.first_day.isoformat() for e in event_bus.published if isinstance(e, WorkoutsChanged)
    ] == ["2026-11-19"]

    again = await client.post(
        "/api/v1/workouts/import",
        json={"workouts": [_garmin_run(distance_km=11), later]},
        headers=headers,
    )
    assert again.json() == {"created": 0, "updated": 1, "skipped": 1, "rejected": []}
    left = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert [r["id"] for r in left] == [r["id"] for r in runs if r["id"] != gone["id"]]
    load = (await client.get("/api/v1/training/load", headers=headers)).json()
    assert load["today"]["load"] == 250
    [source] = (await client.get("/api/v1/workouts/sources", headers=headers)).json()
    assert source["workouts"] == 1
    feedback = await client.patch(
        f"/api/v1/workouts/{gone['id']}/feedback", json={"rpe": 3}, headers=headers
    )
    assert feedback.status_code == 404
    assert (
        await client.delete(f"/api/v1/workouts/{gone['id']}", headers=headers)
    ).status_code == 404


async def test_a_sync_of_only_deleted_workouts_changes_nothing(
    client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    headers = await _athlete(client)
    await client.post(
        "/api/v1/workouts/import", json={"workouts": [_garmin_run()]}, headers=headers
    )
    [run] = (await client.get("/api/v1/workouts", headers=headers)).json()
    await client.delete(f"/api/v1/workouts/{run['id']}", headers=headers)
    event_bus.published.clear()

    again = await client.post(
        "/api/v1/workouts/import", json={"workouts": [_garmin_run()]}, headers=headers
    )

    assert again.json() == {"created": 0, "updated": 0, "skipped": 1, "rejected": []}
    assert not [e for e in event_bus.published if isinstance(e, WorkoutsChanged)]
    assert (await client.get("/api/v1/workouts", headers=headers)).json() == []


async def test_training_load_summary(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    # A 50-minute run at RPE 5 every morning from 1 to 18 Nov ("now" is 00:30 on 19 Nov).
    workouts = [
        _garmin_run(f"run-{day}", started_at=f"2026-11-{day:02d}T07:00:00+01:00", rpe=5)
        for day in range(1, 19)
    ]
    imported = await client.post(
        "/api/v1/workouts/import", json={"workouts": workouts}, headers=headers
    )
    assert imported.json() == {"created": 18, "updated": 0, "skipped": 0, "rejected": []}

    load = (await client.get("/api/v1/training/load", params={"days": 14}, headers=headers)).json()
    assert len(load["days"]) == 14
    assert load["today"]["day"] == "2026-11-19"
    assert load["today"]["load"] == 0
    assert load["days"][-2]["load"] == 250  # 50 min x RPE 5
    assert load["ramp"]["this_week_load"] == 1500  # 13-19 Nov, today not trained yet
    assert load["ramp"]["last_week_load"] == 1750
    assert load["ramp"]["verdict"] == "ok"
    assert load["today"]["fitness"] > 0


@pytest.mark.parametrize(
    "workout",
    [
        _garmin_run(started_at="2026-11-18T23:10:00"),  # no offset
        _garmin_run(duration_min=0),
        _garmin_run(avg_hr=170, max_hr=150),
        _garmin_run(source="myspace"),
        _garmin_run(rpe=11),
    ],
)
async def test_invalid_workouts_are_rejected_without_failing_the_batch(
    client: httpx.AsyncClient, workout: dict[str, Any]
) -> None:
    headers = await _athlete(client)
    response = await client.post(
        "/api/v1/workouts/import", json={"workouts": [workout]}, headers=headers
    )
    assert response.status_code == 200
    body = response.json()
    assert (body["created"], body["updated"], body["skipped"]) == (0, 0, 0)
    assert len(body["rejected"]) == 1
    assert body["rejected"][0]["index"] == 0
    assert body["rejected"][0]["reason"]
    assert (await client.get("/api/v1/workouts", headers=headers)).json() == []


async def test_partial_rejection_imports_valid_workouts_and_sanitises_rejected_entries(
    client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    headers = await _athlete(client)
    event_bus.published.clear()
    all_bad = await client.post(
        "/api/v1/workouts/import",
        json={"workouts": ["not-a-dict", None, _garmin_run("bad-hr", avg_hr=170, max_hr=150)]},
        headers=headers,
    )
    assert all_bad.status_code == 200
    all_bad_body = all_bad.json()
    assert (all_bad_body["created"], all_bad_body["updated"], all_bad_body["skipped"]) == (0, 0, 0)
    assert [r["index"] for r in all_bad_body["rejected"]] == [0, 1, 2]
    assert all_bad_body["rejected"][2]["external_id"] == "bad-hr"
    assert all_bad_body["rejected"][2]["reason"] == "workout: value_error"
    assert "170" not in all_bad_body["rejected"][2]["reason"]
    assert not [e for e in event_bus.published if isinstance(e, WorkoutsChanged)]

    mixed = await client.post(
        "/api/v1/workouts/import",
        json={
            "workouts": [
                _garmin_run("good-1"),
                _garmin_run("bad\nctrl", duration_min=-5),
                _garmin_run("good-2", activity="cycling"),
                {"source": "garmin", "external_id": "bad-act", "activity": "quidditch"},
            ]
        },
        headers=headers,
    )
    assert mixed.status_code == 200
    mixed_body = mixed.json()
    assert (mixed_body["created"], mixed_body["updated"], mixed_body["skipped"]) == (2, 0, 0)
    assert len(mixed_body["rejected"]) == 2
    assert mixed_body["rejected"][0]["index"] == 1
    assert mixed_body["rejected"][0]["external_id"] is None  # control chars dropped
    assert mixed_body["rejected"][0]["reason"].startswith("duration_min:")
    assert mixed_body["rejected"][1]["external_id"] == "bad-act"
    assert "quidditch" not in mixed_body["rejected"][1]["reason"]
    assert len((await client.get("/api/v1/workouts", headers=headers)).json()) == 2


async def test_rpe_source_lifecycle_and_check_constraint(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    # 1. Manual log with RPE -> athlete; without RPE -> None.
    manual_rated = (
        await client.post(
            "/api/v1/workouts",
            json={
                "activity": "strength",
                "started_at": "2026-11-18T18:00:00+01:00",
                "duration_min": 45,
                "rpe": 6,
            },
            headers=headers,
        )
    ).json()
    assert (manual_rated["rpe"], manual_rated["rpe_source"]) == (6, "athlete")
    manual_plain = (
        await client.post(
            "/api/v1/workouts",
            json={
                "activity": "yoga",
                "started_at": "2026-11-18T19:00:00+01:00",
                "duration_min": 30,
            },
            headers=headers,
        )
    ).json()
    assert (manual_plain["rpe"], manual_plain["rpe_source"]) == (None, None)

    # 2. Device import sets device; re-sync updates device RPE, omitting RPE keeps it.
    await client.post(
        "/api/v1/workouts/import",
        json={"workouts": [_garmin_run("dev-1", rpe=4)]},
        headers=headers,
    )
    dev_rows = (await client.get("/api/v1/workouts", headers=headers)).json()
    dev = next(w for w in dev_rows if w["source"] == "garmin")
    assert (dev["rpe"], dev["rpe_source"]) == (4, "device")

    await client.post(
        "/api/v1/workouts/import",
        json={"workouts": [_garmin_run("dev-1", rpe=6)]},
        headers=headers,
    )
    dev = next(
        w
        for w in (await client.get("/api/v1/workouts", headers=headers)).json()
        if w["id"] == dev["id"]
    )
    assert (dev["rpe"], dev["rpe_source"]) == (6, "device")

    await client.post(
        "/api/v1/workouts/import",
        json={"workouts": [_garmin_run("dev-1", rpe=None)]},
        headers=headers,
    )
    dev = next(
        w
        for w in (await client.get("/api/v1/workouts", headers=headers)).json()
        if w["id"] == dev["id"]
    )
    assert (dev["rpe"], dev["rpe_source"]) == (6, "device")

    # 3. Importing with source='manual' still counts as device (never athlete).
    await client.post(
        "/api/v1/workouts/import",
        json={"workouts": [_garmin_run("spoof", source="manual", rpe=5)]},
        headers=headers,
    )
    spoof = next(
        w
        for w in (await client.get("/api/v1/workouts", headers=headers)).json()
        if w["id"] not in {manual_rated["id"], manual_plain["id"], dev["id"]}
    )
    assert (spoof["rpe"], spoof["rpe_source"]) == (5, "device")

    # 4. Feedback promotes to athlete and blocks device overwrite; clearing sets both None.
    confirmed = (
        await client.patch(
            f"/api/v1/workouts/{dev['id']}/feedback", json={"rpe": 6}, headers=headers
        )
    ).json()
    assert (confirmed["rpe"], confirmed["rpe_source"]) == (6, "athlete")
    await client.post(
        "/api/v1/workouts/import",
        json={"workouts": [_garmin_run("dev-1", rpe=9)]},
        headers=headers,
    )
    dev = next(
        w
        for w in (await client.get("/api/v1/workouts", headers=headers)).json()
        if w["id"] == dev["id"]
    )
    assert (dev["rpe"], dev["rpe_source"]) == (6, "athlete")

    cleared = (
        await client.patch(
            f"/api/v1/workouts/{dev['id']}/feedback", json={"rpe": None}, headers=headers
        )
    ).json()
    assert (cleared["rpe"], cleared["rpe_source"]) == (None, None)

    # 5. DB check constraint refuses mismatched (rpe, rpe_source).
    with pytest.raises(IntegrityError):
        async with app.state.db.engine.begin() as conn:
            await conn.execute(
                text(
                    "UPDATE workouts_sessions SET rpe = 5, rpe_source = NULL "
                    "WHERE id = CAST(:id AS uuid)"
                ),
                {"id": dev["id"]},
            )
    with pytest.raises(IntegrityError):
        async with app.state.db.engine.begin() as conn:
            await conn.execute(
                text(
                    "UPDATE workouts_sessions SET rpe = NULL, rpe_source = 'athlete' "
                    "WHERE id = CAST(:id AS uuid)"
                ),
                {"id": dev["id"]},
            )


async def test_batches_are_bounded(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    assert (
        await client.post("/api/v1/workouts/import", json={"workouts": []}, headers=headers)
    ).status_code == 422
    too_many = {"workouts": [_garmin_run(str(n)) for n in range(501)]}
    response = await client.post("/api/v1/workouts/import", json=too_many, headers=headers)
    assert response.status_code == 422


async def test_users_only_see_and_change_their_own_workouts(client: httpx.AsyncClient) -> None:
    ana = await _athlete(client, "ana@example.com")
    ben = await _athlete(client, "ben@example.com")
    await client.post("/api/v1/workouts/import", json={"workouts": [_garmin_run()]}, headers=ana)
    [run] = (await client.get("/api/v1/workouts", headers=ana)).json()

    assert (await client.get("/api/v1/workouts", headers=ben)).json() == []
    patch = await client.patch(
        f"/api/v1/workouts/{run['id']}/feedback", json={"rpe": 2}, headers=ben
    )
    assert patch.status_code == 404
    assert (await client.delete(f"/api/v1/workouts/{run['id']}", headers=ben)).status_code == 404
    # Ben importing the same Garmin id creates his own workout, never touches Ana's.
    mine = await client.post(
        "/api/v1/workouts/import", json={"workouts": [_garmin_run()]}, headers=ben
    )
    assert mine.json() == {"created": 1, "updated": 0, "skipped": 0, "rejected": []}


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/v1/workouts"),
        ("POST", "/api/v1/workouts"),
        ("POST", "/api/v1/workouts/import"),
        ("GET", "/api/v1/training/load"),
    ],
)
async def test_workouts_need_authentication(
    client: httpx.AsyncClient, method: str, path: str
) -> None:
    assert (await client.request(method, path, json={})).status_code == 401


async def test_a_fit_file_from_a_watch_is_imported_once(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    data = fit_file({**RUN_SESSION})
    upload = {**headers, "Content-Type": "application/octet-stream"}
    first = await client.post("/api/v1/workouts/fit", content=data, headers=upload)
    assert first.json() == {"created": 1, "updated": 0, "skipped": 0, "rejected": []}
    again = await client.post("/api/v1/workouts/fit", content=data, headers=upload)
    assert again.json() == {"created": 0, "updated": 1, "skipped": 0, "rejected": []}
    [run] = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert (run["source"], run["activity"], run["day"]) == (
        "fit_file",
        "trail_running",
        "2026-11-18",
    )
    bad = await client.post("/api/v1/workouts/fit", content=b"not fit", headers=upload)
    assert (bad.status_code, bad.json()["code"]) == (422, "fit_unreadable")
    empty = await client.post("/api/v1/workouts/fit", content=fit_file(), headers=upload)
    assert (empty.status_code, empty.json()["code"]) == (422, "fit_no_activity")


async def test_uploading_a_deleted_workouts_fit_file_again_restores_it(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    data = fit_file({**RUN_SESSION})
    upload = {**headers, "Content-Type": "application/octet-stream"}
    await client.post("/api/v1/workouts/fit", content=data, headers=upload)
    [run] = (await client.get("/api/v1/workouts", headers=headers)).json()
    await client.patch(f"/api/v1/workouts/{run['id']}/feedback", json={"rpe": 6}, headers=headers)
    await client.delete(f"/api/v1/workouts/{run['id']}", headers=headers)

    again = await client.post("/api/v1/workouts/fit", content=data, headers=upload)

    assert again.json() == {"created": 1, "updated": 0, "skipped": 0, "rejected": []}
    [restored] = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert (restored["id"], restored["rpe"]) == (run["id"], 6)  # the same row, rating kept


def _track(start: str, end: str, extra: str = "", sport: str = "running") -> bytes:
    points = "".join(f'<trkpt lat="47" lon="8"><time>{t}</time></trkpt>' for t in (start, end))
    return f"<gpx>{extra}<trk><type>{sport}</type><trkseg>{points}</trkseg></trk></gpx>".encode()


async def test_a_track_exported_again_updates_the_stored_one(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    late = ("2026-11-18T23:00:00", "2026-11-18T23:30:00")  # local time in Zurich
    first = await client.post("/api/v1/workouts/fit", content=_track(*late), headers=headers)
    assert first.json()["created"] == 1
    again = await client.post(
        "/api/v1/workouts/fit", content=_track(*late, "<metadata/>"), headers=headers
    )
    assert again.json() == {"created": 0, "updated": 1, "skipped": 0, "rejected": []}
    [run] = (await client.get("/api/v1/workouts?from=2026-11-01", headers=headers)).json()
    assert (run["day"], run["started_at"]) == ("2026-11-18", "2026-11-18T22:00:00Z")


@pytest.mark.parametrize(
    ("times", "stored_at"),
    [
        (("2026-11-18T07:00:00Z", "2026-11-18T07:30:00Z"), datetime(2026, 11, 18, 7, tzinfo=UTC)),
        # Without a zone the old import read it as UTC.
        (("2026-11-18T07:00:00", "2026-11-18T07:30:00"), datetime(2026, 11, 18, 7, tzinfo=UTC)),
    ],
)
async def test_a_track_stored_under_the_old_file_hash_is_recognised(
    client: httpx.AsyncClient, app: FastAPI, times: tuple[str, str], stored_at: datetime
) -> None:
    headers = await _athlete(client)
    await client.post("/api/v1/workouts/fit", content=_track(*times), headers=headers)
    [run] = (await client.get("/api/v1/workouts?from=2026-11-01", headers=headers)).json()
    await client.patch(f"/api/v1/workouts/{run['id']}/feedback", json={"rpe": 6}, headers=headers)
    async with app.state.db.session_factory() as session:
        await session.execute(
            text("UPDATE workouts_sessions SET external_id = :old, started_at = :at"),
            {"old": f"gpx-{'a' * 40}-0", "at": stored_at},
        )
        await session.commit()

    other = _track("2026-11-18T09:00:00Z", "2026-11-18T09:30:00Z")
    assert (await client.post("/api/v1/workouts/fit", content=other, headers=headers)).json()[
        "created"
    ] == 1  # another activity is not taken for it
    for _ in range(2):
        again = await client.post(
            "/api/v1/workouts/fit", content=_track(*times, "<metadata/>"), headers=headers
        )
        assert again.json()["updated"] == 1
    runs = (await client.get("/api/v1/workouts?from=2026-11-01", headers=headers)).json()
    assert len(runs) == 2
    [same] = [r for r in runs if r["id"] == run["id"]]
    assert same["rpe"] == 6


@pytest.mark.parametrize(
    ("times", "sport"),
    [
        # Another activity in the same second.
        (("2026-11-18T07:00:00Z", "2026-11-18T07:30:00Z"), "cycling"),
        # 08:00 in Zurich is that second too, but was stored as 08:00 UTC.
        (("2026-11-18T08:00:00", "2026-11-18T08:30:00"), "running"),
    ],
)
async def test_another_activity_does_not_take_over_an_old_track(
    client: httpx.AsyncClient, app: FastAPI, times: tuple[str, str], sport: str
) -> None:
    headers = await _athlete(client)
    run = _track("2026-11-18T07:00:00Z", "2026-11-18T07:30:00Z")
    await client.post("/api/v1/workouts/fit", content=run, headers=headers)
    async with app.state.db.session_factory() as session:
        await session.execute(
            text("UPDATE workouts_sessions SET external_id = :old"), {"old": f"gpx-{'a' * 40}-0"}
        )
        await session.commit()
    other = await client.post(
        "/api/v1/workouts/fit", content=_track(*times, sport=sport), headers=headers
    )
    assert (other.json()["created"], other.json()["updated"]) == (1, 0)


async def test_a_file_with_a_bad_pulse_and_a_transition_is_imported(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    data = fit_file({**RUN_SESSION, "max_heart_rate": 245}, {**RUN_SESSION, "total_timer_time": 2})
    result = (await client.post("/api/v1/workouts/fit", content=data, headers=headers)).json()
    assert result == {
        "created": 1,
        "updated": 0,
        "skipped": 0,
        "rejected": [{"index": 1, "external_id": None, "reason": "duration_min: too_short"}],
    }


class Upload:
    """A real request to ``/workouts/fit`` whose body arrives only when the test sends it."""

    def __init__(self, app: FastAPI, headers: dict[str, str]) -> None:
        self._messages: asyncio.Queue[Message] = asyncio.Queue()
        self.reading = asyncio.Event()
        self.status = 0
        scope = {**asgi_request("/api/v1/workouts/fit", headers), "method": "POST"}
        self.task = asyncio.create_task(app(scope, self._receive, self._send))

    async def _receive(self) -> Message:
        self.reading.set()
        return await self._messages.get()

    async def _send(self, message: Message) -> None:
        if message["type"] == "http.response.start":
            self.status = message["status"]

    async def started(self) -> Upload:
        await asyncio.wait_for(self.reading.wait(), 20)
        return self

    async def finish(self, body: bytes) -> int:
        self._messages.put_nowait({"type": "http.request", "body": body, "more_body": False})
        await asyncio.wait_for(self.task, 20)
        return self.status

    async def leave(self) -> None:
        self._messages.put_nowait({"type": "http.disconnect"})
        await asyncio.wait([self.task], timeout=20)
        assert self.task.done()
        self.task.exception()


async def _athletes(client: httpx.AsyncClient, count: int) -> list[dict[str, str]]:
    return [await _athlete(client, f"runner{i}@example.com") for i in range(count)]


async def _post_fit(client: httpx.AsyncClient, headers: dict[str, str]) -> httpx.Response:
    return await client.post("/api/v1/workouts/fit", content=fit_file(RUN_SESSION), headers=headers)


async def test_one_upload_at_a_time_per_account_refused_before_its_body(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    mine, other = await _athletes(client, 2)
    first = await Upload(app, mine).started()

    second = Upload(app, mine)  # nobody ever sends its body
    await asyncio.wait_for(second.task, 20)
    assert second.status == 429
    assert not second.reading.is_set()
    refused = await _post_fit(client, mine)
    assert (refused.status_code, refused.json()["reason"]) == (429, "upload_running")
    assert int(refused.headers["Retry-After"]) > 0
    assert (await _post_fit(client, other)).status_code == 200  # another account is not held up

    assert await first.finish(fit_file(RUN_SESSION)) == 200
    assert (await _post_fit(client, mine)).status_code == 200


async def test_a_few_uploads_at_a_time_on_the_server(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    *running, late = await _athletes(client, MAX_UPLOADS + 1)
    uploads = [await Upload(app, headers).started() for headers in running]

    refused = await _post_fit(client, late)
    assert (refused.status_code, refused.json()["reason"]) == (503, "uploads_busy")
    assert int(refused.headers["Retry-After"]) > 0
    own = await _post_fit(client, running[0])
    assert (own.status_code, own.json()["reason"]) == (429, "upload_running")

    assert await uploads[0].finish(fit_file(RUN_SESSION)) == 200
    assert (await _post_fit(client, late)).status_code == 200
    statuses = await asyncio.gather(*(u.finish(fit_file(RUN_SESSION)) for u in uploads[1:]))
    assert set(statuses) == {200}


@pytest.mark.parametrize("end", ["refused", "too large", "leaves", "cancelled", "too slow"])
async def test_an_upload_frees_its_place_however_it_ends(
    app: FastAPI, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, end: str
) -> None:
    [headers] = await _athletes(client, 1)
    with monkeypatch.context() as patch:
        if end == "too slow":
            patch.setattr("buddy_coach.workouts.router.UPLOAD_SECONDS", 0.05)
        upload = await Upload(app, headers).started()
        if end == "refused":
            assert await upload.finish(b"not fit") == 422
        elif end == "too large":
            assert await upload.finish(b"x" * (MAX_FIT_BYTES + 1)) == 413
        elif end == "leaves":
            await upload.leave()
        elif end == "cancelled":
            upload.task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await upload.task
        else:
            await asyncio.wait_for(upload.task, 20)
            assert upload.status == 408
    assert (await _post_fit(client, headers)).status_code == 200


async def test_a_request_cancelled_while_it_waits_for_the_decoder_frees_its_place(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    [headers] = await _athletes(client, 1)
    async with FIT_DECODING:  # another file is being read
        upload = await Upload(app, headers).started()
        with pytest.raises(TimeoutError):
            async with asyncio.timeout(0.5):
                await upload.finish(fit_file(RUN_SESSION))
        assert upload.task.done()  # cancelled with the wait for it
        assert (await client.get("/api/v1/workouts", headers=headers)).json() == []
    assert (await _post_fit(client, headers)).status_code == 200


async def test_a_file_in_an_unknown_encoding_is_refused(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    data = b'<?xml version="1.0" encoding="shift_jis"?><gpx/>'
    refused = await client.post("/api/v1/workouts/fit", content=data, headers=headers)
    assert (refused.status_code, refused.json()["code"]) == (422, "fit_unreadable")


async def test_the_connections_overview_lists_sources_latest_first(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    assert (await client.get("/api/v1/workouts/sources", headers=headers)).json() == []
    await client.post(
        "/api/v1/workouts/import", json={"workouts": [_garmin_run()]}, headers=headers
    )
    await client.post(
        "/api/v1/workouts/fit",
        content=fit_file({**RUN_SESSION}),
        headers={**headers, "Content-Type": "application/octet-stream"},
    )
    sources = (await client.get("/api/v1/workouts/sources", headers=headers)).json()
    assert [(s["source"], s["workouts"]) for s in sources] == [("garmin", 1), ("fit_file", 1)]

    reading = {
        "source": "apple_health",
        "external_id": "w",
        "measured_at": "2026-11-18T06:00:00+00:00",
    }
    await client.post(
        "/api/v1/body/weights/import",
        json={"weights": [{**reading, "weight_kg": 78}]},
        headers=headers,
    )
    weights = (await client.get("/api/v1/body/weights/sources", headers=headers)).json()
    assert weights == [{"source": "apple_health", "weights": 1, "last_at": "2026-11-18T06:00:00Z"}]


async def _manual_run(client: httpx.AsyncClient, headers: dict[str, str]) -> dict[str, Any]:
    created = await client.post(
        "/api/v1/workouts",
        json={
            "activity": "running",
            "started_at": "2026-11-18T07:00:00+01:00",
            "duration_min": 40,
            "distance_km": 8,
            "rpe": 5,
            "feeling": 4,
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    body: dict[str, Any] = created.json()
    return body


async def test_a_manual_workout_is_edited_and_its_day_and_load_follow(
    client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    headers = await _athlete(client)
    run = await _manual_run(client, headers)
    assert (run["day"], run["load"]) == ("2026-11-18", 200)
    event_bus.published.clear()

    edited = await client.patch(
        f"/api/v1/workouts/{run['id']}",
        # 23:30 UTC on 17 Nov is 00:30 on 18 Nov in Zurich, so the day stays the 18th.
        json={"activity": "cycling", "started_at": "2026-11-17T23:30:00Z", "duration_min": 60},
        headers=headers,
    )
    assert edited.status_code == 200, edited.text
    body = edited.json()
    assert (body["activity"], body["day"], body["duration_min"], body["load"]) == (
        "cycling",
        "2026-11-18",
        60,
        300,  # 60 min x the athlete's own effort 5, which the edit keeps
    )
    assert (body["distance_km"], body["rpe"], body["feeling"]) == (8, 5, 4)

    moved = await client.patch(
        f"/api/v1/workouts/{run['id']}",
        json={"started_at": "2026-11-16T22:00:00+00:00", "distance_km": None, "avg_hr": 150},
        headers=headers,
    )
    assert moved.status_code == 200, moved.text
    assert (moved.json()["day"], moved.json()["distance_km"], moved.json()["avg_hr"]) == (
        "2026-11-16",
        None,
        150,
    )
    changes = [e for e in event_bus.published if isinstance(e, WorkoutsChanged)]
    # The second move reaches back to the earlier of the old and the new day.
    assert [e.first_day.isoformat() for e in changes] == ["2026-11-18", "2026-11-16"]
    [listed] = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert listed["id"] == run["id"]


async def test_a_synced_workout_keeps_its_device_values(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await client.post(
        "/api/v1/workouts/import", json={"workouts": [_garmin_run()]}, headers=headers
    )
    [run] = (await client.get("/api/v1/workouts", headers=headers)).json()
    refused = await client.patch(
        f"/api/v1/workouts/{run['id']}", json={"duration_min": 55}, headers=headers
    )
    assert refused.status_code == 409
    assert refused.json()["code"] == "workout_synced"
    [unchanged] = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert unchanged["duration_min"] == 50
    feedback = await client.patch(
        f"/api/v1/workouts/{run['id']}/feedback", json={"rpe": 6}, headers=headers
    )
    assert feedback.status_code == 200


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"activity": None},
        {"started_at": None},
        {"duration_min": None},
        {"duration_min": 0},
        {"duration_min": 1441},
        {"distance_km": -1},
        {"distance_km": 1001},
        {"avg_hr": 29},
        {"avg_hr": 231},
        {"activity": "parkour"},
        {"started_at": "2026-11-18T07:00:00"},  # no offset
        {"started_at": "2026-11-19T00:31:00+00:00"},  # more than an hour ahead
    ],
)
async def test_invalid_edits_are_refused(client: httpx.AsyncClient, body: dict[str, Any]) -> None:
    headers = await _athlete(client)
    await _manual_run(client, headers)
    [run] = (await client.get("/api/v1/workouts", headers=headers)).json()
    response = await client.patch(f"/api/v1/workouts/{run['id']}", json=body, headers=headers)
    assert response.status_code == 422
    assert (await client.get("/api/v1/workouts", headers=headers)).json() == [run]


async def test_an_edit_within_the_clock_tolerance_is_accepted(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    run = await _manual_run(client, headers)
    drift = await client.patch(
        f"/api/v1/workouts/{run['id']}",
        json={"started_at": "2026-11-19T00:15:00+00:00"},
        headers=headers,
    )
    assert drift.status_code == 200
    assert drift.json()["day"] == "2026-11-19"


async def test_the_average_heart_rate_stays_below_a_logged_maximum(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    created = await client.post(
        "/api/v1/workouts",
        json={
            "activity": "running",
            "started_at": "2026-11-18T07:00:00+01:00",
            "duration_min": 40,
            "avg_hr": 150,
            "max_hr": 170,
        },
        headers=headers,
    )
    workout_id = created.json()["id"]
    too_high = await client.patch(
        f"/api/v1/workouts/{workout_id}", json={"avg_hr": 175}, headers=headers
    )
    assert too_high.status_code == 422
    ok = await client.patch(f"/api/v1/workouts/{workout_id}", json={"avg_hr": 165}, headers=headers)
    assert ok.status_code == 200


async def test_only_the_owner_edits_a_workout_and_a_deleted_one_is_gone(
    client: httpx.AsyncClient,
) -> None:
    ana = await _athlete(client, "ana@example.com")
    ben = await _athlete(client, "ben@example.com")
    run = await _manual_run(client, ana)
    path = f"/api/v1/workouts/{run['id']}"
    assert (await client.patch(path, json={"duration_min": 10}, headers=ben)).status_code == 404
    unknown = await client.patch(
        "/api/v1/workouts/00000000-0000-0000-0000-000000000000",
        json={"duration_min": 10},
        headers=ana,
    )
    assert unknown.status_code == 404
    [unchanged] = (await client.get("/api/v1/workouts", headers=ana)).json()
    assert unchanged["duration_min"] == 40
    assert (await client.delete(path, headers=ana)).status_code == 204
    assert (await client.patch(path, json={"duration_min": 10}, headers=ana)).status_code == 404
    assert (await client.patch(path, json={"duration_min": 10})).status_code == 401


async def test_an_edit_without_a_new_start_keeps_the_stored_day(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    evening = {
        "activity": "running",
        "started_at": "2026-11-18T22:00:00+01:00",  # 06:00 on 19 Nov in Tokyo
        "duration_min": 40,
    }
    run = (await client.post("/api/v1/workouts", json=evening, headers=headers)).json()
    assert run["day"] == "2026-11-18"
    tokyo = {**VALID_PROFILE, "timezone": "Asia/Tokyo"}
    assert (await client.put("/api/v1/profile", json=tokyo, headers=headers)).status_code == 200
    longer = await client.patch(
        f"/api/v1/workouts/{run['id']}", json={"duration_min": 50}, headers=headers
    )
    assert longer.json()["day"] == "2026-11-18"
    moved = await client.patch(
        f"/api/v1/workouts/{run['id']}",
        json={"started_at": "2026-11-18T21:00:00Z"},  # the same moment, sent again
        headers=headers,
    )
    assert moved.json()["day"] == "2026-11-19"  # a start sent is placed in today's time zone


async def test_concurrent_edit_and_feedback_leave_a_consistent_load(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    for _ in range(3):
        run = await _manual_run(client, headers)
        path = f"/api/v1/workouts/{run['id']}"
        edited, rated = await asyncio.gather(
            client.patch(path, json={"duration_min": 60}, headers=headers),
            client.patch(f"{path}/feedback", json={"rpe": 8}, headers=headers),
        )
        assert (edited.status_code, rated.status_code) == (200, 200)
        [stored] = [
            w
            for w in (await client.get("/api/v1/workouts", headers=headers)).json()
            if w["id"] == run["id"]
        ]
        # Each change ran on the row the other left: 60 min x effort 8.
        assert (stored["duration_min"], stored["rpe"], stored["load"]) == (60, 8, 480)


async def test_an_edit_racing_a_deletion_never_brings_the_workout_back(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    run = await _manual_run(client, headers)
    path = f"/api/v1/workouts/{run['id']}"
    edited, deleted = await asyncio.gather(
        client.patch(path, json={"duration_min": 60}, headers=headers),
        client.delete(path, headers=headers),
    )
    assert deleted.status_code == 204
    assert edited.status_code in (200, 404)  # before the deletion, or not found after it
    assert (await client.get("/api/v1/workouts", headers=headers)).json() == []
    assert (await client.patch(path, json={"duration_min": 30}, headers=headers)).status_code == 404


async def test_duplicate_device_recordings_count_once_in_training_load(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    first = _garmin_run(
        source="apple_health", external_id="ah-1", duration_min=60, rpe=None, avg_hr=None
    )
    second = _garmin_run(source="whoop", external_id="wh-1", duration_min=60, rpe=None, avg_hr=None)
    imported = await client.post(
        "/api/v1/workouts/import", json={"workouts": [first, second]}, headers=headers
    )
    assert imported.json() == {"created": 2, "updated": 0, "skipped": 0, "rejected": []}
    load = (await client.get("/api/v1/training/load?days=7", headers=headers)).json()
    # 60 min running at typical RPE 4 = 240, counted once (not 480).
    assert load["today"]["load"] == 240


async def test_manual_rpe_beats_unrated_device_recording_in_training_load(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    device = _garmin_run(
        source="whoop",
        external_id="wh-rpe",
        started_at="2026-11-18T07:00:00+01:00",
        duration_min=60,
        rpe=None,
        avg_hr=None,
    )
    await client.post("/api/v1/workouts/import", json={"workouts": [device]}, headers=headers)
    manual = await client.post(
        "/api/v1/workouts",
        json={
            "activity": "running",
            "started_at": "2026-11-18T07:05:00+01:00",
            "duration_min": 60,
            "rpe": 8,
        },
        headers=headers,
    )
    assert manual.status_code == 201
    load = (await client.get("/api/v1/training/load?days=7", headers=headers)).json()
    today_load = next(d["load"] for d in load["days"] if d["day"] == "2026-11-18")
    # 60 min x manual RPE 8 = 480, replacing the unrated typical device copy (240).
    assert today_load == 480


async def test_hr_workout_uses_checkin_resting_hr_baseline(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    # Without check-ins: default rest_hr (60 bpm).
    baseline_resp = await client.post(
        "/api/v1/workouts",
        json={
            "activity": "cycling",
            "started_at": "2026-11-18T07:00:00+01:00",
            "duration_min": 60,
            "avg_hr": 150,
        },
        headers=headers,
    )
    assert baseline_resp.status_code == 201
    default_load = baseline_resp.json()["load"]

    # Record 3 check-ins with resting_hr=45 (lower resting HR -> larger HR reserve -> higher load).
    for offset in (3, 2, 1):
        day = (date(2026, 11, 18) - timedelta(days=offset)).isoformat()
        saved = await client.put(
            f"/api/v1/checkins/{day}",
            json={"sleep_quality": 4, "soreness": 2, "mood": 4, "resting_hr": 45},
            headers=headers,
        )
        assert saved.status_code in (200, 201), saved.text

    with_rhr = await client.post(
        "/api/v1/workouts",
        json={
            "activity": "cycling",
            "started_at": "2026-11-18T09:00:00+01:00",
            "duration_min": 60,
            "avg_hr": 150,
        },
        headers=headers,
    )
    assert with_rhr.status_code == 201
    assert with_rhr.json()["load_source"] == "heart_rate"
    assert with_rhr.json()["load"] > default_load


async def test_resting_hr_of_another_device_does_not_move_the_load(
    client: httpx.AsyncClient,
) -> None:
    """ADR-0026: values of two devices are never averaged. After a change of watch the new
    one's nights decide once there are three; until then the old one's do, on their own."""

    async def load(email: str, readings: dict[int, tuple[str, float]]) -> float:
        headers = await _athlete(client, email)
        for days_ago, (source, resting_hr) in readings.items():
            day = (date(2026, 11, 18) - timedelta(days=days_ago)).isoformat()
            night = {"ended_at": f"{day}T06:00:00+01:00", "resting_hr": resting_hr}
            synced = await client.post(
                "/api/v1/recovery/import",
                json={"source": source, "nights": [night]},
                headers=headers,
            )
            assert synced.status_code == 200, synced.text
            saved = await client.put(
                f"/api/v1/checkins/{day}",
                json={
                    "sleep_quality": 4,
                    "soreness": 2,
                    "mood": 4,
                    "resting_hr": resting_hr,
                    "resting_hr_source": source,
                },
                headers=headers,
            )
            assert saved.json()["resting_hr_source"] == source, saved.text
        logged = await client.post(
            "/api/v1/workouts",
            json={
                "activity": "cycling",
                "started_at": "2026-11-18T07:00:00+01:00",
                "duration_min": 60,
                "avg_hr": 150,
            },
            headers=headers,
        )
        assert logged.status_code == 201, logged.text
        result: float = logged.json()["load"]
        return result

    old = dict.fromkeys((6, 5, 4), ("apple_health", 70.0))
    new = dict.fromkeys((3, 2, 1), ("health_connect", 45.0))
    only_new = await load("new-watch@example.com", new)
    only_old = await load("old-watch@example.com", old)
    assert only_new != only_old
    assert await load("changed@example.com", old | new) == only_new
    one_night = {1: ("health_connect", 45.0)}
    assert await load("first-night@example.com", old | one_night) == only_old


@pytest.mark.parametrize(
    "overrides",
    [
        {"avg_hr": 20},
        {"avg_hr": 160, "max_hr": 140},
        {"distance_km": -1},
        {"kcal": 25000},
    ],
)
async def test_workout_value_check_constraints_reject_invalid_rows(
    database_url: str, overrides: dict[str, Any]
) -> None:
    engine = create_async_engine(database_url)
    try:
        async with AsyncSession(engine) as session:
            workout = Workout(
                user_id=uuid.uuid4(),
                source=WorkoutSource.MANUAL,
                external_id=str(uuid.uuid4()),
                activity=ActivityType.RUNNING,
                started_at=NOW,
                day=NOW.date(),
                duration_min=30,
                load=120,
                load_source=LoadSource.TYPICAL,
                **overrides,
            )
            session.add(workout)
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()
    finally:
        await engine.dispose()


async def test_gpx_and_tcx_files_upload_idempotently_and_restore_on_reupload(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    upload = {**headers, "Content-Type": "application/octet-stream"}
    gpx = (
        b'<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><type>running</type><trkseg>'
        b'<trkpt lat="47.37" lon="8.54"><time>2026-11-18T07:00:00Z</time></trkpt>'
        b'<trkpt lat="47.38" lon="8.54"><time>2026-11-18T07:30:00Z</time></trkpt>'
        b"</trkseg></trk></gpx>"
    )
    tcx = (
        b"<TrainingCenterDatabase><Activities><Activity Sport='Biking'>"
        b"<Lap StartTime='2026-11-18T09:00:00Z'><TotalTimeSeconds>1800</TotalTimeSeconds>"
        b"<DistanceMeters>12000</DistanceMeters><Calories>400</Calories></Lap>"
        b"</Activity></Activities></TrainingCenterDatabase>"
    )

    first = await client.post("/api/v1/workouts/fit", content=gpx, headers=upload)
    assert first.json() == {"created": 1, "updated": 0, "skipped": 0, "rejected": []}
    again = await client.post("/api/v1/workouts/fit", content=gpx, headers=upload)
    assert again.json() == {"created": 0, "updated": 1, "skipped": 0, "rejected": []}

    [run] = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert (run["source"], run["activity"], run["duration_min"]) == ("fit_file", "running", 30.0)
    await client.delete(f"/api/v1/workouts/{run['id']}", headers=headers)
    restored = await client.post("/api/v1/workouts/fit", content=gpx, headers=upload)
    assert restored.json() == {"created": 1, "updated": 0, "skipped": 0, "rejected": []}

    tcx_resp = await client.post("/api/v1/workouts/fit", content=tcx, headers=upload)
    assert tcx_resp.json() == {"created": 1, "updated": 0, "skipped": 0, "rejected": []}
    workouts = (await client.get("/api/v1/workouts", headers=headers)).json()
    assert any(w["activity"] == "cycling" and w["distance_km"] == 12.0 for w in workouts)
