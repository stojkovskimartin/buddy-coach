"""Photo processing, free of frameworks: decode safely, shrink, strip metadata."""

from __future__ import annotations

import io
from dataclasses import dataclass
from datetime import date
from enum import StrEnum

from PIL import Image, ImageOps, UnidentifiedImageError

from buddy_coach.core.errors import DomainError, ValidationFailedError

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 25_000_000
"""Larger images are refused before decoding (decompression bombs)."""
FULL_EDGE = 1280
THUMB_EDGE = 320
MODEL_EDGE = 768
"""Meal photos sent to the vision model are at most this large: enough to tell the food apart."""
JPEG_QUALITY = 80
MAX_RANGE_DAYS = 366
ACCEPTED_FORMATS = ("JPEG", "PNG", "WEBP")


class PhotoKind(StrEnum):
    """What a photo shows. Meal photos expire; the others stay until deleted."""

    MEAL = "meal"
    PROGRESS = "progress"
    AVATAR = "avatar"


DAILY_LIMITS: dict[PhotoKind, int] = {
    PhotoKind.MEAL: 20,
    PhotoKind.PROGRESS: 5,
    PhotoKind.AVATAR: 10,
}
"""Photos of one kind a user keeps per day (the user's local day)."""
MAX_PHOTOS_PER_USER = 2000


class PhotoQuotaExceededError(DomainError):
    """The user reached a photo limit; the problem body carries the limit."""

    status_code = 429
    code = "photo_quota_exceeded"
    title = "Photo limit reached"

    def __init__(self, detail: str, limit: int) -> None:
        super().__init__(detail)
        self.limit = limit

    def problem_extra(self) -> dict[str, int]:
        """The limit that was reached."""
        return {"limit": self.limit}


def check_quota(kind: PhotoKind, of_kind_today: int, total: int) -> None:
    """Refuse one more photo when the user has the day's limit of this kind or the total."""
    if total >= MAX_PHOTOS_PER_USER:
        raise PhotoQuotaExceededError(
            f"You have {MAX_PHOTOS_PER_USER} photos, the most an account can keep. "
            "Delete some to add new ones.",
            MAX_PHOTOS_PER_USER,
        )
    limit = DAILY_LIMITS[kind]
    if of_kind_today >= limit:
        raise PhotoQuotaExceededError(
            f"At most {limit} {kind.value} photos per day. Try again tomorrow.", limit
        )


@dataclass(frozen=True, slots=True)
class ProcessedPhoto:
    """A re-encoded JPEG without metadata, and its thumbnail."""

    full: bytes
    thumb: bytes
    width: int
    height: int


def _jpeg(image: Image.Image) -> bytes:
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=JPEG_QUALITY, optimize=True)  # no exif, no icc profile
    return out.getvalue()


def process_photo(data: bytes) -> ProcessedPhoto:
    """Decode JPEG, PNG or WebP only, turn it upright, shrink it first (so later steps work on
    1280 px, not on the full image), flatten transparency onto white and re-encode as JPEG;
    EXIF (incl. GPS) and colour profiles are not carried over."""
    try:
        with Image.open(io.BytesIO(data), formats=ACCEPTED_FORMATS) as probe:
            width, height = probe.size
            if width * height > MAX_PIXELS:
                raise ValidationFailedError(
                    "The photo has too many pixels.", reason="photo_too_many_pixels"
                )
            probe.verify()
        with Image.open(io.BytesIO(data), formats=ACCEPTED_FORMATS) as source:
            source.seek(0)  # the first frame of an animated image
            source.draft("RGB", (FULL_EDGE, FULL_EDGE))  # JPEG: decode at a reduced scale
            # Shrink before turning upright: the box is square, so the order does not change the
            # result, and no full-size copy is ever made.
            source.thumbnail((FULL_EDGE, FULL_EDGE), Image.Resampling.LANCZOS)
            image = ImageOps.exif_transpose(source)
            if image.mode in ("RGBA", "LA", "PA", "P"):
                rgba = image.convert("RGBA")
                image = Image.new("RGB", rgba.size, "white")
                image.paste(rgba, mask=rgba.getchannel("A"))
            image = image.convert("RGB")
            thumb = image.copy()
            thumb.thumbnail((THUMB_EDGE, THUMB_EDGE), Image.Resampling.LANCZOS)
            return ProcessedPhoto(
                full=_jpeg(image), thumb=_jpeg(thumb), width=image.width, height=image.height
            )
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValidationFailedError(
            "This photo cannot be read: it is damaged or not a JPEG, PNG or WebP. "
            "Choose another one.",
            reason="photo_format",
        ) from exc


def shrink_for_model(data: bytes) -> bytes:
    """A stored photo (already a JPEG without metadata) shrunk to ``MODEL_EDGE`` and re-encoded
    as a fresh JPEG, so nothing but the pixels leaves the server."""
    with Image.open(io.BytesIO(data), formats=("JPEG",)) as source:
        source.draft("RGB", (MODEL_EDGE, MODEL_EDGE))
        source.thumbnail((MODEL_EDGE, MODEL_EDGE), Image.Resampling.LANCZOS)
        return _jpeg(source.convert("RGB"))


def validate_range(start: date, end: date) -> None:
    """History queries are bounded."""
    if end < start:
        raise ValidationFailedError(f"The range ends ({end}) before it starts ({start}).")
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise ValidationFailedError(f"At most {MAX_RANGE_DAYS} days per request.")
