"""FAKE authentication: trusts the X-Customer-Id header. Replace before any real deployment."""

import logging
from typing import Annotated
from uuid import UUID

from fastapi import Depends, Header

from app.core.http.errors import AppError

logger = logging.getLogger(__name__)


class NotAuthenticated(AppError):
    status_code = 401
    code = "unauthenticated"
    public_message = "Authentication required."


async def current_customer_id(
    x_customer_id: Annotated[str | None, Header(alias="X-Customer-Id")] = None,
) -> UUID:
    if x_customer_id is None:
        logger.warning("authn.login.failure", extra={"reason": "missing_header"})
        raise NotAuthenticated
    try:
        return UUID(x_customer_id)
    except ValueError:
        logger.warning("authn.login.failure", extra={"reason": "malformed_header"})
        raise NotAuthenticated from None


CurrentCustomerId = Annotated[UUID, Depends(current_customer_id)]
