"""Application settings loaded from environment variables (prefix ``BUDDY_``)."""

from __future__ import annotations

import base64
import binascii
import ipaddress
from enum import StrEnum
from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import urlsplit

from cryptography.fernet import Fernet
from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

MIN_SECRET_LENGTH = 32
DEV_DATABASE_PASSWORD = "buddy"  # noqa: S105  # the local Docker stack's, refused in production
DEV_MEDIA_KEY = "YnVkZHktY29hY2gtZGV2ZWxvcG1lbnQtb25seS1rZXk="
"""Photo key for development and tests (in .env.example too); production and staging refuse it."""
MEDIA_KEY_BYTES = 32
AutoSyncProvider = Literal["withings", "whoop", "polar"]


class Environment(StrEnum):
    """Deployment environment."""

    DEVELOPMENT = "development"
    TEST = "test"
    STAGING = "staging"
    PRODUCTION = "production"


class MailBackend(StrEnum):
    """Where outgoing e-mails go."""

    SMTP = "smtp"  # an SMTP server: Mailpit in development, the provider in production
    FILE = "file"  # one file per mail in ``mail_dir``; development and tests only (end-to-end)


class SmtpTls(StrEnum):
    """How the SMTP connection is encrypted."""

    NONE = "none"  # Mailpit on this computer only; refused in production
    STARTTLS = "starttls"  # usually port 587
    SSL = "ssl"  # implicit TLS, usually port 465


# SMTP hosts that are only a local mail catcher (Mailpit), never a real provider.
LOCAL_SMTP_HOSTS = {"", "localhost", "127.0.0.1", "::1", "mailpit", "mail"}


class LLMProviderName(StrEnum):
    """Which LLM backs the coach agents."""

    DEV = "dev"  # deterministic stand-in, no API key, never in production
    ANTHROPIC = "anthropic"
    OPENAI_COMPATIBLE = "openai_compatible"  # Ollama, LM Studio, Groq, Gemini, OpenRouter


class VisionProviderName(StrEnum):
    """Which vision model recognises food on meal photos."""

    OFF = "off"
    DEV = "dev"  # fixed result, no model; development and tests only
    OPENAI_COMPATIBLE = "openai_compatible"  # Ollama, LM Studio or a hosted vision model


def _is_http_url(value: str | None) -> bool:
    """True for an http(s) URL with a host name."""
    try:
        parts = urlsplit(value or "")
        return parts.scheme in {"http", "https"} and bool(parts.hostname)
    except ValueError:
        return False


_LOCAL_NAMES = frozenset({"localhost", "host.docker.internal"})


def _is_https_or_local(value: str | None) -> bool:
    """True for https, or for http to this machine or a private network: a loopback or private
    address, ``localhost``, or a name without a dot (a container on the same Docker network)."""
    try:
        parts = urlsplit(value or "")
        host = (parts.hostname or "").lower()
    except ValueError:
        return False
    if parts.scheme == "https":
        return True
    if host in _LOCAL_NAMES or (host and "." not in host):
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return address.is_loopback or address.is_private


def _decode_media_key(value: str) -> bytes:
    """32 bytes from base64url (with or without padding), else ``ValueError``."""
    text = value.strip()
    try:
        key = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except (binascii.Error, ValueError) as exc:
        msg = "media_key must be 32 random bytes in base64url (docs/running.md)"
        raise ValueError(msg) from exc
    if len(key) != MEDIA_KEY_BYTES:
        msg = "media_key must be 32 random bytes in base64url (docs/running.md)"
        raise ValueError(msg)
    return key


class Settings(BaseSettings):
    """All runtime configuration. Values come from the environment or a ``.env`` file."""

    model_config = SettingsConfigDict(
        env_prefix="BUDDY_",
        env_file=".env",
        extra="ignore",
        hide_input_in_errors=True,  # a refused value may be a key: never in the start-up log
    )

    environment: Environment = Environment.DEVELOPMENT
    database_url: str = "postgresql+asyncpg://buddy:buddy@localhost:5432/buddy"
    database_pool_size: int = Field(default=10, ge=1, le=100)
    jwt_secret: SecretStr
    jwt_algorithm: str = "HS256"
    jwt_issuer: str = "buddy-coach"
    jwt_audience: str = "buddy-coach-api"
    access_token_ttl_minutes: int = Field(default=15, ge=1, le=60)
    refresh_token_ttl_days: int = Field(default=30, ge=1, le=90)
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:5173"],
        description='A JSON list or comma-separated: ["https://a.ch","https://b.ch"] or a,b',
    )
    log_level: str = "INFO"
    llm_provider: LLMProviderName = LLMProviderName.DEV
    llm_model: str = "claude-sonnet-5-5"
    anthropic_api_key: SecretStr | None = None
    llm_base_url: str | None = None  # openai_compatible, e.g. http://localhost:11434/v1
    llm_api_key: SecretStr | None = None  # openai_compatible; local servers need none
    vision_provider: VisionProviderName = VisionProviderName.OFF
    """Food recognition on meal photos; off unless configured."""
    vision_base_url: str | None = None  # openai_compatible, e.g. http://localhost:11434/v1
    vision_model: str | None = None  # openai_compatible, e.g. qwen2.5vl:7b
    vision_api_key: SecretStr | None = None  # local servers need none
    media_dir: str = "./media"  # photos on local disk; an S3-compatible store later
    media_key: SecretStr = SecretStr(DEV_MEDIA_KEY)
    """Encrypts photo files at rest (AES-256-GCM, ADR-0013): 32 bytes, base64url. Losing it
    loses every photo. Every new write uses it (ADR-0020)."""
    media_key_id: int = Field(default=1, ge=1, le=255)
    """The id written next to everything encrypted with ``media_key`` (photo files, TOTP
    secrets); a new key gets a new id (ADR-0020)."""
    media_key_previous: SecretStr | None = None
    """The key before a rotation, only read, until ``rotate-media-key`` says it is no longer
    needed (ADR-0020)."""
    media_key_previous_id: int | None = Field(default=None, ge=1, le=255)
    """The id of ``media_key_previous``; set with it."""
    media_read_plaintext: bool = True
    """Read photo files stored as plain JPEGs before encryption; turn off once encrypt-photos
    reports 0 encrypted (then a plain file is refused, 500 ``photo_unreadable``)."""
    meal_photo_retention_days: int = Field(default=90, ge=1, le=3650)
    coach_retention_days: int = Field(default=90, ge=1, le=3650)
    """The conversation with the coach is deleted after this many days (ADR-0021)."""
    coach_safety_classifier: bool = False
    """Optional additive LLM safety classifier behind the deterministic Safety Guard floor."""
    # Direct account connections: tokens are encrypted with this Fernet key; a provider is
    # offered only when its client id and secret are set too.
    integrations_key: SecretStr | None = None
    oauth_redirect_url: str = "http://localhost:5173/connections/callback"
    withings_client_id: str | None = None
    withings_client_secret: SecretStr | None = None
    whoop_client_id: str | None = None
    whoop_client_secret: SecretStr | None = None
    polar_client_id: str | None = None
    polar_client_secret: SecretStr | None = None
    polar_webhook_secret: SecretStr | None = None
    """HMAC-SHA256 secret for Polar AccessLink webhook signatures; unset disables the endpoint."""
    withings_webhook_secret: SecretStr | None = None
    """Shared token appended as ``?token=...`` on Withings notification callbacks; unset
    disables the endpoint."""
    metrics_token: SecretStr | None = None
    """ASCII bearer token protecting ``GET /metrics`` (e.g. ``openssl rand -hex 32``); unset
    returns 404."""
    auto_sync_hours: int = Field(default=0, ge=0, le=24)
    """Connected accounts sync by themselves about this often (``sync-accounts``, run hourly by a
    timer, ADR-0029); 0 is off. The hub tells athletes, so set it only where the timer runs."""
    auto_sync_providers: Annotated[list[AutoSyncProvider], NoDecode] = ["whoop", "polar"]
    """The providers that may sync by themselves, comma-separated; the others only on request.
    Withings only when named: whether its terms allow it is an open question (ADR-0029)."""
    fake_providers: bool = False
    """Stand-ins for Withings, WHOOP and Polar without keys or internet; development and tests
    only."""
    registration_open: bool = True
    """False refuses new accounts (403 ``registration_closed``); existing accounts still log in."""
    attempt_limits: bool = True
    """Limits on sign-up, login, codes and account deletion per IP address and per account. Only
    the end-to-end tests turn them off (every browser comes from one address); refused outside
    development and tests."""
    # E-mail (verification and password-reset codes). Development sends to Mailpit.
    mail_backend: MailBackend = MailBackend.SMTP
    mail_dir: str = "./mail"  # mail_backend "file" only
    smtp_host: str = "localhost"
    smtp_port: int = Field(default=1025, ge=1, le=65535)
    smtp_user: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from: str = "Buddy Coach <no-reply@buddy-coach.localhost>"
    smtp_tls: SmtpTls = SmtpTls.NONE

    @field_validator("cors_origins", "auto_sync_providers", mode="before")
    @classmethod
    def _list_or_commas(cls, value: object) -> object:
        # Some .env loaders (e.g. `uv run --env-file`) drop the inner quotes of a JSON list, so
        # both forms are accepted: brackets and quotes around the items are optional.
        if isinstance(value, str):
            items = value.strip().removeprefix("[").removesuffix("]").split(",")
            return [i.strip().strip("\"'") for i in items if i.strip().strip("\"'")]
        return value

    @field_validator("cors_origins")
    @classmethod
    def _origins_are_explicit(cls, value: list[str]) -> list[str]:
        # The web session cookie is sent with credentialed requests: never to any origin.
        if "*" in value:
            msg = "cors_origins must list the web app's origins, not '*'"
            raise ValueError(msg)
        return [origin.rstrip("/") for origin in value]

    @field_validator("metrics_token")
    @classmethod
    def _metrics_token_is_visible_ascii(cls, value: SecretStr | None) -> SecretStr | None:
        if value is None:
            return None
        stripped = value.get_secret_value().strip()
        if not stripped:
            return None
        if not all("!" <= char <= "~" for char in stripped):
            msg = (
                "metrics_token must contain only visible ASCII characters, no spaces "
                "(e.g. openssl rand -hex 32)"
            )
            raise ValueError(msg)
        return SecretStr(stripped)

    @field_validator("jwt_secret")
    @classmethod
    def _secret_is_long_enough(cls, value: SecretStr) -> SecretStr:
        # Short HMAC secrets can be brute-forced; refuse to start with one.
        if len(value.get_secret_value()) < MIN_SECRET_LENGTH:
            msg = f"jwt_secret must be at least {MIN_SECRET_LENGTH} characters"
            raise ValueError(msg)
        return value

    @field_validator("integrations_key")
    @classmethod
    def _key_is_fernet(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None:
            try:
                Fernet(value.get_secret_value())
            except ValueError as exc:
                msg = "integrations_key must be a Fernet key (Fernet.generate_key())"
                raise ValueError(msg) from exc
        return value

    @field_validator("media_key_id", mode="before")
    @classmethod
    def _empty_id_means_the_default(cls, value: object) -> object:
        return 1 if isinstance(value, str) and not value.strip() else value

    @field_validator("media_key_previous", "media_key_previous_id", mode="before")
    @classmethod
    def _empty_means_unset(cls, value: object) -> object:
        # `BUDDY_MEDIA_KEY_PREVIOUS=` left empty in .env after a rotation means no previous key.
        return None if isinstance(value, str) and not value.strip() else value

    @field_validator("media_key", "media_key_previous")
    @classmethod
    def _media_key_is_32_bytes(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None:
            _decode_media_key(value.get_secret_value())
        return value

    @model_validator(mode="after")
    def _redirect_is_safe_in_production(self) -> Settings:
        if (
            self.is_production
            and (self.withings_client_id or self.whoop_client_id or self.polar_client_id)
            and not self.oauth_redirect_url.startswith("https://")
        ):
            msg = "oauth_redirect_url must be https in production"
            raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _fake_providers_only_locally(self) -> Settings:
        if self.fake_providers and self.environment not in {
            Environment.DEVELOPMENT,
            Environment.TEST,
        }:
            msg = "fake_providers is for development and tests only"
            raise ValueError(msg)
        if self.fake_providers and self.integrations_key is None:
            msg = "fake_providers needs integrations_key (tokens are stored encrypted)"
            raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _local_only_switches(self) -> Settings:
        local = self.environment in {Environment.DEVELOPMENT, Environment.TEST}
        if not local and self.mail_backend is MailBackend.FILE:
            msg = "mail_backend 'file' is for development and tests only"
            raise ValueError(msg)
        if not local and not self.attempt_limits:
            msg = "attempt_limits can be turned off in development and tests only"
            raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _llm_is_configured(self) -> Settings:
        key = self.anthropic_api_key.get_secret_value().strip() if self.anthropic_api_key else ""
        if self.llm_provider is LLMProviderName.ANTHROPIC and not key:
            msg = "anthropic_api_key is required when llm_provider is 'anthropic'"
            raise ValueError(msg)
        if self.llm_provider is LLMProviderName.OPENAI_COMPATIBLE and (
            not self.llm_base_url
            or "llm_model" not in self.model_fields_set
            or not self.llm_model.strip()
        ):
            msg = "llm_base_url and llm_model are required when llm_provider is 'openai_compatible'"
            raise ValueError(msg)
        if self.llm_provider is LLMProviderName.OPENAI_COMPATIBLE and not _is_http_url(
            self.llm_base_url
        ):
            msg = "llm_base_url must be an http(s) URL with a host"
            raise ValueError(msg)
        if self.is_production and self.llm_provider is LLMProviderName.DEV:
            msg = "the dev LLM provider must not run in production"
            raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _vision_is_configured(self) -> Settings:
        if self.vision_provider is VisionProviderName.DEV and self.environment not in {
            Environment.DEVELOPMENT,
            Environment.TEST,
        }:
            msg = "the dev vision provider is for development and tests only"
            raise ValueError(msg)
        if self.vision_provider is VisionProviderName.OPENAI_COMPATIBLE:
            if not _is_http_url(self.vision_base_url):
                msg = "vision_base_url must be an http(s) URL with a host"
                raise ValueError(msg)
            if not (self.vision_model or "").strip():
                msg = "vision_model is required when vision_provider is 'openai_compatible'"
                raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _production_is_not_a_dev_setup(self) -> Settings:
        if not self.is_production:
            return self
        if urlsplit(self.database_url).password in {None, "", DEV_DATABASE_PASSWORD}:
            msg = "database_url needs its own password in production, not the development one"
            raise ValueError(msg)
        if not all(origin.startswith("https://") for origin in self.cors_origins):
            msg = "cors_origins must all be https in production"
            raise ValueError(msg)
        # Prompts, health context and meal photos never cross the internet unencrypted.
        if self.llm_provider is LLMProviderName.OPENAI_COMPATIBLE and not _is_https_or_local(
            self.llm_base_url
        ):
            msg = "llm_base_url must be https in production unless the model runs locally"
            raise ValueError(msg)
        if self.vision_provider is VisionProviderName.OPENAI_COMPATIBLE and not _is_https_or_local(
            self.vision_base_url
        ):
            msg = "vision_base_url must be https in production unless the model runs locally"
            raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _open_registration_has_real_mail(self) -> Settings:
        if self.environment not in {Environment.STAGING, Environment.PRODUCTION}:
            return self
        # Sign-ups need the verification code to arrive: a real provider over TLS.
        if self.registration_open and (
            self.smtp_host.strip().lower() in LOCAL_SMTP_HOSTS
            or self.smtp_tls is SmtpTls.NONE
            or "localhost" in self.smtp_from
        ):
            msg = (
                "registration_open needs an e-mail provider in staging and production: "
                "smtp_host, smtp_from and smtp_tls (starttls or ssl), not Mailpit"
            )
            raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _media_key_is_not_the_development_key(self) -> Settings:
        if self.environment in {
            Environment.PRODUCTION,
            Environment.STAGING,
        } and self.media_key_bytes() == _decode_media_key(DEV_MEDIA_KEY):
            msg = "media_key must be set to its own key in production and staging (docs/hosting.md)"
            raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _previous_media_key_is_another_key(self) -> Settings:
        previous = self.media_key_previous_bytes()
        if (previous is None) != (self.media_key_previous_id is None):
            msg = "media_key_previous and media_key_previous_id are set together (ADR-0020)"
            raise ValueError(msg)
        if previous is None:
            return self
        if self.media_key_previous_id == self.media_key_id:
            msg = "media_key_previous_id must differ from media_key_id (ADR-0020)"
            raise ValueError(msg)
        if previous == self.media_key_bytes():
            msg = "media_key_previous must differ from media_key (ADR-0020)"
            raise ValueError(msg)
        if self.environment in {
            Environment.PRODUCTION,
            Environment.STAGING,
        } and previous == _decode_media_key(DEV_MEDIA_KEY):
            msg = "media_key_previous must not be the development key in production and staging"
            raise ValueError(msg)
        return self

    @model_validator(mode="after")
    def _metrics_token_length(self) -> Settings:
        if (
            self.environment in {Environment.PRODUCTION, Environment.STAGING}
            and self.metrics_token is not None
            and len(self.metrics_token.get_secret_value()) < MIN_SECRET_LENGTH
        ):
            msg = (
                f"metrics_token must be at least {MIN_SECRET_LENGTH} characters "
                "in staging and production"
            )
            raise ValueError(msg)
        return self

    def media_key_bytes(self) -> bytes:
        """The photo encryption key as 32 raw bytes."""
        return _decode_media_key(self.media_key.get_secret_value())

    def media_key_previous_bytes(self) -> bytes | None:
        """The key before a rotation as 32 raw bytes, if one is set."""
        if self.media_key_previous is None:
            return None
        return _decode_media_key(self.media_key_previous.get_secret_value())

    def media_keys(self) -> tuple[int, dict[int, bytes]]:
        """The current key's id and every configured key by id (ADR-0020)."""
        keys = {self.media_key_id: self.media_key_bytes()}
        previous = self.media_key_previous_bytes()
        if previous is not None and self.media_key_previous_id is not None:
            keys[self.media_key_previous_id] = previous
        return self.media_key_id, keys

    @property
    def secure_cookies(self) -> bool:
        """Cookies carry ``Secure`` everywhere but on a developer's or test machine, where the
        web app runs over plain http on localhost."""
        return self.environment not in {Environment.DEVELOPMENT, Environment.TEST}

    @property
    def is_production(self) -> bool:
        """True when running in production."""
        return self.environment is Environment.PRODUCTION


@lru_cache
def get_settings() -> Settings:
    """Return the cached settings instance."""
    return Settings()  # values come from the environment
