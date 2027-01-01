import logging
import re
import time
import uuid

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.http.envelope import error_response
from app.core.logging import request_id_var

REQUEST_ID_PATTERN = re.compile(r"[A-Za-z0-9._-]{1,64}")
logger = logging.getLogger(__name__)


def route_template(scope: Scope) -> str:
    """E.g. /api/v1/invoices/{invoice_id}. Routers set their full prefix on APIRouter itself, so
    that route.path is the whole template."""
    return getattr(scope.get("route"), "path", "unmatched")


class RequestContextMiddleware:
    """Gives each request an id, logs it once, and answers unexpected errors with a generic 500."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming = Headers(scope=scope).get("x-request-id", "")
        request_id = incoming if REQUEST_ID_PATTERN.fullmatch(incoming) else uuid.uuid4().hex
        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        token = request_id_var.set(request_id)
        start = time.perf_counter()
        status = 500
        started = False

        async def send_with_id(message: Message) -> None:
            nonlocal status, started
            if message["type"] == "http.response.start":
                status, started = message["status"], True
                MutableHeaders(scope=message)["X-Request-ID"] = request_id
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        except Exception:
            logger.exception("error.unhandled", extra={"route": route_template(scope)})
            if started:
                raise  # too late for a clean reply: let the server close the connection
            reply = error_response(scope, 500, "internal_error", "Something went wrong.")
            await reply(scope, receive, send_with_id)
        finally:
            fields = {
                "method": scope["method"],
                "route": route_template(scope),
                "status": status,
                "duration_ms": round((time.perf_counter() - start) * 1000, 1),
            }
            level = logging.INFO
            if status >= 400:
                level = logging.ERROR if status >= 500 else logging.WARNING
                fields["reason"] = state.get("error_reason")
            logger.log(level, "http.request.completed", extra=fields)
            request_id_var.reset(token)
