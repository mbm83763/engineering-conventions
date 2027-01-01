"""Builds the app: middleware, error handlers, database and feature routes."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1.invoices.route import router as invoices_router
from app.core.config import Settings
from app.core.db import Base, create_engine
from app.core.http.error_mapper import register_error_handlers
from app.core.http.middleware.request_context import RequestContextMiddleware
from app.core.http.middleware.security_headers import SecurityHeadersMiddleware
from app.db.seed import seed_demo_data

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings: Settings = app.state.settings
    engine = create_engine()
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        app.state.session_factory = async_sessionmaker(engine, expire_on_commit=False)
        if settings.is_local:
            await seed_demo_data(app.state.session_factory)
        logger.info("app.started", extra={"env": settings.environment})
        yield
    finally:
        await engine.dispose()


def create_app(settings: Settings) -> FastAPI:
    if not settings.is_local:
        # Remove this only together with the fake auth in app/core/http/auth.py.
        raise RuntimeError("Fake header auth is enabled: only ENVIRONMENT=local can start")

    app = FastAPI(
        title="Invoice service",
        lifespan=lifespan,
        docs_url="/docs" if settings.is_local else None,
        redoc_url=None,
        openapi_url="/openapi.json" if settings.is_local else None,
    )
    app.state.settings = settings

    register_error_handlers(app)
    app.include_router(invoices_router)

    # The last middleware registered runs first.
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(SecurityHeadersMiddleware)
    return app
