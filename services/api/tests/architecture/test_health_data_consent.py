"""Every endpoint that processes health data needs the health-data consent (ADR-0016).

The app factory puts ``require_health_data_consent`` on whole routers, and the dependency lets a
few (method, path) pairs through (``OPEN_WITHOUT_HEALTH_DATA_CONSENT``). This test pins the exact
list of endpoints that work without the consent, so a new endpoint is refused without it until
someone decides otherwise here.
"""

from __future__ import annotations

from typing import Any

from fastapi.routing import iter_route_contexts

from buddy_coach.coach.orchestrator import COACH_PURPOSES
from buddy_coach.consent.deps import (
    OPEN_WITHOUT_HEALTH_DATA_CONSENT,
    require_health_data_consent,
)
from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.main import create_app
from tests.support import make_settings

V1 = "/api/v1"
OPEN = {
    # Probes and internal metrics.
    ("GET", "/health/live"),
    ("GET", "/health/ready"),
    ("GET", "/metrics"),
    # Sign-up, sign-in and the account itself carry no health data.
    ("POST", f"{V1}/auth/login"),
    ("POST", f"{V1}/auth/verify"),
    ("POST", f"{V1}/auth/verify/resend"),
    ("POST", f"{V1}/auth/password/forgot"),
    ("POST", f"{V1}/auth/password/reset"),
    ("POST", f"{V1}/auth/refresh"),
    ("POST", f"{V1}/auth/logout"),
    ("POST", f"{V1}/auth/web/login"),
    ("POST", f"{V1}/auth/web/verify"),
    ("POST", f"{V1}/auth/web/session/refresh"),
    ("POST", f"{V1}/auth/web/session/logout"),
    ("GET", f"{V1}/users/me"),
    ("GET", f"{V1}/users/me/sessions"),
    ("DELETE", f"{V1}/users/me/sessions/{{session_id}}"),
    ("DELETE", f"{V1}/users/me/sessions"),
    ("POST", f"{V1}/auth/register"),
    # Two-step login: its second step and turning it on and off protect the account itself
    # (ADR-0017); the identity router is open.
    ("POST", f"{V1}/auth/mfa"),
    ("POST", f"{V1}/auth/web/mfa"),
    ("POST", f"{V1}/auth/password/reset/mfa"),
    ("GET", f"{V1}/users/me/mfa"),
    ("POST", f"{V1}/users/me/mfa/totp"),
    ("POST", f"{V1}/users/me/mfa/totp/confirm"),
    ("POST", f"{V1}/users/me/mfa/totp/disable"),
    ("POST", f"{V1}/users/me/mfa/recovery-codes"),
    # A lost phone: starting a recovery from the second step, cancelling it, and the backup
    # address for notices and reset codes protect the account too (ADR-0018).
    ("POST", f"{V1}/auth/mfa/recovery"),
    ("POST", f"{V1}/users/me/mfa/recovery/cancel"),
    ("PUT", f"{V1}/users/me/backup-email"),
    ("POST", f"{V1}/users/me/backup-email/verify"),
    ("POST", f"{V1}/users/me/backup-email/remove"),
    # Another address for the account (ADR-0037).
    ("PUT", f"{V1}/users/me/email"),
    ("POST", f"{V1}/users/me/email/verify"),
    # Giving the consent again must always be possible.
    ("GET", f"{V1}/privacy/consents"),
    ("PUT", f"{V1}/privacy/consents/{{purpose}}"),
    # The data export and account deletion must always work.
    ("GET", f"{V1}/privacy/export"),
    ("GET", f"{V1}/privacy/export.zip"),  # the same export with the photos (ADR-0019)
    ("POST", f"{V1}/privacy/export/ticket"),  # the same ZIP, saved by the browser (ADR-0025)
    ("GET", f"{V1}/privacy/export/download"),
    ("POST", f"{V1}/account/delete"),
    # Checks health_data itself after the Safety Guard, so crisis messages are answered.
    ("POST", f"{V1}/coach/chat"),
    ("DELETE", f"{V1}/coach/conversation"),  # clearing never needs a consent (ADR-0021)
    # Removing single entries, photos and connections; which accounts are connected.
    ("DELETE", f"{V1}/body/weights/{{weight_id}}"),
    ("DELETE", f"{V1}/meals/entries/{{entry_id}}"),
    ("DELETE", f"{V1}/workouts/{{workout_id}}"),
    ("DELETE", f"{V1}/photos/{{photo_id}}"),
    ("DELETE", f"{V1}/integrations/{{provider}}"),
    ("POST", f"{V1}/integrations/{{provider}}/webhook"),
    ("DELETE", f"{V1}/recovery/{{source}}"),
    ("GET", f"{V1}/integrations"),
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


def _open(route: Any, method: str) -> bool:
    guarded = any(dep.dependency is require_health_data_consent for dep in route.dependencies)
    let_through = (method, route.original_route.path) in OPEN_WITHOUT_HEALTH_DATA_CONSENT
    return not guarded or let_through


def test_exactly_the_listed_endpoints_work_without_the_health_data_consent() -> None:
    actual = {
        (method, str(route.path))
        for route in _routes()
        for method in route.methods
        if _open(route, method)
    }
    assert actual == OPEN


def test_every_endpoint_let_through_by_the_dependency_exists() -> None:
    known = {(m, str(r.original_route.path)) for r in _routes() for m in r.methods}
    assert known >= OPEN_WITHOUT_HEALTH_DATA_CONSENT


def test_the_coach_checks_the_health_data_consent_itself() -> None:
    assert ConsentPurpose.HEALTH_DATA in COACH_PURPOSES
