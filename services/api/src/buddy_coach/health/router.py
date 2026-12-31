"""Health endpoints for load balancers and orchestrators."""

from __future__ import annotations

import hmac
import logging

from fastapi import APIRouter, Request, Response, status

from buddy_coach import __version__
from buddy_coach.core.db import Database
from buddy_coach.core.metrics import PROMETHEUS_CONTENT_TYPE, MetricsRegistry

router = APIRouter(prefix="/health", tags=["health"])
metrics_router = APIRouter(tags=["health"])
logger = logging.getLogger(__name__)
_NO_STORE = {"Cache-Control": "no-store"}


def _authorized_bearer(header: str | None, expected: str) -> bool:
    if not header:
        return False
    scheme, sep, token = header.partition(" ")
    if sep != " " or scheme.lower() != "bearer" or not token or any(ch.isspace() for ch in token):
        return False
    return hmac.compare_digest(expected.encode("utf-8"), token.encode("utf-8"))


@metrics_router.get("/metrics", include_in_schema=False)
async def metrics(request: Request) -> Response:
    """Prometheus text metrics endpoint, disabled (404) when ``BUDDY_METRICS_TOKEN`` is unset."""
    raw = request.app.state.settings.metrics_token
    expected = raw.get_secret_value().strip() if raw is not None else ""
    if not expected:
        return Response(status_code=status.HTTP_404_NOT_FOUND, headers=_NO_STORE)
    if not _authorized_bearer(request.headers.get("authorization"), expected):
        return Response(
            status_code=status.HTTP_401_UNAUTHORIZED,
            headers={**_NO_STORE, "WWW-Authenticate": "Bearer"},
        )
    registry: MetricsRegistry = request.app.state.metrics
    return Response(
        content=registry.render_prometheus(),
        media_type=PROMETHEUS_CONTENT_TYPE,
        headers=_NO_STORE,
    )


@router.get("/live")
async def live() -> dict[str, str]:
    """The process is up."""
    return {"status": "ok", "version": __version__}


@router.get("/ready")
async def ready(request: Request, response: Response) -> dict[str, str]:
    """The app can serve traffic: the database answers."""
    database: Database = request.app.state.db
    try:
        await database.ping()
    except Exception:
        logger.exception("readiness_check_failed")
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "unavailable", "database": "down"}
    return {"status": "ok", "database": "up"}
