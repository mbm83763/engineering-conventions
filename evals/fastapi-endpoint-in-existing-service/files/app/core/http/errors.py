class AppError(Exception):
    """Base for expected errors. Subclasses override all three; the message is shown to callers."""

    status_code: int = 500
    code: str = "internal_error"
    public_message: str = "Something went wrong."
