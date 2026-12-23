"""Shared test helpers."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from garmin_fit_sdk import Encoder, Profile

from buddy_coach.consent.domain import CURRENT_VERSIONS, ConsentPurpose
from buddy_coach.core.config import Environment, Settings
from buddy_coach.core.events import DomainEvent, Handler, InProcessEventBus
from buddy_coach.core.mail import CapturingMailer
from buddy_coach.identity.totp import secret_bytes, totp

TEST_JWT_SECRET = "test-secret-" + "x" * 40
PRODUCTION_MEDIA_KEY = "cHJvZHVjdGlvbi1tZWRpYS1rZXktZm9yLXRlc3RzLTE="  # 32 bytes, tests only
UNREACHABLE_DB_URL = "postgresql+asyncpg://nobody@127.0.0.1:1/none"
DEFAULT_PASSWORD = "correct-horse-battery"


def agree(purpose: str) -> dict[str, Any]:
    """The body that gives a consent, after reading its current text."""
    return {"granted": True, "version": CURRENT_VERSIONS[ConsentPurpose(purpose)]}


SIGN_UP_CONSENT = {
    "health_data_consent": True,
    "health_data_consent_version": CURRENT_VERSIONS[ConsentPurpose.HEALTH_DATA],
}
"""What a sign-up sends for the health-data consent."""


def make_settings(**overrides: Any) -> Settings:
    """Settings for tests; no environment variables needed."""
    values: dict[str, Any] = {
        "environment": Environment.TEST,
        "database_url": UNREACHABLE_DB_URL,
        "jwt_secret": TEST_JWT_SECRET,
        "log_level": "WARNING",
    }
    values.update(overrides)
    # A developer's own .env must not leak into the tests.
    return Settings(_env_file=None, **values)  # type: ignore[call-arg]


def production_settings(**overrides: Any) -> Settings:
    """Valid production settings (real LLM provider configured)."""
    return make_settings(
        environment=Environment.PRODUCTION,
        **{
            "llm_provider": "anthropic",
            "anthropic_api_key": "test-key",
            "database_url": "postgresql+asyncpg://buddy:prod-password@127.0.0.1:1/none",
            "cors_origins": ["https://app.example.ch"],
            "smtp_host": "mail.example.ch",
            "smtp_port": 587,
            "smtp_tls": "starttls",
            "smtp_from": "Buddy Coach <no-reply@example.ch>",
            "media_key": PRODUCTION_MEDIA_KEY,
            **overrides,
        },
    )


class RecordingEventBus(InProcessEventBus):
    """In-process bus that also remembers every published event."""

    def __init__(self) -> None:
        super().__init__()
        self.published: list[DomainEvent] = []

    def subscribe(self, event_type: type[DomainEvent], handler: Handler) -> None:
        """Register a handler."""
        super().subscribe(event_type, handler)

    async def publish(self, event: DomainEvent) -> None:
        """Record, then deliver."""
        self.published.append(event)
        await super().publish(event)


class ApiClient(httpx.AsyncClient):
    """The tests' HTTP client, carrying the app's capturing mailer (the ``mailer`` fixture)."""

    def __init__(self, mailer: CapturingMailer, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.mailer = mailer


def asgi_request(path: str, headers: dict[str, str] | None = None) -> dict[str, Any]:
    """An ASGI request, for tests that watch or hold up the answer while it is sent."""
    return {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "root_path": "",
        "headers": [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()],
        "client": ("127.0.0.1", 1),
        "server": ("test", 80),
    }


def mailbox(client: httpx.AsyncClient) -> CapturingMailer:
    """The mailer handed to the test client by the ``client`` fixture."""
    assert isinstance(client, ApiClient), "use the client fixture"
    return client.mailer


def last_code(client: httpx.AsyncClient, email: str) -> str:
    """The 6-digit code in the newest mail to an address."""
    mails = mailbox(client).to(email.strip().lower())
    assert mails, f"no mail to {email}"
    match = re.search(r"\b\d{6}\b", mails[-1].body)
    assert match, "the newest mail has no code"
    return match.group()


async def register(
    client: httpx.AsyncClient, email: str = "athlete@example.com", password: str = DEFAULT_PASSWORD
) -> httpx.Response:
    """Start a sign-up with the health-data consent (202, the code goes to the mailbox)."""
    response = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, **SIGN_UP_CONSENT},
    )
    assert response.status_code == 202, response.text
    return response


async def register_and_login(
    client: httpx.AsyncClient, email: str = "athlete@example.com", password: str = DEFAULT_PASSWORD
) -> dict[str, str]:
    """Create an account (with the health-data consent), confirm its address with the mailed
    code and return auth headers for it."""
    await register(client, email, password)
    tokens = await client.post(
        "/api/v1/auth/verify",
        json={"email": email, "code": last_code(client, email), "password": password},
    )
    assert tokens.status_code == 200, tokens.text
    return {"Authorization": f"Bearer {tokens.json()['access_token']}"}


def totp_code(secret: str, steps_ahead: int = 0) -> str:
    """The authenticator app's code for ``secret``, now or ``steps_ahead`` 30-second steps later
    (the server accepts one step ahead; a step already used is refused, so a second use in the
    same step needs ``steps_ahead=1``)."""
    at = datetime.now(UTC) + timedelta(seconds=30 * steps_ahead)
    return totp(secret_bytes(secret), at)


async def enable_totp(
    client: httpx.AsyncClient, headers: dict[str, str], password: str = DEFAULT_PASSWORD
) -> tuple[str, list[str]]:
    """Turn two-step login on with the current step's code; returns the secret and the ten
    recovery codes. The next app code accepted is ``totp_code(secret, 1)``."""
    started = await client.post(
        "/api/v1/users/me/mfa/totp", json={"password": password}, headers=headers
    )
    assert started.status_code == 200, started.text
    secret = started.json()["secret"]
    confirmed = await client.post(
        "/api/v1/users/me/mfa/totp/confirm", json={"code": totp_code(secret)}, headers=headers
    )
    assert confirmed.status_code == 200, confirmed.text
    return secret, confirmed.json()["recovery_codes"]


async def allow_ai_coach(client: httpx.AsyncClient, headers: dict[str, str]) -> None:
    """Give the consent the coach needs."""
    response = await client.put(
        "/api/v1/privacy/consents/ai_coach", json=agree("ai_coach"), headers=headers
    )
    assert response.status_code == 200, response.text


VALID_PROFILE: dict[str, Any] = {
    "birth_year": 1998,
    "sex": "male",
    "height_cm": 182,
    "weight_kg": 79,
    "experience": "intermediate",
    "coach_style": "data_driven",
    "available_days_per_week": 5,
    "minutes_per_session": 60,
    "timezone": "Europe/Zurich",
    "locale": "en",
}


FIT_START = datetime(2026, 11, 18, 7, 0, tzinfo=UTC)


def fit_file(*sessions: dict[str, Any]) -> bytes:
    """A FIT activity file, written with Garmin's SDK."""
    encoder = Encoder()
    encoder.on_mesg(
        Profile["mesg_num"]["FILE_ID"],
        {
            "type": "activity",
            "manufacturer": "garmin",
            "product": 1,
            "time_created": FIT_START,
            "serial_number": 1,
        },
    )
    for session in sessions:
        encoder.on_mesg(Profile["mesg_num"]["SESSION"], session)
    data: bytes = encoder.close()
    return data


FIT_RUN = {
    "start_time": FIT_START,
    "timestamp": FIT_START + timedelta(minutes=50),
    "sport": "running",
    "sub_sport": "trail",
    "total_elapsed_time": 3000.0,
    "total_timer_time": 2952.0,
    "total_distance": 10200.0,
    "total_ascent": 120,
    "avg_heart_rate": 152,
    "max_heart_rate": 175,
    "total_calories": 720,
}
