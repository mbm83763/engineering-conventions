"""A small app on the documented middleware and error mapper. run.mjs reads what it prints."""

import json
import pathlib

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from app.core.http.envelope import error_envelope
from app.core.http.middleware.body_limit import BodyLimitMiddleware
from app.core.http.middleware.request_context import RequestContextMiddleware
from app.core.logging import configure_logging

ORIGIN = "https://app.example"


class AppError(Exception):
    def __init__(self, status_code: int, code: str) -> None:
        self.status_code, self.code, self.public_message = status_code, code, code


def require_identity(request: Request) -> None:
    if "x-anonymous" in request.headers:
        raise AppError(401, "unauthenticated")


def build_app() -> FastAPI:
    app = FastAPI()
    orders = APIRouter(prefix="/orders", dependencies=[Depends(require_identity)])

    @orders.get("/{order_id}")
    async def get_order(order_id: str, qty: int = 1) -> dict:
        if order_id == "2":
            raise AppError(404, "order_not_found")
        if order_id == "9":
            raise RuntimeError("private detail")
        return {}

    @orders.post("/{order_id}")
    async def post_order(order_id: str, body: dict) -> dict:
        return {}

    v1 = APIRouter(prefix="/api/v1")
    v1.include_router(orders)
    app.include_router(v1)
    app.add_api_route("/health", lambda: {"status": "ok"})
    app.add_api_route("/ready", lambda: {"status": "ok"})
    # the documented handlers use the names below, as a real error_mapper.py would import them
    names = {"app": app, "AppError": AppError, "Request": Request, "JSONResponse": JSONResponse,
             "RequestValidationError": RequestValidationError, "error_envelope": error_envelope}
    exec(pathlib.Path("error_mapper.txt").read_text(encoding="utf-8"), names)
    app.add_middleware(BodyLimitMiddleware, max_bytes=100)
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(CORSMiddleware, allow_origins=[ORIGIN], expose_headers=["X-Request-ID"])
    return app


def client() -> TestClient:
    return TestClient(build_app(), raise_server_exceptions=False, headers={"Origin": ORIGIN})


if __name__ == "__main__":
    configure_logging(level="INFO", log_format="json", service="svc", env="test", version="1.0.0")
    http = client()
    for name, path, headers in [
        ("case-ok", "/api/v1/orders/1", {}),
        ("case-anonymous", "/api/v1/orders/1", {"X-Anonymous": "1"}),
        ("case-missing", "/api/v1/orders/2", {}),
        ("case-invalid", "/api/v1/orders/3?qty=submitted-value", {}),
        ("case-crash", "/api/v1/orders/9", {}),
        ("case-unmatched", "/nope", {}),
        ("case-health", "/health", {}),
        ("case-ready", "/ready", {}),
    ]:
        r = http.get(path, headers={"X-Request-ID": name, **headers})
        print(json.dumps({"reply": name, "status": r.status_code, "request_id": r.headers.get("X-Request-ID")}), flush=True)
