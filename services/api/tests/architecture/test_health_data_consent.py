"""Every endpoint that processes health data needs the health-data consent (ADR-0016).

The app factory puts ``require_health_data_consent`` on whole routers. A router is protected
unless its module is on the allow-list below, so a new module's endpoints are refused without
consent until someone decides otherwise here.
"""

from __future__ import annotations

from typing import Any

from fastapi.routing import iter_route_contexts

from buddy_coach.coach.orchestrator import COACH_PURPOSES
from buddy_coach.consent.deps import require_health_data_consent
from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.main import create_app
from tests.support import make_settings

EXEMPT = {
    "identity": "sign-up, sign-in and the account itself carry no health data",
    "consent": "giving the consent again must always be possible",
    "privacy": "the data export and account deletion must always work",
    "coach": "checks health_data itself after the Safety Guard, so crisis messages are answered",
    "health": "liveness and readiness probes",
}


def _routes() -> list[Any]:
    """Every endpoint as mounted, with the dependencies of its include (FastAPI's route
    contexts; the app's own docs pages have no ``buddy_coach`` endpoint)."""
    app = create_app(make_settings())
    routes = [
        route
        for route in iter_route_contexts(app.routes)
        if getattr(route.endpoint, "__module__", "").startswith("buddy_coach.")
    ]
    assert len(routes) > 40, "the app's endpoints were not found"
    return routes


def _module(route: Any) -> str:
    return str(route.endpoint.__module__).split(".")[1]


def _protected(route: Any) -> bool:
    return any(dep.dependency is require_health_data_consent for dep in route.dependencies)


def test_every_router_outside_the_allow_list_needs_the_health_data_consent() -> None:
    missing = [
        f"{sorted(route.methods)} {route.path} ({_module(route)})"
        for route in _routes()
        if _module(route) not in EXEMPT and not _protected(route)
    ]
    assert missing == []


def test_exempt_routers_stay_open() -> None:
    """Export, deletion and re-consent must never be blocked by the consent they manage."""
    blocked = [
        f"{sorted(route.methods)} {route.path}"
        for route in _routes()
        if _module(route) in EXEMPT and _protected(route)
    ]
    assert blocked == []


def test_the_allow_list_names_only_modules_with_endpoints() -> None:
    assert set(EXEMPT) <= {_module(route) for route in _routes()}


def test_the_coach_checks_the_health_data_consent_itself() -> None:
    assert ConsentPurpose.HEALTH_DATA in COACH_PURPOSES
