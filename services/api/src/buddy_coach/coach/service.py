"""The conversation with the coach: stored, read, cleared, exported and answered (ADR-0021)."""

from __future__ import annotations

import json
import logging
import uuid
from collections import Counter
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import FLAG_AGE, MAX_TURNS, Conversation, Reply, Turn
from buddy_coach.coach.follow_up import BY_SERIOUSNESS, flags_in_force, in_force, open_flags
from buddy_coach.coach.models import CoachTurn
from buddy_coach.coach.orchestrator import COACH_PURPOSES, CoachReply, ConsentCheck, HeadCoach
from buddy_coach.coach.repository import CoachTurnRepository
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard
from buddy_coach.coach.tools import ToolContext
from buddy_coach.core.config import Settings
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import ConflictError, NotFoundError, TooManyAttemptsError
from buddy_coach.core.security import (
    UnsealError,
    media_derived_keyring,
    seal,
    unseal,
    unseal_with_id,
)
from buddy_coach.identity.domain import AttemptAction

logger = logging.getLogger(__name__)

KEY_LABEL = "buddy-coach/coach-chat/v1"
RESEAL_BATCH = 100
MIN_CONTEXT_ROWS = 20
"""Read at least this many newest turns for the model's context, besides the last day's."""


class RedFlagChangedError(ConflictError):
    """The exchange carries another red flag than the one the user was shown."""

    code = "red_flag_changed"
    title = "Red flag changed"


class ConversationService:
    """``begin``, ``finish``, ``release``, ``clear``, ``purge_expired`` and
    ``reseal`` commit; ``export_user`` and ``erase_user`` join the caller's transaction. A turn
    that does not decrypt is left out everywhere and logged by id."""

    def __init__(self, session: AsyncSession, settings: Settings, now: Clock) -> None:
        self._session = session
        self._repo = CoachTurnRepository(session)
        self._keys = media_derived_keyring(settings, KEY_LABEL)
        self._retention = timedelta(days=settings.coach_retention_days)
        self._now = now
        self._guard = SafetyGuard()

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
        found: list[Turn] = []  # newest first
        # Turns that do not decrypt are skipped, so an empty page always means the beginning.
        while len(found) <= limit:
            rows = await self._repo.newest(user_id, since, limit + 1, position)
            found += self._open_all(rows)
            if len(rows) <= limit:
                break
            position = rows[-1].position
        return found[:limit][::-1], len(found) > limit

    async def find(self, user_id: uuid.UUID, turn_id: uuid.UUID) -> Turn | None:
        """One turn of the user."""
        row = await self._repo.get(user_id, turn_id)
        return self._open(row) if row is not None else None

    async def flags(self, user_id: uuid.UUID) -> list[tuple[SafetyCategory, Turn]]:
        """The red flags in force, the most serious first, each with the exchange that raised it."""
        return flags_in_force(await self._last_day(user_id), self._guard)

    async def food_numbers_paused(self, user_id: uuid.UUID) -> bool:
        """Whether calorie, macro and body-weight numbers are hidden in the whole app: while an
        eating-disorder flag is in force. The one place that decides it; nothing else stores it."""
        return in_force(SafetyCategory.EATING_DISORDER, await self._last_day(user_id), self._guard)

    async def release(self, user_id: uuid.UUID, turn_id: uuid.UUID, shown: SafetyCategory) -> None:
        """The user says the red flag they were ``shown`` on an exchange is dealt with. It and the
        flags of the same kind before it no longer count; one raised after it still does (the page
        may have been open for long), and so does another kind in the same message: a crisis dealt
        with says nothing about the chest pain next to it. A flag older than a day counts no more,
        so releasing it touches nothing else. Records only the kind and the time.
        Released before: nothing changes."""
        await self._repo.lock_user(user_id)
        row = await self._repo.get(user_id, turn_id)
        turn = self._open(row) if row is not None else None
        if row is None or turn is None:
            raise NotFoundError("This message was not found.")
        still_open = open_flags(turn, self._guard)
        if shown not in still_open:
            await self._session.rollback()
            released = turn.reply.raised if turn.reply is not None else ()
            if shown in released or (released and not still_open):
                return
            if not still_open:
                raise NotFoundError("This message has no red flag.")
            raise RedFlagChangedError("This warning has changed. Reload the conversation.")
        day = self._now() - FLAG_AGE
        if turn.asked_at > day:
            before = await self._repo.newest(user_id, day, MAX_TURNS, before=row.position)
            for earlier in self._open_all(before):
                if shown in open_flags(earlier, self._guard):
                    await self._mark_released(user_id, earlier, shown)
        await self._mark_released(user_id, turn, shown)
        await self._session.commit()

    async def _mark_released(
        self, user_id: uuid.UUID, turn: Turn, category: SafetyCategory
    ) -> None:
        now = self._now()
        reply = turn.reply
        if reply is None:  # the answer was never stored: store the guard's now
            verdict = self._guard.check_input(turn.message, turn.language)
            reply = Reply(
                text=verdict.message or "",
                agent=AgentName.HEAD_COACH,
                replied_at=now,
                safety_category=verdict.category,
                language=verdict.language,
                raised_flag=True,
                also=verdict.also,
            )
        reply = replace(reply, released_at=now, released=(*(reply.released or ()), category))
        await self._repo.rewrite_reply(
            user_id,
            turn.id,
            agent=reply.agent.value,
            replied_at=reply.replied_at,
            reply_sealed=self._seal_reply(user_id, turn.id, reply),
        )

    async def _last_day(self, user_id: uuid.UUID) -> Conversation:
        now = self._now()
        rows = await self._repo.newest(user_id, now - FLAG_AGE, MAX_TURNS)
        return Conversation(tuple(self._open_all(reversed(rows))), now)

    async def earlier(
        self, user_id: uuid.UUID, turn_id: uuid.UUID, *, lock: bool = False
    ) -> Conversation:
        """What a new message builds on: the last day for the red flags and the newest turns for
        the model, without the message itself (one sent again). With ``lock`` no message, and so no
        red flag, is stored until the transaction ends."""
        if lock:
            await self._repo.lock_user(user_id)
        now = self._now()
        day = await self._repo.newest(user_id, now - FLAG_AGE, MAX_TURNS)
        rows = day
        if len(day) < MIN_CONTEXT_ROWS:
            rows = await self._repo.newest(user_id, now - self._retention, MIN_CONTEXT_ROWS)
        turns = self._open_all(row for row in reversed(rows) if row.id != turn_id)
        return Conversation(tuple(turns), now)

    async def begin(
        self,
        user_id: uuid.UUID,
        turn_id: uuid.UUID,
        message: str,
        language: str,
        reply: CoachReply | None = None,
    ) -> Turn:
        """Store a message at the end of the conversation, before it is answered; with ``reply``
        when the Safety Guard has answered it, so a red flag is never stored without its answer.
        A message sent again (the same id) moves to the end instead of appearing twice; one
        already answered comes back with its answer."""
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
        stored = _as_stored(reply, now) if reply else None
        row.agent = stored.agent.value if stored else None
        row.replied_at = now if stored else None
        row.reply_sealed = self._seal_reply(user_id, turn_id, stored) if stored else None
        await self._session.flush()
        await self._repo.drop_up_to(user_id, position - MAX_TURNS)
        await self._session.commit()
        return Turn(turn_id, message, language, now, stored)

    async def finish(
        self, user_id: uuid.UUID, turn_id: uuid.UUID, reply: CoachReply
    ) -> Turn | None:
        """Store the answer; returns the turn as stored: with the first answer when the same
        message was answered twice at once, None when it was cleared meanwhile. A red flag that
        only the later answer raised (the classifier is a model, too) is stored all the same."""
        now = self._now()
        await self._repo.lock_user(user_id)
        answer = _as_stored(reply, now)
        new = await self._repo.set_reply(
            user_id,
            turn_id,
            agent=answer.agent.value,
            replied_at=now,
            reply_sealed=self._seal_reply(user_id, turn_id, answer),
        )
        stored = None if new else await self.find(user_id, turn_id)
        if stored is not None and stored.reply and set(answer.raised) - set(stored.reply.raised):
            both = _with_flags_of(answer, stored.reply)
            await self._repo.rewrite_reply(
                user_id,
                turn_id,
                agent=both.agent.value,
                replied_at=both.replied_at,
                reply_sealed=self._seal_reply(user_id, turn_id, both),
            )
        await self._session.commit()
        return await self.find(user_id, turn_id)

    async def clear(self, user_id: uuid.UUID) -> None:
        """Delete the whole conversation, at any time and without any consent."""
        await self._repo.erase(user_id)
        await self._session.commit()

    async def purge_expired(self) -> int:
        """Delete every user's turns past the retention period; returns how many."""
        removed = await self._repo.drop_asked_until(self._now() - self._retention)
        await self._session.commit()
        return removed

    async def reseal(self, batch: int = RESEAL_BATCH) -> Counter[str]:
        """Bring every stored exchange to the current media key (ADR-0020), ``batch`` of one user
        per transaction, locked against new messages, answers and releases. Returns counts of
        exchanges: ``resealed``, ``already``, ``unreadable`` (opens with no configured key) and
        ``wrong_id`` (no previous key is configured, but it names another id than the current key
        that opens it); the last two are left as they are. Safe to repeat."""
        counts: Counter[str] = Counter()
        for user_id in await self._repo.user_ids():
            after = 0
            while True:
                await self._repo.lock_user(user_id)
                rows = await self._repo.locked_batch(user_id, after, batch)
                for row in rows:
                    counts[self._reseal_row(row)] += 1
                await self._session.commit()
                if len(rows) < batch:
                    break
                after = rows[-1].position
        return counts

    def _reseal_row(self, row: CoachTurn) -> str:
        parts = {"message": row.message_sealed}
        if row.reply_sealed is not None:
            parts["reply"] = row.reply_sealed
        current = self._keys.current_id
        opened: dict[str, bytes] = {}
        done = True
        try:
            for part, sealed in parts.items():
                owner = _owner(row.user_id, row.id, part)
                opened_by, opened[part] = unseal_with_id(self._keys, sealed, owner)
                done = done and sealed[0] == opened_by == current
        except UnsealError:
            _log_unreadable(row)
            return "unreadable"
        if done:
            return "already"
        if len(self._keys.keys) == 1:
            return "wrong_id"
        resealed = {
            part: seal(self._keys, text, _owner(row.user_id, row.id, part))
            for part, text in opened.items()
        }
        row.message_sealed = resealed["message"]
        row.reply_sealed = resealed.get("reply")
        return "resealed"

    async def export_user(self, user_id: uuid.UUID) -> list[Turn]:
        """The user's whole conversation, oldest first, for the data export."""
        return self._open_all(await self._repo.all_of(user_id))

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every turn of the user. Joins the caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    def _seal(self, user_id: uuid.UUID, turn_id: uuid.UUID, part: str, text: str) -> bytes:
        return seal(self._keys, text.encode(), _owner(user_id, turn_id, part))

    def _seal_reply(self, user_id: uuid.UUID, turn_id: uuid.UUID, reply: Reply) -> bytes:
        content = {
            "text": reply.text,
            "language": reply.language,
            "safety_category": reply.safety_category.value,
            "raised_flag": reply.raised_flag,
            "also": reply.also,
            "released": reply.released,
            "released_at": reply.released_at.isoformat() if reply.released_at else None,
        }
        return self._seal(user_id, turn_id, "reply", json.dumps(content))

    def _unseal(self, row: CoachTurn, part: str, sealed: bytes) -> str:
        return unseal(self._keys, sealed, _owner(row.user_id, row.id, part)).decode()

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
                    safety_category=_category(content["safety_category"]),
                    language=content["language"],
                    raised_flag=content["raised_flag"],
                    # Neither is in exchanges stored by earlier versions.
                    also=_also(content.get("also", [])),
                    released=_released(content["released"]) if "released" in content else None,
                    released_at=datetime.fromisoformat(content["released_at"])
                    if content["released_at"]
                    else None,
                )
        except UnsealError:
            _log_unreadable(row)
            return None
        return Turn(row.id, message, row.language, row.asked_at, reply)


def _category(value: str) -> SafetyCategory:
    """A stored category. One this version does not know (stored by a later one) counts as an
    emergency: that pauses everything and asks for a doctor before it goes on."""
    try:
        return SafetyCategory(value)
    except ValueError:
        return SafetyCategory.EMERGENCY


def _also(value: object) -> tuple[SafetyCategory, ...]:
    """The stored further flags; anything but a list counts as an emergency."""
    if not isinstance(value, list):
        return (SafetyCategory.EMERGENCY,)
    return tuple(_category(item) for item in value)


def _released(value: object) -> tuple[SafetyCategory, ...]:
    """The stored releases. What this version cannot read releases nothing."""
    known = value if isinstance(value, list) else []
    return tuple(flag for flag in SafetyCategory if flag.value in known)


def _log_unreadable(row: CoachTurn) -> None:
    logger.error(
        "coach_turn_unreadable", extra={"user_id": str(row.user_id), "turn_id": str(row.id)}
    )


def _owner(user_id: uuid.UUID, turn_id: uuid.UUID, part: str) -> bytes:
    """What a sealed text belongs to: it does not open for another user, turn or part."""
    return user_id.bytes + turn_id.bytes + part.encode()


@dataclass(frozen=True, slots=True)
class Answer:
    """The coach's reply, the stored turn it belongs to (None when nothing is stored) and the red
    flags now in force, the most serious first."""

    reply: CoachReply
    turn: Turn | None = None
    flags: list[tuple[SafetyCategory, Turn]] = field(default_factory=list)


class CoachChat:
    """Sending a message: guard, consent, limit, store, answer, store the answer."""

    def __init__(
        self,
        coach: HeadCoach,
        conversation: ConversationService,
        consents: ConsentCheck,
        count_message: Callable[[AttemptAction], Awaitable[None]],
    ) -> None:
        self._coach = coach
        self._conversation = conversation
        self._consents = consents
        self._count_message = count_message
        """Counts one message against a limit of the user; raises TooManyAttemptsError."""

    async def send(self, message: str, turn_id: uuid.UUID, ctx: ToolContext) -> Answer:
        """Answer a message with the conversation before it.

        Without the consents nothing is read or stored: a red flag in the message itself still
        gets the Safety Guard's reply, anything else is refused (ConsentRequiredError). A message
        already answered gives its answer again and counts against no limit. When the model
        fails, the message stays stored without an answer and can be sent again under its id.
        The red flags are checked once more before an answer goes out: another device may have
        raised one since.
        """
        user_id = ctx.user_id
        if not await self._consented(user_id):
            return Answer(await self._coach.reply(message, ctx, self._consents))
        known = await self._conversation.find(user_id, turn_id)
        if known is not None and known.reply is not None and known.message == message:
            return await self._stored(ctx, known, known.reply)

        language = await self._coach.language_of(message, ctx)
        earlier = await self._conversation.earlier(user_id, turn_id)
        escalation = self._coach.screen(message, language, earlier)
        if escalation is not None:
            try:
                await self._count_message(AttemptAction.COACH_RED_FLAG)
            except TooManyAttemptsError:
                # Never refused. A message that raises a flag is always stored, so that the flag
                # counts; only the repeated replies are not stored any more.
                if not escalation.raised_flag:
                    return Answer(escalation, flags=await self._conversation.flags(user_id))
            turn = await self._conversation.begin(user_id, turn_id, message, language, escalation)
            return Answer(escalation, turn, await self._conversation.flags(user_id))

        await self._count_message(AttemptAction.COACH_MESSAGE)
        turn = await self._conversation.begin(user_id, turn_id, message, language)
        if turn.reply is not None:  # answered by the same request sent twice
            return await self._stored(ctx, turn, turn.reply)
        reply = await self._coach.answer(message, language, ctx, self._consents, earlier)
        since = await self._conversation.earlier(user_id, turn_id, lock=True)
        reply = self._coach.recheck(message, reply, language, since)
        # Consent withdrawn while the model was answering: the answer is shown, but not stored.
        if reply.degraded or not await self._consented(user_id):
            stored = await self._conversation.find(user_id, turn_id)  # None: cleared meanwhile
        else:
            stored = await self._conversation.finish(user_id, turn_id, reply)
        other = stored.reply if stored is not None else None  # the same message sent twice at once
        if (
            stored is not None
            and other is not None
            and other.text != reply.text
            and (other.raised_flag or not reply.degraded)
        ):
            return await self._stored(ctx, stored, other)
        return Answer(reply, stored, await self._conversation.flags(user_id))

    async def _stored(self, ctx: ToolContext, turn: Turn, reply: Reply) -> Answer:
        """A stored answer sent again, unless a red flag holds it back by now."""
        language = await self._coach.language_of(turn.message, ctx)
        since = await self._conversation.earlier(ctx.user_id, turn.id)
        shown = self._coach.recheck(turn.message, _as_coach_reply(reply), language, since)
        return Answer(shown, turn, await self._conversation.flags(ctx.user_id))

    async def _consented(self, user_id: uuid.UUID) -> bool:
        for purpose in COACH_PURPOSES:
            if not await self._consents.has_consent(user_id, purpose):
                return False
        return True


def _as_stored(reply: CoachReply, now: datetime) -> Reply:
    return Reply(
        text=reply.text,
        agent=reply.agent,
        replied_at=now,
        safety_category=reply.safety_category,
        language=reply.language,
        raised_flag=reply.raised_flag,
        also=reply.also,
    )


def _with_flags_of(answer: Reply, stored: Reply) -> Reply:
    """One reply with the red flags of both: the text of the one that raised the most serious."""
    raised = sorted({*answer.raised, *stored.raised}, key=BY_SERIOUSNESS.index)
    base = answer if raised[0] in answer.raised else stored
    return replace(
        base,
        raised_flag=True,
        also=tuple(raised[1:]),
        released=stored.released,
        released_at=stored.released_at,
    )


def _as_coach_reply(reply: Reply) -> CoachReply:
    return CoachReply(
        text=reply.text,
        agent=reply.agent,
        safety_category=reply.safety_category,
        raised_flag=reply.raised_flag,
        also=reply.also,
        language=reply.language,
    )
