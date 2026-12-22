"""The conversation with the coach: stored, read, cleared, exported and answered (ADR-0021)."""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import FLAG_AGE, MAX_TURNS, Conversation, Reply, Turn
from buddy_coach.coach.models import CoachTurn
from buddy_coach.coach.orchestrator import COACH_PURPOSES, CoachReply, ConsentCheck, HeadCoach
from buddy_coach.coach.repository import CoachTurnRepository
from buddy_coach.coach.safety import SafetyCategory
from buddy_coach.coach.tools import ToolContext
from buddy_coach.core.config import Settings
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import ConflictError
from buddy_coach.core.security import UnsealError, media_derived_key, seal, unseal

logger = logging.getLogger(__name__)

KEY_LABEL = "buddy-coach/coach-chat/v1"
MIN_CONTEXT_ROWS = 20
"""Read at least this many newest turns for the model's context, besides the last day's."""


class ConversationService:
    """``begin``, ``finish``, ``clear`` and ``purge_expired`` commit; ``export_user`` and
    ``erase_user`` join the caller's transaction. A turn that does not decrypt is left out
    everywhere and logged by id."""

    def __init__(self, session: AsyncSession, settings: Settings, now: Clock) -> None:
        self._session = session
        self._repo = CoachTurnRepository(session)
        self._key = media_derived_key(settings, KEY_LABEL)
        self._retention = timedelta(days=settings.coach_retention_days)
        self._now = now

    async def page(
        self, user_id: uuid.UUID, limit: int, before: uuid.UUID | None = None
    ) -> tuple[list[Turn], bool]:
        """Up to ``limit`` turns, oldest first, ending with the newest or right before the turn
        ``before``; and whether there are older ones. An unknown ``before`` (deleted meanwhile,
        or another user's) gives an empty page."""
        position = None
        if before is not None:
            row = await self._repo.get(user_id, before)
            if row is None:
                return [], False
            position = row.position
        since = self._now() - self._retention
        rows = await self._repo.newest(user_id, since, limit + 1, position)
        return self._open_all(reversed(rows[:limit])), len(rows) > limit

    async def earlier(self, user_id: uuid.UUID, turn_id: uuid.UUID) -> Conversation:
        """What a new message builds on: the last day for the red flags and the newest turns for
        the model, without the message itself (one sent again)."""
        now = self._now()
        day = await self._repo.newest(user_id, now - FLAG_AGE, MAX_TURNS)
        rows = day
        if len(day) < MIN_CONTEXT_ROWS:
            rows = await self._repo.newest(user_id, now - self._retention, MIN_CONTEXT_ROWS)
        turns = self._open_all(row for row in reversed(rows) if row.id != turn_id)
        return Conversation(tuple(turns), now)

    async def begin(
        self, user_id: uuid.UUID, turn_id: uuid.UUID, message: str, language: str
    ) -> Turn:
        """Store a message at the end of the conversation, before it is answered. A message sent
        again (the same id) moves to the end instead of appearing twice; one already answered
        comes back with its answer."""
        await self._repo.lock_user(user_id)
        row = await self._repo.get(user_id, turn_id)
        known = self._open(row) if row is not None else None
        if known is not None and known.message != message:
            await self._session.rollback()
            raise ConflictError("Another message was already sent with this id.")
        if known is not None and known.reply is not None:
            await self._session.rollback()
            return known
        position = await self._repo.last_position(user_id) + 1
        now = self._now()
        if row is None:
            row = CoachTurn(user_id=user_id, id=turn_id)
            self._repo.add(row)
        row.position, row.asked_at, row.language = position, now, language
        row.message_sealed = self._seal(user_id, turn_id, "message", message)
        row.agent = row.replied_at = row.reply_sealed = None  # one that did not decrypt
        await self._session.flush()
        await self._repo.drop_up_to(user_id, position - MAX_TURNS)
        await self._session.commit()
        return Turn(turn_id, message, language, now)

    async def finish(
        self, user_id: uuid.UUID, turn_id: uuid.UUID, reply: CoachReply
    ) -> Turn | None:
        """Store the answer; returns the turn as stored: with the first answer when the same
        message was answered twice at once, None when it was cleared meanwhile."""
        content = {
            "text": reply.text,
            "language": reply.language,
            "safety_category": reply.safety_category.value,
            "follow_up": reply.follow_up,
        }
        await self._repo.set_reply(
            user_id,
            turn_id,
            agent=reply.agent.value,
            replied_at=self._now(),
            reply_sealed=self._seal(user_id, turn_id, "reply", json.dumps(content)),
        )
        await self._session.commit()
        row = await self._repo.get(user_id, turn_id)
        return self._open(row) if row is not None else None

    async def clear(self, user_id: uuid.UUID) -> None:
        """Delete the whole conversation, at any time and without any consent."""
        await self._repo.erase(user_id)
        await self._session.commit()

    async def purge_expired(self) -> int:
        """Delete every user's turns past the retention period; returns how many."""
        removed = await self._repo.drop_asked_until(self._now() - self._retention)
        await self._session.commit()
        return removed

    async def export_user(self, user_id: uuid.UUID) -> list[Turn]:
        """The user's whole conversation, oldest first, for the data export."""
        return self._open_all(await self._repo.all_of(user_id))

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every turn of the user. Joins the caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    def _seal(self, user_id: uuid.UUID, turn_id: uuid.UUID, part: str, text: str) -> bytes:
        return seal(self._key, text.encode(), _owner(user_id, turn_id, part))

    def _unseal(self, row: CoachTurn, part: str, sealed: bytes) -> str:
        return unseal(self._key, sealed, _owner(row.user_id, row.id, part)).decode()

    def _open_all(self, rows: Iterable[CoachTurn]) -> list[Turn]:
        return [turn for row in rows if (turn := self._open(row)) is not None]

    def _open(self, row: CoachTurn) -> Turn | None:
        try:
            message = self._unseal(row, "message", row.message_sealed)
            reply = None
            if row.reply_sealed is not None and row.replied_at is not None and row.agent:
                content = json.loads(self._unseal(row, "reply", row.reply_sealed))
                reply = Reply(
                    text=content["text"],
                    agent=AgentName(row.agent),
                    replied_at=row.replied_at,
                    safety_category=SafetyCategory(content["safety_category"]),
                    language=content["language"],
                    follow_up=content["follow_up"],
                )
        except UnsealError:
            logger.error(
                "coach_turn_unreadable",
                extra={"user_id": str(row.user_id), "turn_id": str(row.id)},
            )
            return None
        return Turn(row.id, message, row.language, row.asked_at, reply)


def _owner(user_id: uuid.UUID, turn_id: uuid.UUID, part: str) -> bytes:
    """What a sealed text belongs to: it does not open for another user, turn or part."""
    return user_id.bytes + turn_id.bytes + part.encode()


@dataclass(frozen=True, slots=True)
class Answer:
    """The coach's reply and the stored turn it belongs to; None when nothing is stored."""

    reply: CoachReply
    turn: Turn | None


class CoachChat:
    """Sending a message: guard, consent, limit, store, answer, store the answer."""

    def __init__(
        self,
        coach: HeadCoach,
        conversation: ConversationService,
        consents: ConsentCheck,
        count_message: Callable[[], Awaitable[None]],
    ) -> None:
        self._coach = coach
        self._conversation = conversation
        self._consents = consents
        self._count_message = count_message
        """Counts one message against the user's limits; raises TooManyAttemptsError."""

    async def send(self, message: str, turn_id: uuid.UUID, ctx: ToolContext) -> Answer:
        """Answer a message with the conversation before it.

        Without the consents nothing is read or stored: a red flag in the message itself still
        gets the Safety Guard's reply, anything else is refused (ConsentRequiredError). A red
        flag is answered over the message limit too. When the model fails, the message stays
        stored without an answer and can be sent again under the same id.
        """
        user_id = ctx.user_id
        if not await self._consented(user_id):
            return Answer(await self._coach.reply(message, ctx, self._consents), None)

        language = await self._coach.language_of(message, ctx)
        earlier = await self._conversation.earlier(user_id, turn_id)
        if self._coach.screen(message, language, earlier) is None:
            await self._count_message()
        turn = await self._conversation.begin(user_id, turn_id, message, language)
        if turn.reply is not None:
            return Answer(_as_coach_reply(turn.reply), turn)

        # No transaction is open here, and none is held for the whole model call.
        reply = await self._coach.reply(message, ctx, self._consents, earlier)
        # Withdrawn while the model was answering: the answer is shown, but not stored.
        if reply.degraded or not await self._consented(user_id):
            return Answer(reply, turn)
        stored = await self._conversation.finish(user_id, turn_id, reply)
        if stored is not None and stored.reply is not None and stored.reply.text != reply.text:
            return Answer(_as_coach_reply(stored.reply), stored)
        return Answer(reply, stored)

    async def _consented(self, user_id: uuid.UUID) -> bool:
        for purpose in COACH_PURPOSES:
            if not await self._consents.has_consent(user_id, purpose):
                return False
        return True


def _as_coach_reply(reply: Reply) -> CoachReply:
    return CoachReply(
        text=reply.text,
        agent=reply.agent,
        safety_category=reply.safety_category,
        follow_up=reply.follow_up,
        language=reply.language,
    )
