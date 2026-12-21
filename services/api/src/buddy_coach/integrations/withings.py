"""Withings Public API client: OAuth 2 tokens and weight measurements.

Withings answers HTTP 200 with a ``status`` field; anything but 0 is an error. Codes, tokens and
response bodies are never logged.

Disconnecting revokes the access at Withings (``action=revoke`` on the OAuth endpoint), which
invalidates the user's access and refresh tokens. It names the Withings user id from the token
answer and is signed: a one-time nonce from the signature endpoint, then an HMAC-SHA256 of the
sorted ``action,client_id,nonce`` values keyed with the client secret.
"""

from __future__ import annotations

import hashlib
import hmac
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlencode

import httpx

from buddy_coach.body.domain import WeightSource
from buddy_coach.body.schemas import ImportedWeight
from buddy_coach.core.db import utcnow
from buddy_coach.integrations.clients import Pulled, Tokens
from buddy_coach.integrations.domain import (
    FIRST_SYNC,
    MAX_PAGES,
    WITHINGS_WEIGHT,
    MeasurePage,
    ProviderError,
    ReconnectRequiredError,
    parse_withings_measures,
)
from buddy_coach.integrations.http import request

AUTHORIZE_URL = "https://account.withings.com/oauth2_user/authorize2"
TOKEN_URL = "https://wbsapi.withings.net/v2/oauth2"  # noqa: S105  # a URL, not a secret
MEASURE_URL = "https://wbsapi.withings.net/measure"
SIGNATURE_URL = "https://wbsapi.withings.net/v2/signature"
SCOPE = "user.metrics"
REAL_MEASURES = 1
"""``category`` 1: real measurements (2 would be the user's goals)."""
REFUSED = frozenset({100, 101, 102, 200, 343, 401})
"""Statuses meaning Withings no longer accepts the token; any other error is passing."""
REFUSED_GRANT = REFUSED | {304, 503}
"""On the token endpoint also a bad or used code and an invalid refresh token."""


class WithingsClient:
    """One Withings app (client id and secret) talking through a shared HTTP client."""

    def __init__(
        self,
        http: httpx.AsyncClient,
        client_id: str,
        client_secret: str,
        redirect_url: str,
        now: Callable[[], datetime] = utcnow,
    ) -> None:
        self._now = now
        self._http = http
        self._client_id = client_id
        self._client_secret = client_secret
        self._redirect_url = redirect_url

    def authorize_url(self, state: str) -> str:
        """Where the browser goes to let the athlete allow access to their weights."""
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
        """Trade the one-time code (valid 30 seconds) for tokens."""
        body = await self._token_call(
            {"grant_type": "authorization_code", "code": code, "redirect_uri": self._redirect_url},
            on_error="The Withings sign-in expired or was cancelled. Connect again.",
        )
        return _tokens(body, now)

    async def refresh(self, refresh_token: str, now: datetime) -> Tokens:
        """A new token pair; the old refresh token stops working soon after."""
        body = await self._token_call(
            {"grant_type": "refresh_token", "refresh_token": refresh_token},
            on_error="Withings no longer accepts this connection. Connect it again.",
        )
        return _tokens(body, now)

    async def pull(self, access_token: str, now: datetime, cursor: int | None) -> Pulled:
        """Weigh-ins changed since ``cursor`` (Withings' ``updatetime``), or the last year."""
        weights: list[ImportedWeight] = []
        new_cursor, offset = cursor, 0
        for _ in range(MAX_PAGES):
            page = await self.weights(
                access_token, now, since=cursor, start=now - FIRST_SYNC, offset=offset
            )
            if page.update_time is not None and offset == 0:
                new_cursor = page.update_time
            weights += [
                ImportedWeight(
                    source=WeightSource.WITHINGS,
                    external_id=r.external_id,
                    measured_at=r.measured_at,
                    weight_kg=r.weight_kg,
                )
                for r in page.readings
            ]
            if not page.more:
                return Pulled(cursor=new_cursor, weights=weights)
            if page.offset <= offset:
                raise ProviderError("Withings did not answer as expected. Try again later.")
            offset = page.offset
        # Too many pages: keep the old cursor so the next sync continues where this one began.
        return Pulled(cursor=cursor, weights=weights)

    async def weights(
        self, access_token: str, now: datetime, *, since: int | None, start: datetime, offset: int
    ) -> MeasurePage:
        """One page of weigh-ins: changed since the ``since`` cursor, or measured after
        ``start`` on the first sync."""
        params: dict[str, Any] = {
            "action": "getmeas",
            "meastype": WITHINGS_WEIGHT,
            "category": REAL_MEASURES,
        }
        if since is None:
            params |= {"startdate": int(start.timestamp()), "enddate": int(now.timestamp())}
        else:
            params["lastupdate"] = since
        if offset:
            params["offset"] = offset
        payload = await self._post(
            MEASURE_URL, params, headers={"Authorization": f"Bearer {access_token}"}
        )
        status = payload.get("status")
        if status in REFUSED:
            raise ReconnectRequiredError("Withings no longer accepts this connection.")
        if status != 0:
            raise ProviderError("Withings could not return the weights. Try again later.")
        try:
            return parse_withings_measures(_body(payload), now)
        except (KeyError, TypeError, ValueError) as exc:
            raise ProviderError("Withings did not answer as expected. Try again later.") from exc

    revoke_needs_token = False

    async def revoke(self, access_token: str, provider_user_id: str | None) -> None:
        """Revoke the access granted by the Withings user (no user id stored: nothing to do).
        The access token is not used."""
        if provider_user_id is None or not _is_number(provider_user_id):
            return
        timestamp = str(int(self._now().timestamp()))
        nonce_answer = await self._post(
            SIGNATURE_URL,
            {
                "action": "getnonce",
                "client_id": self._client_id,
                "timestamp": timestamp,
                "signature": self._sign("getnonce", timestamp),
            },
        )
        nonce = _body(nonce_answer).get("nonce") if nonce_answer.get("status") == 0 else None
        if not isinstance(nonce, str) or not nonce:
            raise ProviderError("Withings could not end the connection. Try again later.")
        payload = await self._post(
            TOKEN_URL,
            {
                "action": "revoke",
                "client_id": self._client_id,
                "nonce": nonce,
                "signature": self._sign("revoke", nonce),
                "userid": provider_user_id,
            },
        )
        if payload.get("status") != 0:
            raise ProviderError("Withings could not end the connection. Try again later.")

    def _sign(self, action: str, value: str) -> str:
        """The signature of ``action,client_id,<nonce or timestamp>`` (alphabetical by key)."""
        message = f"{action},{self._client_id},{value}".encode()
        return hmac.new(self._client_secret.encode(), message, hashlib.sha256).hexdigest()

    async def _token_call(self, params: dict[str, str], *, on_error: str) -> dict[str, Any]:
        payload = await self._post(
            TOKEN_URL,
            {
                "action": "requesttoken",
                "client_id": self._client_id,
                "client_secret": self._client_secret,
                **params,
            },
        )
        status = payload.get("status")
        if status in REFUSED_GRANT:
            raise ReconnectRequiredError(on_error)
        if status != 0:
            raise ProviderError("Withings could not sign in right now. Try again later.")
        return _body(payload)

    async def _post(
        self, url: str, data: dict[str, Any], headers: dict[str, str] | None = None
    ) -> dict[str, Any]:
        response = await request(
            self._http, "POST", url, provider="Withings", data=data, headers=headers
        )
        try:
            response.raise_for_status()
            payload = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise ProviderError("Withings did not answer. Try again later.") from exc
        if not isinstance(payload, dict):
            raise ProviderError("Withings did not answer as expected. Try again later.")
        return payload


def _body(payload: dict[str, Any]) -> dict[str, Any]:
    body = payload.get("body")
    if not isinstance(body, dict):
        raise ProviderError("Withings did not answer as expected. Try again later.")
    return body


def _is_number(text: str) -> bool:
    return text.isascii() and text.isdigit() and len(text) <= 64


def _user_id(value: Any) -> str | None:
    """Withings' user id (a number), kept for revoking; anything else is left out."""
    text = str(value) if isinstance(value, int | str) and not isinstance(value, bool) else ""
    return text if _is_number(text) else None


def _tokens(body: dict[str, Any], now: datetime) -> Tokens:
    try:
        return Tokens(
            access_token=str(body["access_token"]),
            refresh_token=str(body["refresh_token"]),
            expires_at=now + timedelta(seconds=int(body["expires_in"])),
            provider_user_id=_user_id(body.get("userid")),
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise ProviderError("Withings did not answer as expected. Try again later.") from exc
