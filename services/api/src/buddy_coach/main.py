"""Application factory."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from buddy_coach import __version__
from buddy_coach.body.router import router as body_router
from buddy_coach.checkin.router import router as checkin_router
from buddy_coach.coach.deps import close_coach, install_coach
from buddy_coach.coach.llm import LLMProvider
from buddy_coach.coach.router import router as coach_router
from buddy_coach.consent.deps import HEALTH_DATA_CONSENT, HEALTH_DATA_CONSENT_RESPONSES
from buddy_coach.consent.router import router as consent_router
from buddy_coach.core.config import Settings, get_settings
from buddy_coach.core.db import Database
from buddy_coach.core.errors import register_error_handlers
from buddy_coach.core.events import EventBus, InProcessEventBus
from buddy_coach.core.logging import configure_logging
from buddy_coach.core.mail import Mailer, build_mailer
from buddy_coach.core.metrics import MetricsRegistry
from buddy_coach.core.middleware import RequestContextMiddleware, UnhandledErrorMiddleware
from buddy_coach.health.router import metrics_router
from buddy_coach.health.router import router as health_router
from buddy_coach.identity.router import router as identity_router
from buddy_coach.integrations.router import router as integrations_router
from buddy_coach.integrations.router import webhook_router
from buddy_coach.meals.router import router as meals_router
from buddy_coach.media.router import router as media_router
from buddy_coach.nutrition.router import router as nutrition_router
from buddy_coach.planning.router import router as planning_router
from buddy_coach.privacy.gate import ExportGate
from buddy_coach.privacy.router import router as privacy_router
from buddy_coach.profile.router import router as profile_router
from buddy_coach.recognition.deps import install_recognition
from buddy_coach.recognition.providers import VisionProvider
from buddy_coach.recognition.router import router as recognition_router
from buddy_coach.recovery.router import router as recovery_router
from buddy_coach.workouts.router import router as workouts_router

API_PREFIX = "/api/v1"


def create_app(
    settings: Settings | None = None,
    *,
    database: Database | None = None,
    event_bus: EventBus | None = None,
    llm_provider: LLMProvider | None = None,
    vision_provider: VisionProvider | None = None,
    mailer: Mailer | None = None,
) -> FastAPI:
    """Build the FastAPI app. Tests pass their own settings, database, event bus, LLM, vision
    model and mailer."""
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        yield
        await app.state.http.aclose()
        await close_coach(app)
        await app.state.db.dispose()

    app = FastAPI(
        title="Buddy Coach API",
        version=__version__,
        lifespan=lifespan,
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )
    app.state.settings = settings
    app.state.db = database or Database(
        settings.database_url, pool_size=settings.database_pool_size
    )
    app.state.event_bus = event_bus or InProcessEventBus()
    app.state.mailer = mailer or build_mailer(settings)
    # One pooled client for calls to connected services and the vision model, closed on shutdown.
    app.state.http = httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0))
    install_coach(app, settings, llm_provider)
    install_recognition(app, settings, vision_provider)
    app.state.export_gate = ExportGate()
    app.state.webhook_semaphore = asyncio.Semaphore(4)
    metrics = MetricsRegistry()
    app.state.metrics = metrics

    # Added first (innermost) so 500 answers flow back through CORS and RequestContextMiddleware.
    app.add_middleware(UnhandledErrorMiddleware, metrics=metrics)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        # Credentials for the web session cookie (ADR-0014); only the listed origins, never "*".
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID", "traceparent"],
        expose_headers=["X-Request-ID", "traceparent"],
    )
    app.add_middleware(RequestContextMiddleware, metrics=metrics)
    register_error_handlers(app)

    api = APIRouter(prefix=API_PREFIX)
    # Every router that processes health data needs the current health-data consent (ADR-0016).
    # Open without it: accounts, consents, the data export and deletion; the coach checks it
    # itself after the Safety Guard, so crisis messages are still answered.
    health_data: dict[str, Any] = {
        "dependencies": [HEALTH_DATA_CONSENT],
        "responses": HEALTH_DATA_CONSENT_RESPONSES,
    }
    api.include_router(identity_router)
    api.include_router(consent_router)
    api.include_router(profile_router, **health_data)
    api.include_router(checkin_router, **health_data)
    api.include_router(nutrition_router, **health_data)
    api.include_router(planning_router, **health_data)
    api.include_router(workouts_router, **health_data)
    api.include_router(body_router, **health_data)
    api.include_router(meals_router, **health_data)
    api.include_router(media_router, **health_data)
    api.include_router(recognition_router, **health_data)
    api.include_router(integrations_router, **health_data)
    api.include_router(webhook_router)
    api.include_router(recovery_router, **health_data)
    api.include_router(coach_router)
    api.include_router(privacy_router)
    app.include_router(health_router)
    app.include_router(metrics_router)
    app.include_router(api)
    return app


def __getattr__(name: str) -> FastAPI:
    # Lazily build the ASGI app for `uvicorn buddy_coach.main:app`, so importing this module
    # (e.g. in tests) does not require production settings.
    if name == "app":
        return create_app()
    raise AttributeError(name)
