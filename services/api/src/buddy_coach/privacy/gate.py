"""Which ZIP exports run, and the single-use tickets that start one (ADR-0025).

Kept in the memory of the one API process (production runs one worker): an export ends with the
process anyway, and a ticket lost in a restart only means pressing the button again.
"""

from __future__ import annotations

import secrets
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from buddy_coach.core.errors import DomainError
from buddy_coach.core.security import sha256_hex

MAX_EXPORTS = 2
"""ZIP exports at the same time on this server, waiting tickets included."""
TICKET_TTL = timedelta(seconds=30)
"""The browser uses a ticket at once; this only covers a slow connection."""


class ExportRunningError(DomainError):
    """The user's previous export is still being sent."""

    status_code = 429
    code = "export_running"
    title = "An export is already running"

    def __init__(self) -> None:
        super().__init__("Your previous download is still running. Wait until it is finished.")


class ExportUnavailableError(DomainError):
    """Other users' exports take every place; trying again later works."""

    status_code = 503
    code = "export_unavailable"
    title = "Exports are busy"

    def __init__(self) -> None:
        super().__init__("Too many downloads are running right now. Try again in a few minutes.")


class ExportTicketError(DomainError):
    """The ticket is missing, unknown, used or expired (one answer for all)."""

    status_code = 410
    code = "export_ticket_expired"
    title = "Download expired"

    def __init__(self) -> None:
        super().__init__("This download has expired. Start it again in the app's Settings.")


@dataclass(slots=True)
class ExportGate:
    """At most one export per user and ``MAX_EXPORTS`` in total. A ticket already holds the
    user's place, so a download that was promised is not refused a moment later."""

    _running: set[uuid.UUID] = field(default_factory=set)
    _tickets: dict[uuid.UUID, tuple[str, datetime]] = field(default_factory=dict)

    def issue(self, user_id: uuid.UUID, now: datetime) -> str:
        """A new ticket for the user; it replaces an unused one. Raises ExportRunningError or
        ExportUnavailableError."""
        self.check(user_id, now)
        ticket = secrets.token_urlsafe(32)
        self._tickets[user_id] = (sha256_hex(ticket), now + TICKET_TTL)
        return ticket

    def redeem(self, ticket: str, now: datetime) -> uuid.UUID:
        """Use up a ticket and start its user's export; ``finish`` must follow. Raises
        ExportTicketError."""
        wanted = sha256_hex(ticket)
        for user_id, (ticket_hash, expires_at) in self._tickets.items():
            if ticket_hash == wanted and now < expires_at:
                del self._tickets[user_id]
                self._running.add(user_id)
                return user_id
        raise ExportTicketError

    def start(self, user_id: uuid.UUID, now: datetime) -> None:
        """Start an export without a ticket; ``finish`` must follow. Raises ExportRunningError
        or ExportUnavailableError."""
        self.check(user_id, now)
        self._tickets.pop(user_id, None)
        self._running.add(user_id)

    def finish(self, user_id: uuid.UUID) -> None:
        """The export ended, however it ended."""
        self._running.discard(user_id)

    def check(self, user_id: uuid.UUID, now: datetime) -> None:
        """Whether an export could start now. Asked before the attempt limit too, so a busy
        server uses up nobody's exports. Raises ExportRunningError or ExportUnavailableError."""
        if user_id in self._running:
            raise ExportRunningError
        self._tickets = {u: t for u, t in self._tickets.items() if now < t[1]}
        others = self._tickets.keys() - {user_id}
        if len(self._running) + len(others) >= MAX_EXPORTS:
            raise ExportUnavailableError
