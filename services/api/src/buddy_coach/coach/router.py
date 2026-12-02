"""HTTP endpoint for talking to the coach."""

from __future__ import annotations

from fastapi import APIRouter, status

from buddy_coach.coach.deps import ConsentCheckDep, HeadCoachDep, ToolContextDep
from buddy_coach.coach.schemas import ChatReply, ChatRequest

router = APIRouter(prefix="/coach", tags=["coach"])


@router.post(
    "/chat",
    response_model=ChatReply,
    responses={
        status.HTTP_403_FORBIDDEN: {
            "description": "The AI coach is not allowed yet (consent_required, purpose ai_coach)"
        }
    },
)
async def chat(
    body: ChatRequest, coach: HeadCoachDep, ctx: ToolContextDep, consents: ConsentCheckDep
) -> ChatReply:
    """Send a message to the coach and get its answer. Needs the ai_coach consent.

    Single-turn for now: conversation history is not yet stored or sent (see docs/backlog.md).
    """
    reply = await coach.reply(body.message, ctx, consents)
    return ChatReply(
        reply=reply.text,
        agent=reply.agent,
        tools_used=list(reply.tools_used),
        escalated=reply.escalated,
        safety_category=reply.safety_category,
        degraded=reply.degraded,
    )
