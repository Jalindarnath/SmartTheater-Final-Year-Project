"""Structured JSON/text logging configuration injecting request_id on every LogRecord."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging

from app.utils.errors import request_id_ctx

_ORIG_RECORD_FACTORY = logging.getLogRecordFactory()
_FACTORY_INSTALLED = False


class RequestIDFilter(logging.Filter):
    """Ensure every log record (including background tasks & SQLAlchemy) has request_id."""

    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "request_id") or not record.request_id:
            record.request_id = request_id_ctx.get() or "-"
        return True


def _install_record_factory() -> None:
    global _FACTORY_INSTALLED
    if _FACTORY_INSTALLED:
        return

    def _factory(*args, **kwargs):
        record = _ORIG_RECORD_FACTORY(*args, **kwargs)
        if not hasattr(record, "request_id"):
            record.request_id = request_id_ctx.get() or "-"
        return record

    logging.setLogRecordFactory(_factory)
    _FACTORY_INSTALLED = True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        req_id = getattr(record, "request_id", None) or request_id_ctx.get() or "-"
        payload = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "request_id": req_id,
            "message": record.getMessage(),
        }
        if record.exc_info:
            payload["exc_info"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


def configure_logging(log_format: str = "text", level: int = logging.INFO) -> None:
    _install_record_factory()
    root = logging.getLogger()
    root.setLevel(level)
    req_filter = RequestIDFilter()

    if log_format.lower() == "json":
        formatter: logging.Formatter = JsonFormatter()
    else:
        formatter = logging.Formatter(
            "%(asctime)s %(levelname)s [req=%(request_id)s] %(name)s: %(message)s"
        )

    if not root.handlers:
        handler = logging.StreamHandler()
        handler.addFilter(req_filter)
        handler.setFormatter(formatter)
        root.addHandler(handler)
    else:
        for h in root.handlers:
            h.addFilter(req_filter)
            h.setFormatter(formatter)
