"""Domain errors and their mapping to RFC 9457 problem details."""

from __future__ import annotations

import logging
from typing import Any, ClassVar

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

logger = logging.getLogger(__name__)

PROBLEM_JSON = "application/problem+json"


class DomainError(Exception):
    """Base class for expected, user-facing errors raised by domain code."""

    status_code: ClassVar[int] = status.HTTP_400_BAD_REQUEST
    code: ClassVar[str] = "domain_error"
    title: ClassVar[str] = "Request could not be processed"

    def __init__(self, detail: str, **context: Any) -> None:
        super().__init__(detail)
        self.detail = detail
        self.context = context

    def problem_extra(self) -> dict[str, Any]:
        """Extra members of the problem body; none by default (context stays in the server)."""
        return {}

    def headers(self) -> dict[str, str]:
        """Extra response headers; none by default."""
        return {}


class NotFoundError(DomainError):
    """A requested resource does not exist (or is not visible to the caller)."""

    status_code = status.HTTP_404_NOT_FOUND
    code = "not_found"
    title = "Resource not found"


class ConflictError(DomainError):
    """The request conflicts with the current state, e.g. a duplicate."""

    status_code = status.HTTP_409_CONFLICT
    code = "conflict"
    title = "Conflict"


class ValidationFailedError(DomainError):
    """Input is well-formed but violates a business rule."""

    status_code = status.HTTP_422_UNPROCESSABLE_CONTENT
    code = "validation_failed"
    title = "Validation failed"

    def __init__(self, detail: str, *, reason: str | None = None, **context: Any) -> None:
        super().__init__(detail, **context)
        self.reason = reason

    def problem_extra(self) -> dict[str, Any]:
        """``reason`` names the rule, so the apps can say it in the user's language. The code
        stays the same: an app that does not know the reason still has its general text."""
        return {} if self.reason is None else {"reason": self.reason}


class PayloadTooLargeError(DomainError):
    """The request body is larger than the endpoint accepts."""

    status_code = status.HTTP_413_CONTENT_TOO_LARGE
    code = "payload_too_large"
    title = "Payload too large"


class AuthenticationError(DomainError):
    """Missing, invalid or expired credentials."""

    status_code = status.HTTP_401_UNAUTHORIZED
    code = "unauthenticated"
    title = "Authentication required"


class PermissionDeniedError(DomainError):
    """Authenticated, but not allowed to perform this action."""

    status_code = status.HTTP_403_FORBIDDEN
    code = "forbidden"
    title = "Permission denied"


class ConsentRequiredError(PermissionDeniedError):
    """The user has not given consent for this purpose (its current version)."""

    code = "consent_required"
    title = "Consent required"

    def __init__(self, purpose: str) -> None:
        super().__init__(f"This needs your consent for '{purpose}'.")
        self.purpose = purpose

    def problem_extra(self) -> dict[str, Any]:
        """The purpose, so the client can ask for exactly that consent."""
        return {"purpose": self.purpose}


class TooManyAttemptsError(DomainError):
    """Too many attempts in a short time; the client waits ``retry_after`` seconds."""

    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    code = "too_many_attempts"
    title = "Too many attempts"

    def __init__(self, retry_after: int) -> None:
        super().__init__("Too many attempts. Please wait a few minutes and try again.")
        self.retry_after = max(1, retry_after)

    def problem_extra(self) -> dict[str, Any]:
        """The wait in seconds, also in the ``Retry-After`` header."""
        return {"retry_after": self.retry_after}

    def headers(self) -> dict[str, str]:
        """``Retry-After`` in seconds."""
        return {"Retry-After": str(self.retry_after)}


class PhotoUnreadableError(DomainError):
    """A stored photo file does not decrypt (changed, moved, another key) or is a plain file
    while plain files are refused. A server fault (500, ``photo_unreadable``); logged with the
    user and photo ids only, never content."""

    status_code = status.HTTP_500_INTERNAL_SERVER_ERROR
    code = "photo_unreadable"
    title = "Photo unreadable"

    def __init__(self, user_id: object, photo_id: object) -> None:
        super().__init__("This photo cannot be read.")
        self.user_id = str(user_id)
        self.photo_id = str(photo_id)


def _problem(
    status_code: int,
    title: str,
    detail: str,
    code: str,
    headers: dict[str, str] | None = None,
    **extra: Any,
) -> JSONResponse:
    body: dict[str, Any] = {
        "type": f"https://errors.buddy-coach.app/{code}",
        "title": title,
        "status": status_code,
        "detail": detail,
        "code": code,
        **extra,
    }
    all_headers = dict(headers or {})
    if status_code == status.HTTP_401_UNAUTHORIZED:
        all_headers["WWW-Authenticate"] = "Bearer"
    return JSONResponse(
        body, status_code=status_code, media_type=PROBLEM_JSON, headers=all_headers or None
    )


def problem_response(exc: DomainError) -> JSONResponse:
    """The problem-details response for a domain error, for an endpoint that must add to it
    (e.g. a cookie) instead of letting the error handler answer."""
    return _problem(
        exc.status_code,
        exc.title,
        exc.detail,
        exc.code,
        headers=exc.headers(),
        **exc.problem_extra(),
    )


async def _domain_error_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, DomainError)  # noqa: S101  # registered only for DomainError
    if isinstance(exc, PhotoUnreadableError):
        logger.error("photo_unreadable", extra={"user_id": exc.user_id, "photo_id": exc.photo_id})
    return problem_response(exc)


async def _validation_error_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)  # noqa: S101
    errors = [
        {"loc": list(err.get("loc", ())), "msg": err.get("msg", ""), "type": err.get("type", "")}
        for err in exc.errors()
    ]
    return _problem(
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Invalid request",
        "The request body or parameters are invalid.",
        "invalid_request",
        errors=errors,
    )


def internal_error_response() -> JSONResponse:
    """RFC 9457 problem response for an unexpected server error, without leaking internals."""
    return _problem(
        status.HTTP_500_INTERNAL_SERVER_ERROR,
        "Internal server error",
        "Something went wrong on our side.",
        "internal_error",
    )


async def _unhandled_error_handler(_: Request, exc: Exception) -> JSONResponse:
    # Never leak internals to clients; the full trace goes to the logs with the request id.
    logger.error("unhandled_error", exc_info=exc)
    return internal_error_response()


def register_error_handlers(app: FastAPI) -> None:
    """Attach the problem-details handlers to the app."""
    app.add_exception_handler(DomainError, _domain_error_handler)
    app.add_exception_handler(RequestValidationError, _validation_error_handler)
    app.add_exception_handler(Exception, _unhandled_error_handler)
