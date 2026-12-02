"""Public response models of the recognition module."""

from __future__ import annotations

from pydantic import BaseModel, Field

from buddy_coach.core.config import VisionProviderName


class RecognisedItemOut(BaseModel):
    """One food on the photo."""

    name: str = Field(description="A generic English food name, to check and search for")
    grams: int = Field(description="The model's estimate, rounded to 5 g; the user checks it")


class RecognitionOut(BaseModel):
    """What the vision model saw. Nothing is logged until the user adds each item to a meal."""

    dish: str
    items: list[RecognisedItemOut]
    provider: VisionProviderName = Field(
        description="'dev': a fixed development result, not from a model"
    )


class RecognitionStatusOut(BaseModel):
    """Whether food recognition is on, and who receives the photos."""

    enabled: bool
    provider_label: str | None = Field(
        description="Who receives meal photos, e.g. a host name; 'none: …' when nothing leaves "
        "the server; null when recognition is off"
    )
