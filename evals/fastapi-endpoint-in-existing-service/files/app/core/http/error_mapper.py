"""Turns exceptions into error envelopes. RequestContextMiddleware handles unexpected ones."""

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

from app.core.http.envelope import ErrorDetail, error_response
from app.core.http.errors import AppError

HTTP_ERRORS = {
    404: ("not_found", "Not found."),
    405: ("method_not_allowed", "Method not allowed."),
}


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def handle_app_error(request: Request, exc: AppError) -> JSONResponse:
        return error_response(request.scope, exc.status_code, exc.code, exc.public_message)

    @app.exception_handler(HTTPException)
    async def handle_http_exception(request: Request, exc: HTTPException) -> JSONResponse:
        code, message = HTTP_ERRORS.get(
            exc.status_code, (f"http_{exc.status_code}", "Request failed.")
        )
        return error_response(request.scope, exc.status_code, code, message, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def handle_validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        # Pydantic's "input" is left out, so submitted values aren't echoed back.
        details = [ErrorDetail(loc=e["loc"], type=e["type"], msg=e["msg"]) for e in exc.errors()]
        return error_response(
            request.scope, 422, "validation_failed", "Invalid request.", details=details
        )
