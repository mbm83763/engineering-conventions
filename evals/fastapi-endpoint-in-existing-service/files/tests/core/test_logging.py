import json
import logging
import sys

from app.core.logging import JsonFormatter


def test_sensitive_fields_and_exception_messages_are_not_written() -> None:
    message = "private row data"
    try:
        raise RuntimeError(message)
    except RuntimeError:
        record = logging.getLogger("test").makeRecord(
            "test",
            logging.ERROR,
            __file__,
            1,
            "something.failed",
            (),
            sys.exc_info(),
            extra={"token": "hunter2", "status": 500},
        )

    line = JsonFormatter().format(record)

    entry = json.loads(line)
    assert entry["event"] == "something.failed"
    assert entry["error_type"] == "RuntimeError"
    assert entry["status"] == 500
    assert entry["token"] == "***"
    assert "hunter2" not in line
    assert message not in line
