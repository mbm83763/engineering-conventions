"""The {data, meta, error} shape of every response."""

from collections.abc import Mapping

from pydantic import BaseModel, Field
from starlette.responses import JSONResponse
from starlette.types import Scope


class Meta(BaseModel):
    request_id: str = Field(serialization_alias="requestId")


class ErrorDetail(BaseModel):
    loc: tuple[str | int, ...]
    type: str
    msg: str


class ErrorBody(BaseModel):
    code: str
    message: str
    details: list[ErrorDetail] | None = None


class Envelope[T](BaseModel):
    data: T | None
    meta: Meta
    error: ErrorBody | None = None


def error_response(
    scope: Scope,
    status_code: int,
    code: str,
    message: str,
    details: list[ErrorDetail] | None = None,
    headers: Mapping[str, str] | None = None,
) -> JSONResponse:
    """Builds every error reply, and leaves its code for the request log."""
    state = scope["state"]
    state["error_reason"] = code
    body = Envelope[None](
        data=None,
        meta=Meta(request_id=state["request_id"]),
        error=ErrorBody(code=code, message=message, details=details),
    )
    return JSONResponse(
        body.model_dump(mode="json", by_alias=True), status_code=status_code, headers=headers
    )
