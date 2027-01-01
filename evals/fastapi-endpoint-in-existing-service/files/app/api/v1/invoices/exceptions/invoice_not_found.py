from app.core.http.errors import AppError


class InvoiceNotFound(AppError):
    """Also raised for another customer's invoice, so callers can't tell which ids exist."""

    status_code = 404
    code = "invoice_not_found"
    public_message = "Invoice not found."
