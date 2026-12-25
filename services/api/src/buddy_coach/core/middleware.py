"""HTTP middleware: request ids, access logs, security headers and no caching of secrets."""

from __future__ import annotations

import logging
import re
import time
import uuid

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from buddy_coach.core.errors import internal_error_response
from buddy_coach.core.logging import request_id_var

logger = logging.getLogger("buddy_coach.access")
errors_logger = logging.getLogger("buddy_coach.core.errors")

_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
}


NO_STORE_PREFIX = "/api/"
"""Answers of the API hold health data, tokens or codes: no browser or proxy keeps a copy. An
endpoint that sets its own ``Cache-Control`` keeps it."""


class RequestContextMiddleware:
    """Assigns a request id, logs one line per request and adds security headers.

    Plain ASGI, not Starlette's ``BaseHTTPMiddleware``: that one ends a streamed answer whose
    source failed as if it were complete, so a cut-off export would look like a good file."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Process one request."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming = Headers(scope=scope).get("X-Request-ID", "")
        # Accept a caller's id only if it is safe to put in logs and headers.
        request_id = incoming if _REQUEST_ID_PATTERN.match(incoming) else uuid.uuid4().hex
        started = time.perf_counter()

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
                for name, value in SECURITY_HEADERS.items():
                    headers.setdefault(name, value)
                if scope["path"].startswith(NO_STORE_PREFIX):
                    headers.setdefault("Cache-Control", "no-store")
                logger.info(
                    "request",
                    extra={
                        "request_id": request_id,
                        "method": scope["method"],
                        "path": scope["path"],  # never the query: it can carry search terms
                        "status": message["status"],
                        "duration_ms": round((time.perf_counter() - started) * 1000, 2),
                    },
                )
            await send(message)

        token = request_id_var.set(request_id)
        try:
            await self.app(scope, receive, send_with_headers)
        finally:
            request_id_var.reset(token)


class UnhandledErrorMiddleware:
    """Turns unexpected exceptions into the RFC 9457 500 response inside CORS and
    ``RequestContextMiddleware``, so 500 answers carry ``no-store``, security, CORS and
    ``X-Request-ID`` headers. Errors raised after response headers started propagate untouched."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Process one HTTP request."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        response_attempted = False

        async def track_send(message: Message) -> None:
            nonlocal response_attempted
            if message["type"] == "http.response.start":
                response_attempted = True
            await send(message)

        try:
            await self.app(scope, receive, track_send)
        except Exception as exc:
            if response_attempted:
                raise
            errors_logger.error("unhandled_error", exc_info=exc)
            await internal_error_response()(scope, receive, send)
