"""Entry point: `uvicorn app.main:app`."""

from app.core.config import Settings
from app.core.logging import configure_logging
from app.gateway import create_app

configure_logging()
app = create_app(Settings())
