"""Uniform error response formatting and X-Request-ID middleware."""

import logging
import uuid
from contextvars import ContextVar
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

logger = logging.getLogger(__name__)

request_id_ctx: ContextVar[str] = ContextVar("request_id", default="-")


def get_request_id(request: Request | None = None) -> str:
    """Return the active request ID from request state or context var."""
    if request is not None and hasattr(request.state, "request_id"):
        return request.state.request_id
    return request_id_ctx.get()


def error_payload(
    code: str,
    message: str,
    details: Any = None,
    request_id: str | None = None,
) -> dict[str, Any]:
    """Build the uniform SmartTheater error envelope."""
    detail_obj: dict[str, Any] = {}
    if isinstance(details, dict):
        detail_obj.update(details)
    elif details is not None:
        detail_obj["info"] = details
    if request_id:
        detail_obj["request_id"] = request_id
    return {
        "error": {
            "code": code,
            "message": message,
            "details": detail_obj if detail_obj else None,
        }
    }


class RequestIDMiddleware(BaseHTTPMiddleware):
    """Attach a unique X-Request-ID to every request and response."""

    async def dispatch(self, request: Request, call_next):
        req_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        request.state.request_id = req_id
        token = request_id_ctx.set(req_id)
        try:
            response = await call_next(request)
        finally:
            request_id_ctx.reset(token)
        response.headers["X-Request-ID"] = req_id
        return response


def _status_to_code(status_code: int) -> str:
    mapping = {
        400: "BAD_REQUEST",
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        409: "CONFLICT",
        422: "VALIDATION_ERROR",
        429: "RATE_LIMITED",
        503: "SERVICE_UNAVAILABLE",
    }
    return mapping.get(status_code, f"HTTP_{status_code}")


def register_exception_handlers(app: FastAPI) -> None:
    """Register uniform JSON error handlers on the FastAPI app."""

    @app.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException):
        req_id = get_request_id(request)
        code = _status_to_code(exc.status_code)
        if isinstance(exc.detail, dict):
            code = exc.detail.get("code", code)
            message = exc.detail.get("message", "Request failed")
            extra = exc.detail.get("details", exc.detail)
        else:
            message = exc.detail if isinstance(exc.detail, str) else "Request failed"
            extra = None if isinstance(exc.detail, str) else exc.detail
        return JSONResponse(
            status_code=exc.status_code,
            content=error_payload(
                code=code,
                message=message,
                details=extra,
                request_id=req_id,
            ),
            headers={"X-Request-ID": req_id, **(exc.headers or {})},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        req_id = get_request_id(request)
        return JSONResponse(
            status_code=422,
            content=error_payload(
                code="VALIDATION_ERROR",
                message="Request validation failed.",
                details={"errors": jsonable_encoder(exc.errors())},
                request_id=req_id,
            ),
            headers={"X-Request-ID": req_id},
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        req_id = get_request_id(request)
        logger.exception("Unhandled error (request_id=%s)", req_id)
        return JSONResponse(
            status_code=500,
            content=error_payload(
                code="INTERNAL_SERVER_ERROR",
                message="An unexpected error occurred.",
                request_id=req_id,
            ),
            headers={"X-Request-ID": req_id},
        )
