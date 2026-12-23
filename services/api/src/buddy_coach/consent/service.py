"""Consent per purpose: given, withdrawn and checked.

Decisions are appended, never updated; the newest one per purpose is the state. Consent counts
only for the purpose's current version (``domain.CURRENT_VERSIONS``), so raising a version asks
everyone again.
"""

from __future__ import annotations

import logging
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.consent.domain import CURRENT_VERSIONS, ConsentPurpose, is_current
from buddy_coach.consent.models import ConsentRecord
from buddy_coach.consent.repository import ConsentRepository
from buddy_coach.consent.schemas import ConsentOut, ConsentRecordOut
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import ConflictError

logger = logging.getLogger(__name__)


class ConsentTextOutdatedError(ConflictError):
    """The client showed another version of the consent text than the current one (or did not say
    which), so agreeing proves nothing: refused, nothing is recorded."""

    code = "consent_text_outdated"
    title = "Consent text outdated"

    def __init__(self) -> None:
        super().__init__(
            "The text of this consent has changed. Update the app or reload the page, then read "
            "it again. Nothing was saved."
        )


def check_text_version(purpose: ConsentPurpose, version: int | None) -> None:
    """Raise ConsentTextOutdatedError unless the user saw the purpose's current text."""
    if version != CURRENT_VERSIONS[purpose]:
        raise ConsentTextOutdatedError


class ConsentService:
    """``set`` commits; ``record``, ``export_user`` and ``erase_user`` join the caller's
    transaction."""

    def __init__(self, session: AsyncSession, now: Clock) -> None:
        self._session = session
        self._repo = ConsentRepository(session)
        self._now = now

    async def has_consent(self, user_id: uuid.UUID, purpose: ConsentPurpose) -> bool:
        """True when the newest decision grants the purpose's current version."""
        latest = await self._repo.latest(user_id, purpose)
        return latest is not None and is_current(latest.granted, latest.purpose_version, purpose)

    async def states(self, user_id: uuid.UUID) -> list[ConsentOut]:
        """The state of every purpose, in the order of ``ConsentPurpose``."""
        latest = await self._repo.latest_per_purpose(user_id)
        return [self._state(purpose, latest.get(purpose)) for purpose in ConsentPurpose]

    async def record(self, user_id: uuid.UUID, purpose: ConsentPurpose, granted: bool) -> None:
        """Append a decision for the current version, unless it repeats the state. No commit."""
        latest = await self._repo.latest(user_id, purpose)
        version = CURRENT_VERSIONS[purpose]
        if latest is not None and (latest.granted, latest.purpose_version) == (granted, version):
            return
        self._repo.add(
            ConsentRecord(
                user_id=user_id,
                purpose=purpose,
                granted=granted,
                purpose_version=version,
                changed_at=self._now(),
            )
        )
        await self._session.flush()

    async def set(
        self, user_id: uuid.UUID, purpose: ConsentPurpose, granted: bool, version: int | None = None
    ) -> ConsentOut:
        """Give or withdraw consent. Giving needs the ``version`` of the text the user was shown.
        Withdrawing ``health_data`` stops all processing of health
        data (ADR-0016); what is stored stays until the account is deleted."""
        if granted:
            check_text_version(purpose, version)
        await self.record(user_id, purpose, granted)
        await self._session.commit()
        logger.info(
            "consent_changed",
            extra={"user_id": str(user_id), "purpose": purpose.value, "granted": granted},
        )
        return self._state(purpose, await self._repo.latest(user_id, purpose))

    async def export_user(self, user_id: uuid.UUID) -> list[ConsentRecordOut]:
        """Every decision of the user, oldest first, for the data export."""
        return [ConsentRecordOut.model_validate(row) for row in await self._repo.all_of(user_id)]

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every decision of the user. Joins the caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    @staticmethod
    def _state(purpose: ConsentPurpose, latest: ConsentRecord | None) -> ConsentOut:
        if latest is None:
            return ConsentOut(purpose=purpose, granted=False, current=False, changed_at=None)
        return ConsentOut(
            purpose=purpose,
            granted=latest.granted,
            current=is_current(latest.granted, latest.purpose_version, purpose),
            changed_at=latest.changed_at,
        )
