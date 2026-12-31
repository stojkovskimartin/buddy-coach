"""HTTP middleware: request ids, W3C traceparent, metrics, access logs and security headers."""

from __future__ import annotations

import logging
import re
import secrets
import time
import uuid

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from buddy_coach.core.errors import internal_error_response
from buddy_coach.core.logging import request_id_var, trace_id_var
from buddy_coach.core.metrics import MetricsRegistry

logger = logging.getLogger("buddy_coach.access")
errors_logger = logging.getLogger("buddy_coach.core.errors")

_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}\Z")
_TRACEPARENT_PATTERN = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})\Z")
_ZERO_TRACE_ID = "0" * 32
_ZERO_SPAN_ID = "0" * 16

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
}


NO_STORE_PREFIX = "/api/"
"""Answers of the API hold health data, tokens or codes: no browser or proxy keeps a copy. An
endpoint that sets its own ``Cache-Control`` keeps it."""


def _new_hex(nbytes: int, zero: str) -> str:
    value = secrets.token_hex(nbytes)
    while value == zero:
        value = secrets.token_hex(nbytes)
    return value


def parse_or_new_traceparent(incoming: str) -> tuple[str, str]:
    """Validate an incoming W3C ``traceparent`` and return ``(trace_id, response_traceparent)``.

    Preserves valid incoming ``trace_id`` and ``flags`` while always assigning a fresh non-zero
    16-hex ``span_id`` for this server hop. Generates a fresh ``trace_id`` when missing or invalid.
    """
    match = _TRACEPARENT_PATTERN.match(incoming)
    if match is not None:
        trace_id, parent_id, flags = match.groups()
        if trace_id != _ZERO_TRACE_ID and parent_id != _ZERO_SPAN_ID:
            span_id = _new_hex(8, _ZERO_SPAN_ID)
            return trace_id, f"00-{trace_id}-{span_id}-{flags}"
    trace_id = _new_hex(16, _ZERO_TRACE_ID)
    span_id = _new_hex(8, _ZERO_SPAN_ID)
    return trace_id, f"00-{trace_id}-{span_id}-01"


class RequestContextMiddleware:
    """Assigns request/trace ids, records bounded metrics, logs requests and adds security headers.

    Plain ASGI, not Starlette's ``BaseHTTPMiddleware``: that one ends a streamed answer whose
    source failed as if it were complete, so a cut-off export would look like a good file."""

    def __init__(self, app: ASGIApp, metrics: MetricsRegistry | None = None) -> None:
        self.app = app
        self.metrics = metrics

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Process one request."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming_headers = Headers(scope=scope)
        incoming = incoming_headers.get("X-Request-ID", "")
        # Accept a caller's id only if it is safe to put in logs and headers.
        request_id = incoming if _REQUEST_ID_PATTERN.match(incoming) else uuid.uuid4().hex
        trace_id, response_traceparent = parse_or_new_traceparent(
            incoming_headers.get("traceparent", "")
        )
        started = time.perf_counter()

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                duration_s = time.perf_counter() - started
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
                headers["traceparent"] = response_traceparent
                for name, value in SECURITY_HEADERS.items():
                    headers.setdefault(name, value)
                if scope["path"].startswith(NO_STORE_PREFIX):
                    headers.setdefault("Cache-Control", "no-store")
                if self.metrics is not None:
                    route_obj = scope.get("route")
                    route_path = getattr(route_obj, "path", None)
                    route_label = route_path if isinstance(route_path, str) else "unmatched"
                    self.metrics.record_request(
                        scope["method"], route_label, message["status"], duration_s
                    )
                logger.info(
                    "request",
                    extra={
                        "request_id": request_id,
                        "method": scope["method"],
                        "path": scope["path"],  # never the query: it can carry search terms
                        "status": message["status"],
                        "duration_ms": round(duration_s * 1000, 2),
                    },
                )
            await send(message)

        req_token = request_id_var.set(request_id)
        trace_token = trace_id_var.set(trace_id)
        try:
            await self.app(scope, receive, send_with_headers)
        finally:
            trace_id_var.reset(trace_token)
            request_id_var.reset(req_token)


class UnhandledErrorMiddleware:
    """Turns unexpected exceptions into the RFC 9457 500 response inside CORS and
    ``RequestContextMiddleware``, so 500 answers carry ``no-store``, security, CORS and
    ``X-Request-ID`` headers. Errors raised after response headers started propagate untouched."""

    def __init__(self, app: ASGIApp, metrics: MetricsRegistry | None = None) -> None:
        self.app = app
        self.metrics = metrics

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
            if self.metrics is not None:
                self.metrics.inc_unhandled_error()
            if response_attempted:
                raise
            errors_logger.error("unhandled_error", exc_info=exc)
            await internal_error_response()(scope, receive, send)
