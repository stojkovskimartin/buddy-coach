"""HTTP endpoints for talking to the coach."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Query, Response, status

from buddy_coach.coach.deps import CoachChatDep, ConversationServiceDep, ToolContextDep
from buddy_coach.coach.schemas import (
    ChatReply,
    ChatRequest,
    CoachTurnOut,
    ConversationOut,
    FlagState,
    ReleaseRequest,
)
from buddy_coach.consent.deps import HEALTH_DATA_CONSENT, HEALTH_DATA_CONSENT_RESPONSES
from buddy_coach.identity.deps import CurrentUserDep

router = APIRouter(prefix="/coach", tags=["coach"])


@router.post(
    "/chat",
    response_model=ChatReply,
    responses={
        status.HTTP_403_FORBIDDEN: {
            "description": "The AI coach is not allowed yet (consent_required, purpose ai_coach)"
        },
        status.HTTP_409_CONFLICT: {"description": "Another message has this id (conflict)"},
        status.HTTP_429_TOO_MANY_REQUESTS: {"description": "too_many_attempts (Retry-After)"},
    },
)
async def chat(body: ChatRequest, coach: CoachChatDep, ctx: ToolContextDep) -> ChatReply:
    """Send a message to the coach and get its answer. Needs the ai_coach consent.

    The message and the answer are stored and give the next message its context (ADR-0021).
    """
    answer = await coach.send(body.message, body.id or uuid.uuid4(), ctx)
    reply = answer.reply
    return ChatReply(
        reply=reply.text,
        agent=reply.agent,
        tools_used=list(reply.tools_used),
        escalated=reply.escalated,
        safety_category=reply.safety_category,
        degraded=reply.degraded,
        language=reply.language,
        turn_id=answer.turn.id if answer.turn else None,
        flag=FlagState.flag_of(answer.flags),
    )


@router.get(
    "/conversation",
    response_model=ConversationOut,
    dependencies=[HEALTH_DATA_CONSENT],
    responses=HEALTH_DATA_CONSENT_RESPONSES,
)
async def conversation(
    current: CurrentUserDep,
    service: ConversationServiceDep,
    response: Response,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    before: Annotated[
        uuid.UUID | None, Query(description="Only exchanges older than this one")
    ] = None,
) -> ConversationOut:
    """The stored conversation, newest last. Also without the ai_coach consent: what is stored
    stays readable until it is cleared or expires."""
    turns, has_more = await service.page(current.id, limit, before)
    response.headers["Cache-Control"] = "no-store"
    return ConversationOut(
        turns=[CoachTurnOut.of(turn) for turn in turns],
        has_more=has_more,
        flag=FlagState.flag_of(await service.flags(current.id)),
    )


@router.post(
    "/turns/{turn_id}/release",
    response_model=FlagState,
    dependencies=[HEALTH_DATA_CONSENT],
    responses={
        **HEALTH_DATA_CONSENT_RESPONSES,
        status.HTTP_404_NOT_FOUND: {"description": "No exchange of yours with a red flag"},
        status.HTTP_409_CONFLICT: {
            "description": "It carries another flag than the one shown (red_flag_changed)"
        },
    },
)
async def release_flag(
    turn_id: uuid.UUID,
    body: ReleaseRequest,
    current: CurrentUserDep,
    service: ConversationServiceDep,
) -> FlagState:
    """The user says that a red flag is dealt with (a doctor has checked it), so it no longer
    counts for new messages; earlier flags of the same kind go with it, later ones and other kinds
    in the same message do not.
    Only the time is recorded. Repeating it changes nothing. Answers the next flag still in
    force, if any."""
    await service.release(current.id, turn_id, body.safety_category)
    return FlagState(flag=FlagState.flag_of(await service.flags(current.id)))


@router.delete("/conversation", status_code=status.HTTP_204_NO_CONTENT)
async def clear_conversation(current: CurrentUserDep, service: ConversationServiceDep) -> None:
    """Delete the whole conversation. Needs no consent."""
    await service.clear(current.id)
