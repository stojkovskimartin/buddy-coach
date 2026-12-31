"""Who may upload an activity file right now.

Files are decoded one after the other and each waiting request holds its file in memory, so an
account has one upload at a time and the server a few. Kept in the memory of the one API process
(production runs one worker), like the places of the ZIP exports.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager

from buddy_coach.core.errors import DomainError

MAX_UPLOADS = 4
"""Uploads at the same time on this server: one being decoded, the others arriving or waiting."""
UPLOAD_SECONDS = 180.0
"""For the file to arrive: 10 MB at 0.5 Mbit/s. A stalled client must not keep its place."""


class UploadRefusedError(DomainError):
    """An upload that got no place, or lost it. ``reason`` has a text in every language."""

    retry_after = 20

    def problem_extra(self) -> dict[str, str]:
        """The reason, as in ``ValidationFailedError``."""
        return {"reason": self.code}

    def headers(self) -> dict[str, str]:
        """``Retry-After`` in seconds."""
        return {"Retry-After": str(self.retry_after)}


class UploadRunningError(UploadRefusedError):
    """The account's previous file is still being read."""

    status_code = 429
    code = "upload_running"
    title = "An upload is already running"

    def __init__(self) -> None:
        super().__init__("Your previous file is still being read. Try again in a moment.")


class UploadsBusyError(UploadRefusedError):
    """Other athletes' files take every place."""

    status_code = 503
    code = "uploads_busy"
    title = "Uploads are busy"

    def __init__(self) -> None:
        super().__init__("Many files are being uploaded right now. Try again in a minute.")


class UploadTooSlowError(UploadRefusedError):
    """The file did not arrive in time."""

    status_code = 408
    code = "upload_too_slow"
    title = "Upload too slow"

    def __init__(self) -> None:
        super().__init__("The upload took too long. Try again with a better connection.")


_uploading: set[uuid.UUID] = set()


@contextmanager
def upload_place(user_id: uuid.UUID) -> Iterator[None]:
    """The account's place for one upload, free again however the block ends. Raises
    UploadRunningError or UploadsBusyError."""
    if user_id in _uploading:
        raise UploadRunningError
    if len(_uploading) >= MAX_UPLOADS:
        raise UploadsBusyError
    _uploading.add(user_id)
    try:
        yield
    finally:
        _uploading.discard(user_id)
