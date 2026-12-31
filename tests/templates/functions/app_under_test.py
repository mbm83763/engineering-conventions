"""A small function app on the documented decorator. run.mjs reads what it prints."""

import asyncio
import json

import azure.functions as func
from pydantic import BaseModel, ConfigDict, ValidationError

from app.core.http.decorators import with_request_context
from app.core.http.envelope import error_envelope
from app.core.logging import configure_logging, request_id_var


class AppError(Exception):
    def __init__(self, status_code: int, code: str) -> None:
        self.status_code, self.code = status_code, code


class OrderQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    qty: int = 1


def json_response(body: dict, status: int = 200) -> func.HttpResponse:
    return func.HttpResponse(json.dumps(body), status_code=status, mimetype="application/json")


def to_error_response(exc: Exception) -> func.HttpResponse:
    request_id = request_id_var.get()
    if isinstance(exc, ValidationError):
        details = [{"loc": e["loc"], "type": e["type"]} for e in exc.errors()]
        return json_response(error_envelope("validation_failed", "Invalid request.", request_id, details), 422)
    status, code = (exc.status_code, exc.code) if isinstance(exc, AppError) else (500, "internal_error")
    return json_response(error_envelope(code, code, request_id), status)


@with_request_context("/api/v1/orders/{order_id}")
async def get_order(req: func.HttpRequest) -> func.HttpResponse:
    try:
        if "x-anonymous" in req.headers:
            raise AppError(401, "unauthenticated")
        OrderQuery.model_validate(dict(req.params))
        if req.route_params["order_id"] == "2":
            raise AppError(404, "order_not_found")
        if req.route_params["order_id"] == "9":
            raise RuntimeError("private detail")
    except Exception as exc:  # noqa: BLE001
        return to_error_response(exc)
    return json_response({"data": {}})


async def ok(req: func.HttpRequest) -> func.HttpResponse:
    if "x-unready" in req.headers:
        return to_error_response(AppError(503, "not_ready"))
    return json_response({"status": "ok"})


def call(name: str, route, order_id: str = "", params: dict | None = None, headers: dict | None = None) -> None:
    req = func.HttpRequest(method="GET", url="http://localhost/api", headers={"X-Request-ID": name, **(headers or {})},
                           params=params or {}, route_params={"order_id": order_id}, body=b"")
    r = asyncio.run(route(req))
    print(json.dumps({"reply": name, "status": r.status_code, "request_id": r.headers.get("X-Request-ID")}), flush=True)


if __name__ == "__main__":
    configure_logging(level="INFO", log_format="json", service="svc", env="test", version="1.0.0")
    call("case-ok", get_order, "1")
    call("case-anonymous", get_order, "1", headers={"X-Anonymous": "1"})
    call("case-missing", get_order, "2")
    call("case-invalid", get_order, "3", params={"qty": "submitted-value", "submitted-value@x": "1"})
    call("case-crash", get_order, "9")
    call("case-health", with_request_context("/health")(ok))
    call("case-ready", with_request_context("/ready")(ok))
    call("case-unready", with_request_context("/ready")(ok), headers={"X-Unready": "1"})
