"""Polar AccessLink v3 client: OAuth 2 tokens, exercises (workouts), sleep and HRV.

Polar tokens do not expire and come without a refresh token. After the sign-in the user is
registered with our client (with a random member id, never ours); disconnecting deregisters
them, which revokes the token, as Polar's API agreement asks. ``/v3/exercises`` lists the
exercises uploaded in the last 30 days; the cursor keeps the newest upload time seen, so a
sync passes on only what was uploaded since (imports stay idempotent by Polar's exercise id).
Sleep and Nightly Recharge list the last 28 days under the same scope as the exercises. The
night's HRV is RMSSD; the average heart rate of the first hours of sleep is not a resting heart
rate and is not read. Codes, tokens and responses are never logged.
"""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode

import httpx
from pydantic import ValidationError

from buddy_coach.integrations.clients import Pulled, PulledNights, Tokens
from buddy_coach.integrations.domain import (
    FUTURE_TOLERANCE,
    RECOVERY_WINDOW,
    ProviderBusyError,
    ProviderError,
    ReconnectRequiredError,
    RecoveryNotAllowedError,
)
from buddy_coach.integrations.http import request
from buddy_coach.recovery.domain import Night
from buddy_coach.workouts.domain import ActivityType, WorkoutSource
from buddy_coach.workouts.schemas import ImportedWorkout

AUTHORIZE_URL = "https://flow.polar.com/oauth2/authorization"
TOKEN_URL = "https://polarremote.com/v2/oauth2/token"  # noqa: S105  # a URL, not a secret
API_URL = "https://www.polaraccesslink.com/v3"
SCOPE = "accesslink.read_all"
_DURATION = re.compile(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$")

_SPORTS = {
    "RUNNING": ActivityType.RUNNING,
    "TRAIL_RUNNING": ActivityType.TRAIL_RUNNING,
    "TREADMILL_RUNNING": ActivityType.RUNNING,
    "CYCLING": ActivityType.CYCLING,
    "ROAD_BIKING": ActivityType.CYCLING,
    "MOUNTAIN_BIKING": ActivityType.CYCLING,
    "INDOOR_CYCLING": ActivityType.INDOOR_CYCLING,
    "SWIMMING": ActivityType.SWIMMING,
    "POOL_SWIMMING": ActivityType.SWIMMING,
    "OPEN_WATER_SWIMMING": ActivityType.SWIMMING,
    "WALKING": ActivityType.WALKING,
    "HIKING": ActivityType.HIKING,
    "CROSS-COUNTRY_SKIING": ActivityType.CROSS_COUNTRY_SKIING,
    "DOWNHILL_SKIING": ActivityType.ALPINE_SKIING,
    "BACKCOUNTRY_SKIING": ActivityType.SKI_TOURING,
    "ROWING": ActivityType.ROWING,
    "INDOOR_ROWING": ActivityType.ROWING,
    "STRENGTH_TRAINING": ActivityType.STRENGTH,
    "CIRCUIT_TRAINING": ActivityType.HIIT,
    "YOGA": ActivityType.YOGA,
    "CLIMBING": ActivityType.CLIMBING,
    "INDOOR_CLIMBING": ActivityType.CLIMBING,
    "SOCCER": ActivityType.TEAM_SPORT,
    "FOOTBALL": ActivityType.TEAM_SPORT,
    "BASKETBALL": ActivityType.TEAM_SPORT,
    "VOLLEYBALL": ActivityType.TEAM_SPORT,
    "ICE_HOCKEY": ActivityType.TEAM_SPORT,
}


class PolarClient:
    """One Polar AccessLink client (id and secret) talking through a shared HTTP client."""

    def __init__(
        self, http: httpx.AsyncClient, client_id: str, client_secret: str, redirect_url: str
    ) -> None:
        self._http = http
        self._auth = httpx.BasicAuth(client_id, client_secret)
        self._client_id = client_id
        self._redirect_url = redirect_url

    recovery_scopes: frozenset[str] = frozenset()  # accesslink.read_all covers everything

    def authorize_url(self, state: str, *, recovery: bool = False) -> str:
        """Where the browser goes to let the athlete allow access to their exercises."""
        query = urlencode(
            {
                "response_type": "code",
                "client_id": self._client_id,
                "scope": SCOPE,
                "redirect_uri": self._redirect_url,
                "state": state,
            }
        )
        return f"{AUTHORIZE_URL}?{query}"

    async def exchange(self, code: str, now: datetime) -> Tokens:
        """Trade the code for a token, then register the user with our client (409: already
        registered, e.g. when connecting again)."""
        data = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": self._redirect_url,
        }
        response = await request(
            self._http, "POST", TOKEN_URL, provider="Polar", data=data, auth=self._auth
        )
        if response.status_code in (400, 401):
            raise ReconnectRequiredError(
                "The Polar sign-in expired or was cancelled. Connect again."
            )
        body = _json(response)
        try:
            tokens = Tokens(
                access_token=str(body["access_token"]),
                refresh_token="",  # Polar has none: its tokens do not expire
                expires_at=now + timedelta(seconds=int(body["expires_in"])),
                provider_user_id=str(int(body["x_user_id"])),
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise ProviderError("Polar did not answer as expected. Try again later.") from exc
        registered = await self._call(
            "POST", "/users", tokens.access_token, json={"member-id": secrets.token_hex(16)}
        )
        if registered.status_code == httpx.codes.FORBIDDEN:
            raise ReconnectRequiredError(
                "Accept Polar's required consents in Polar Flow, then connect again."
            )
        if registered.status_code not in (httpx.codes.OK, httpx.codes.CONFLICT):
            raise ProviderError("Polar could not answer right now. Try again later.")
        return tokens

    async def refresh(self, refresh_token: str, now: datetime) -> Tokens:
        """Polar tokens are valid for a long time and cannot be refreshed: connect again."""
        raise ReconnectRequiredError("The Polar connection expired. Connect it again.")

    async def pull(self, access_token: str, now: datetime, cursor: int | None) -> Pulled:
        """Exercises uploaded in the last 30 days after the newest upload already seen (``cursor``:
        Polar's upload time in milliseconds), so a sync never counts the same exercises again."""
        response = await self._call("GET", "/exercises", access_token)
        _refuse_busy(response)
        if response.status_code in (httpx.codes.UNAUTHORIZED, httpx.codes.FORBIDDEN):
            raise ReconnectRequiredError("Polar no longer accepts this connection.")
        if response.status_code == httpx.codes.NO_CONTENT:
            return Pulled(cursor=cursor)
        try:
            records = response.json() if response.status_code == httpx.codes.OK else None
        except ValueError as exc:
            raise ProviderError("Polar did not answer as expected. Try again later.") from exc
        if not isinstance(records, list):
            raise ProviderError("Polar could not return the exercises. Try again later.")
        workouts: list[ImportedWorkout] = []
        skipped = 0
        newest = cursor
        for record in records:
            uploaded = _upload_ms(record.get("upload_time")) if isinstance(record, dict) else None
            if uploaded is not None and cursor is not None and uploaded <= cursor:
                continue  # brought in by an earlier sync
            if uploaded is not None:
                newest = max(newest or 0, uploaded)
            workout = workout_from_polar(record, now) if isinstance(record, dict) else None
            if workout is None:
                skipped += 1
            else:
                workouts.append(workout)
        return Pulled(cursor=newest, skipped=skipped, workouts=workouts)

    async def pull_recovery(self, access_token: str, now: datetime) -> PulledNights:
        """Polar's nights, each with the HRV of the Nightly Recharge of the same date."""
        since = now - RECOVERY_WINDOW
        sleeps = await self._list("/users/sleep", "nights", access_token)
        recharges = await self._list("/users/nightly-recharge", "recharges", access_token)
        hrv = {
            r.get("date"): _within(r.get("heart_rate_variability_avg"), 0, 1000)
            for r in recharges
            if isinstance(r, dict)
        }
        nights: list[Night] = []
        skipped = 0
        for sleep in sleeps:
            night = night_from_polar(sleep, hrv) if isinstance(sleep, dict) else None
            if night is None:
                skipped += 1
            elif night.ended_at >= since:
                nights.append(night)
        return PulledNights(since=since, nights=nights, skipped=skipped)

    async def _list(self, path: str, key: str, access_token: str) -> list[Any]:
        response = await self._call("GET", path, access_token)
        if response.status_code == httpx.codes.UNAUTHORIZED:
            raise ReconnectRequiredError("Polar no longer accepts this connection.")
        if response.status_code == httpx.codes.FORBIDDEN:
            raise RecoveryNotAllowedError("Polar does not give sleep and recovery.")
        if response.status_code == httpx.codes.NO_CONTENT:
            return []
        records = _json(response).get(key)
        if not isinstance(records, list):
            raise ProviderError("Polar did not answer as expected. Try again later.")
        return records

    revoke_needs_token = True

    async def revoke(self, access_token: str, provider_user_id: str | None) -> None:
        """Deregister the user, which revokes the token (404: already gone)."""
        if provider_user_id is None:
            return
        response = await self._call("DELETE", f"/users/{int(provider_user_id)}", access_token)
        if response.status_code not in (httpx.codes.NO_CONTENT, httpx.codes.OK, 401, 404):
            raise ProviderError("Polar could not end the connection. Try again later.")

    async def _call(
        self, method: str, path: str, access_token: str, json: dict[str, str] | None = None
    ) -> httpx.Response:
        return await request(
            self._http,
            method,
            f"{API_URL}{path}",
            provider="Polar",
            json=json,
            headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"},
        )


def _refuse_busy(response: httpx.Response) -> None:
    if response.status_code == httpx.codes.TOO_MANY_REQUESTS:
        raise ProviderBusyError("Polar could not answer right now. Try again later.")


def _json(response: httpx.Response) -> dict[str, Any]:
    _refuse_busy(response)
    if response.status_code != httpx.codes.OK:
        raise ProviderError("Polar could not answer right now. Try again later.")
    try:
        body = response.json()
    except ValueError as exc:
        raise ProviderError("Polar did not answer as expected. Try again later.") from exc
    if not isinstance(body, dict):
        raise ProviderError("Polar did not answer as expected. Try again later.")
    return body


def _upload_ms(value: object) -> int | None:
    """Polar's upload time ("2026-12-02T10:40:02.000Z") in milliseconds, or None."""
    try:
        uploaded = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return int(uploaded.timestamp() * 1000) if uploaded.tzinfo else None


def _minutes(duration: object) -> float | None:
    match = _DURATION.match(duration) if isinstance(duration, str) else None
    if match is None:
        return None
    hours, minutes, seconds = (float(g) if g else 0.0 for g in match.groups())
    return round(hours * 60 + minutes + seconds / 60, 1)


def workout_from_polar(record: dict[str, Any], now: datetime) -> ImportedWorkout | None:
    """A Polar exercise as an import, or None when it cannot be used (no id, start or duration,
    longer than a day, or starting in the future). Implausible measurements are left out."""
    exercise_id = record.get("id")
    minutes = _minutes(record.get("duration"))
    try:
        offset = timezone(timedelta(minutes=int(record.get("start_time_utc_offset") or 0)))
        start = datetime.fromisoformat(str(record["start_time"])).replace(tzinfo=offset)
    except (KeyError, TypeError, ValueError):
        return None
    if not exercise_id or minutes is None or not 0 < minutes <= 24 * 60:
        return None
    if start > now + FUTURE_TOLERANCE:
        return None
    heart_rate = record.get("heart_rate")
    heart_rate = heart_rate if isinstance(heart_rate, dict) else {}
    avg_hr = _within(heart_rate.get("average"), 30, 230)
    max_hr = _within(heart_rate.get("maximum"), 30, 240)
    if avg_hr is not None and max_hr is not None and max_hr < avg_hr:
        max_hr = None
    distance_m = _within(record.get("distance"), 0, 1_000_000)
    sport = str(record.get("detailed_sport_info") or "").upper()
    activity = _SPORTS.get(sport) or _SPORTS.get(str(record.get("sport") or "").upper())
    kcal = _within(record.get("calories"), 0, 20_000)
    try:
        return ImportedWorkout(
            source=WorkoutSource.POLAR,
            external_id=str(exercise_id)[:128],
            activity=activity or ActivityType.OTHER,
            started_at=start,
            duration_min=minutes,
            distance_km=round(distance_m / 1000, 3) if distance_m else None,
            avg_hr=avg_hr,
            max_hr=max_hr,
            kcal=round(kcal) if kcal else None,
        )
    except ValidationError:  # anything else implausible: leave the record out, never the sync
        return None


def night_from_polar(record: dict[str, Any], hrv: dict[Any, float | None]) -> Night | None:
    """A Polar night, or None when it cannot be used. Time asleep is every sleep stage, the
    unrecognised one too; interruptions are not in it."""
    try:
        start = datetime.fromisoformat(str(record["sleep_start_time"]))
        end = datetime.fromisoformat(str(record["sleep_end_time"]))
        seconds = sum(int(record[stage]) for stage in ("light_sleep", "deep_sleep", "rem_sleep"))
        seconds += int(record.get("unrecognized_sleep_stage") or 0)
    except (KeyError, TypeError, ValueError):
        return None
    if start.tzinfo is None or end.tzinfo is None:
        return None
    return Night(
        ended_at=end, started_at=start, sleep_min=seconds / 60, hrv_ms=hrv.get(record.get("date"))
    )


def _within(value: Any, low: float, high: float) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value) if low <= value <= high else None
