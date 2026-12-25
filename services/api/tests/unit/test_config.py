from __future__ import annotations

import base64
import os
from typing import Any

import pytest
from cryptography.fernet import Fernet
from pydantic import ValidationError

from buddy_coach.core.config import (
    DEV_MEDIA_KEY,
    Environment,
    LLMProviderName,
    VisionProviderName,
)
from tests.support import make_settings, production_settings


def test_short_jwt_secret_is_rejected() -> None:
    with pytest.raises(ValidationError, match="at least 32"):
        make_settings(jwt_secret="short")


def test_production_flag() -> None:
    assert production_settings().is_production
    assert not make_settings().is_production


def test_dev_llm_is_refused_in_production() -> None:
    with pytest.raises(ValidationError, match="must not run in production"):
        make_settings(environment=Environment.PRODUCTION)


@pytest.mark.parametrize("key", [None, "", "   "])
def test_anthropic_requires_api_key(key: str | None) -> None:
    with pytest.raises(ValidationError, match="anthropic_api_key is required"):
        make_settings(llm_provider=LLMProviderName.ANTHROPIC, anthropic_api_key=key)


@pytest.mark.parametrize(
    "overrides",
    [
        {"llm_model": "qwen3:8b"},
        {"llm_base_url": "http://localhost:11434/v1"},
        {"llm_base_url": "http://localhost:11434/v1", "llm_model": " "},
    ],
)
def test_openai_compatible_needs_a_base_url_and_a_model(overrides: dict[str, str]) -> None:
    with pytest.raises(ValidationError, match="llm_base_url and llm_model are required"):
        make_settings(llm_provider=LLMProviderName.OPENAI_COMPATIBLE, **overrides)


@pytest.mark.parametrize(
    "base_url", ["api.x.com/v1", "ftp://api.x.com/v1", "https://", "http:///v1", "http://[::1/v1"]
)
def test_openai_compatible_needs_an_http_url(base_url: str) -> None:
    with pytest.raises(ValidationError, match="must be an http"):
        make_settings(
            llm_provider=LLMProviderName.OPENAI_COMPATIBLE, llm_base_url=base_url, llm_model="m"
        )


def test_openai_compatible_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUDDY_LLM_PROVIDER", "openai_compatible")
    monkeypatch.setenv("BUDDY_LLM_BASE_URL", "http://localhost:11434/v1")
    monkeypatch.setenv("BUDDY_LLM_MODEL", "qwen3:8b")
    settings = make_settings()
    assert (settings.llm_provider, settings.llm_model) == (
        LLMProviderName.OPENAI_COMPATIBLE,
        "qwen3:8b",
    )
    assert settings.llm_api_key is None


@pytest.mark.parametrize(
    "value",
    [
        "http://localhost:5173,https://app.example.ch",
        '["http://localhost:5173", "https://app.example.ch"]',
        "[http://localhost:5173,https://app.example.ch]",  # what `uv run --env-file` passes on
    ],
)
def test_cors_origins_accept_a_list_in_any_common_form(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    monkeypatch.setenv("BUDDY_CORS_ORIGINS", value)
    assert make_settings().cors_origins == ["http://localhost:5173", "https://app.example.ch"]


def test_integrations_key_must_be_a_fernet_key() -> None:
    with pytest.raises(ValidationError, match="Fernet"):
        make_settings(integrations_key="not-a-key")
    assert make_settings(integrations_key=Fernet.generate_key().decode()).integrations_key


def test_production_needs_an_https_redirect_once_withings_is_set_up() -> None:
    with pytest.raises(ValidationError, match="https"):
        production_settings(withings_client_id="id")
    production_settings(
        withings_client_id="id", oauth_redirect_url="https://app.example/connections/callback"
    )


@pytest.mark.parametrize("environment", [Environment.STAGING, Environment.PRODUCTION])
def test_fake_providers_are_refused_outside_development_and_tests(
    environment: Environment,
) -> None:
    key = Fernet.generate_key().decode()
    with pytest.raises(ValidationError, match="development and tests only"):
        make_settings(environment=environment, fake_providers=True, integrations_key=key)


def test_fake_providers_need_an_integrations_key() -> None:
    with pytest.raises(ValidationError, match="integrations_key"):
        make_settings(fake_providers=True)
    key = Fernet.generate_key().decode()
    assert make_settings(
        environment=Environment.DEVELOPMENT, fake_providers=True, integrations_key=key
    ).fake_providers


@pytest.mark.parametrize(
    "url",
    [
        "postgresql+asyncpg://buddy:buddy@db:5432/buddy",  # the local Docker stack's
        "postgresql+asyncpg://buddy@db:5432/buddy",
    ],
)
def test_production_refuses_the_development_database_password(url: str) -> None:
    with pytest.raises(ValidationError, match="own password"):
        production_settings(database_url=url)


def test_production_accepts_its_own_database_password() -> None:
    url = "postgresql+asyncpg://buddy:Zx81-long-random@db:5432/buddy"
    assert production_settings(database_url=url).database_url == url


@pytest.mark.parametrize(
    "origins", [["http://app.example.ch"], ["https://app.example.ch", "http://localhost:5173"]]
)
def test_production_refuses_plain_http_cors_origins(origins: list[str]) -> None:
    with pytest.raises(ValidationError, match="https"):
        production_settings(cors_origins=origins)


def test_plain_http_cors_origins_are_fine_outside_production() -> None:
    assert make_settings(cors_origins=["http://localhost:5173"]).cors_origins


def test_registration_is_open_unless_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    assert make_settings().registration_open
    monkeypatch.setenv("BUDDY_REGISTRATION_OPEN", "false")
    assert not make_settings().registration_open


def test_food_recognition_is_off_by_default() -> None:
    assert make_settings().vision_provider is VisionProviderName.OFF


@pytest.mark.parametrize("environment", [Environment.DEVELOPMENT, Environment.TEST])
def test_the_dev_vision_provider_runs_in_development_and_tests(environment: Environment) -> None:
    settings = make_settings(environment=environment, vision_provider="dev")
    assert settings.vision_provider is VisionProviderName.DEV


def test_the_dev_vision_provider_is_refused_in_staging() -> None:
    with pytest.raises(ValidationError, match="development and tests only"):
        make_settings(environment=Environment.STAGING, vision_provider="dev")


def test_the_dev_vision_provider_is_refused_in_production() -> None:
    with pytest.raises(ValidationError, match="development and tests only"):
        production_settings(vision_provider="dev")


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"vision_model": "qwen2.5vl:7b"}, "vision_base_url must be"),
        ({"vision_base_url": "ftp://host/v1", "vision_model": "m"}, "vision_base_url must be"),
        ({"vision_base_url": "http:///v1", "vision_model": "m"}, "vision_base_url must be"),
        ({"vision_base_url": "http://localhost:11434/v1"}, "vision_model is required"),
        ({"vision_base_url": "http://localhost:11434/v1", "vision_model": " "}, "vision_model is"),
    ],
)
def test_openai_compatible_vision_needs_an_http_url_and_a_model(
    overrides: dict[str, str], message: str
) -> None:
    with pytest.raises(ValidationError, match=message):
        make_settings(vision_provider="openai_compatible", **overrides)


def test_openai_compatible_vision_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUDDY_VISION_PROVIDER", "openai_compatible")
    monkeypatch.setenv("BUDDY_VISION_BASE_URL", "http://host.docker.internal:11434/v1")
    monkeypatch.setenv("BUDDY_VISION_MODEL", "qwen2.5vl:7b")
    monkeypatch.setenv("BUDDY_VISION_API_KEY", "vision-key")
    settings = production_settings()
    assert settings.vision_provider is VisionProviderName.OPENAI_COMPATIBLE
    assert settings.vision_model == "qwen2.5vl:7b"
    assert settings.vision_api_key is not None
    assert "vision-key" not in repr(settings)  # a secret, never printed


@pytest.mark.parametrize("kind", ["llm", "vision"])
@pytest.mark.parametrize("base_url", ["http://api.example.com/v1", "http://8.8.8.8:11434/v1"])
def test_production_refuses_a_remote_model_over_plain_http(kind: str, base_url: str) -> None:
    with pytest.raises(ValidationError, match=f"{kind}_base_url must be https in production"):
        production_settings(
            **{
                f"{kind}_provider": "openai_compatible",
                f"{kind}_base_url": base_url,
                f"{kind}_model": "some-model",
            }
        )


@pytest.mark.parametrize("kind", ["llm", "vision"])
@pytest.mark.parametrize(
    "base_url",
    [
        "https://api.example.com/v1",
        "http://ollama:11434/v1",  # a container on the same Docker network
        "http://localhost:11434/v1",
        "http://host.docker.internal:11434/v1",
        "http://127.0.0.1:11434/v1",
        "http://10.0.0.5:11434/v1",
        "http://[::1]:11434/v1",
    ],
)
def test_production_accepts_https_or_a_local_model(kind: str, base_url: str) -> None:
    settings = production_settings(
        **{
            f"{kind}_provider": "openai_compatible",
            f"{kind}_base_url": base_url,
            f"{kind}_model": "some-model",
        }
    )
    assert settings.is_production


def test_plain_http_to_a_remote_model_is_fine_outside_production() -> None:
    settings = make_settings(
        vision_provider="openai_compatible",
        vision_base_url="http://api.example.com/v1",
        vision_model="m",
    )
    assert settings.vision_base_url == "http://api.example.com/v1"


def test_the_media_key_defaults_to_the_development_key() -> None:
    assert make_settings().media_key.get_secret_value() == DEV_MEDIA_KEY
    assert make_settings().media_key_bytes() == b"buddy-coach-development-only-key"


@pytest.mark.parametrize(
    "key",
    [
        "",
        "not base64!",
        base64.urlsafe_b64encode(os.urandom(16)).decode(),  # AES-128: too short
        base64.urlsafe_b64encode(os.urandom(33)).decode(),
    ],
)
def test_the_media_key_must_be_32_bytes_in_base64url(key: str) -> None:
    with pytest.raises(ValidationError, match="media_key must be 32 random bytes"):
        make_settings(media_key=key)


def test_a_media_key_without_padding_is_accepted() -> None:
    raw = os.urandom(32)
    key = base64.urlsafe_b64encode(raw).decode().rstrip("=")
    assert make_settings(media_key=key).media_key_bytes() == raw


_PRODUCTION_WITHOUT_MEDIA_KEY = {
    "llm_provider": "anthropic",
    "anthropic_api_key": "test-key",
    "database_url": "postgresql+asyncpg://buddy:prod-password@127.0.0.1:1/none",
    "cors_origins": ["https://app.example.ch"],
    "smtp_host": "mail.example.ch",
    "smtp_tls": "starttls",
    "smtp_from": "Buddy Coach <no-reply@example.ch>",
}


@pytest.mark.parametrize("environment", [Environment.STAGING, Environment.PRODUCTION])
def test_production_and_staging_refuse_a_missing_media_key(environment: Environment) -> None:
    with pytest.raises(ValidationError, match="media_key must be set to its own key"):
        make_settings(environment=environment, **_PRODUCTION_WITHOUT_MEDIA_KEY)


@pytest.mark.parametrize("environment", [Environment.STAGING, Environment.PRODUCTION])
@pytest.mark.parametrize("key", [DEV_MEDIA_KEY, DEV_MEDIA_KEY.rstrip("=")])
def test_production_and_staging_refuse_the_development_media_key(
    environment: Environment, key: str
) -> None:
    with pytest.raises(ValidationError, match="media_key must be set to its own key"):
        make_settings(environment=environment, media_key=key, **_PRODUCTION_WITHOUT_MEDIA_KEY)


def test_production_accepts_its_own_media_key() -> None:
    key = base64.urlsafe_b64encode(os.urandom(32)).decode()
    assert production_settings(media_key=key).media_key.get_secret_value() == key


# --- media key rotation (ADR-0020) -------------------------------------------------------------

_OLD_KEY = base64.urlsafe_b64encode(b"o" * 32).decode()


def test_without_a_rotation_the_media_key_has_id_1() -> None:
    settings = make_settings()
    assert settings.media_keys() == (1, {1: settings.media_key_bytes()})


def test_production_accepts_a_previous_media_key_with_its_id() -> None:
    settings = production_settings(
        media_key_id=2, media_key_previous=_OLD_KEY, media_key_previous_id=1
    )
    assert settings.media_keys() == (2, {2: settings.media_key_bytes(), 1: b"o" * 32})


def test_previous_media_key_settings_left_empty_mean_none(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUDDY_MEDIA_KEY_PREVIOUS", "")
    monkeypatch.setenv("BUDDY_MEDIA_KEY_PREVIOUS_ID", " ")
    monkeypatch.setenv("BUDDY_MEDIA_KEY_ID", "")
    assert make_settings().media_keys() == (1, {1: make_settings().media_key_bytes()})


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"media_key_previous": _OLD_KEY}, "set together"),
        ({"media_key_previous_id": 2}, "set together"),
        ({"media_key_previous": _OLD_KEY, "media_key_previous_id": 1}, "must differ from"),
        (
            {"media_key": _OLD_KEY, "media_key_previous": _OLD_KEY, "media_key_previous_id": 2},
            "media_key_previous must differ from media_key",
        ),
        ({"media_key_previous": "short", "media_key_previous_id": 2}, "32 random bytes"),
        (
            {"media_key_previous": DEV_MEDIA_KEY, "media_key_previous_id": 2},
            "must not be the development key",
        ),
        ({"media_key_id": 0}, "greater than or equal to 1"),
        ({"media_key_id": 256}, "less than or equal to 255"),
    ],
)
def test_production_refuses_a_bad_rotation_set_up(overrides: dict[str, Any], message: str) -> None:
    with pytest.raises(ValidationError, match=message):
        production_settings(**overrides)


@pytest.mark.parametrize("field", ["media_key_id", "media_key_previous_id", "media_key"])
def test_a_refused_setting_never_prints_the_key(field: str) -> None:
    secret = _OLD_KEY if field != "media_key" else _OLD_KEY[:30]  # wrong field, or cut off
    with pytest.raises(ValidationError) as refused:
        production_settings(**{field: secret})
    assert field in str(refused.value)
    assert secret[:8] not in str(refused.value)


def test_accounts_sync_by_themselves_only_when_the_owner_says_so() -> None:
    settings = make_settings()
    assert settings.auto_sync_hours == 0
    assert settings.auto_sync_providers == ["whoop", "polar"]  # Withings only when named


@pytest.mark.parametrize(
    ("value", "providers"),
    [("whoop, polar", ["whoop", "polar"]), ("", []), ('["withings"]', ["withings"])],
)
def test_the_providers_that_sync_by_themselves(value: str, providers: list[str]) -> None:
    assert make_settings(auto_sync_providers=value).auto_sync_providers == providers


@pytest.mark.parametrize(
    "wrong", [{"auto_sync_providers": "garmin"}, {"auto_sync_hours": 25}, {"auto_sync_hours": -1}]
)
def test_a_wrong_automatic_sync_setting_is_refused(wrong: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        make_settings(**wrong)
