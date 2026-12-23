"""Public request/response models of the consent module."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from buddy_coach.consent.domain import ConsentPurpose


class ConsentOut(BaseModel):
    """The state of one purpose."""

    purpose: ConsentPurpose
    granted: bool = Field(description="The latest decision (false when never asked)")
    current: bool = Field(description="Granted for the purpose's current version")
    changed_at: datetime | None = Field(description="When the latest decision was made")


class ConsentsOut(BaseModel):
    """Every purpose, and who receives the coach's task context."""

    consents: list[ConsentOut]
    ai_recipient: str = Field(
        description="Who the AI coach sends task context to, e.g. 'Anthropic (USA)'; "
        "'none: …' when nothing leaves the server"
    )


class ConsentIn(BaseModel):
    """Give or withdraw consent for one purpose."""

    granted: bool
    version: int | None = Field(
        default=None,
        description="When giving consent: the version of the text the user was shown. Missing or "
        "not the current one: 409 consent_text_outdated, nothing is recorded",
    )


class ConsentRecordOut(BaseModel):
    """One consent decision, for the data export."""

    model_config = ConfigDict(from_attributes=True)

    purpose: ConsentPurpose
    granted: bool
    version: int = Field(validation_alias="purpose_version")
    changed_at: datetime
