from __future__ import annotations

import logging
import re
import threading
from collections.abc import Iterable

try:
    import logzero
except ImportError:  # pragma: no cover
    logzero = None

REDACTED = "[REDACTED]"
REDACTED_MPIN = "[REDACTED_MPIN]"

_HEADER_OR_FIELD_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    # HTTP headers (dict repr or raw "Key: Value" form)
    (
        re.compile(
            r"""(?i)(['"]?(?:authorization|x-privatekey|x-clientlocalip|x-clientpublicip|x-macaddress)['"]?\s*:\s*)(['"])(?:\\.|(?!\2).)*\2"""
        ),
        rf"\1\2{REDACTED}\2",
    ),
    (
        re.compile(
            r"""(?i)((?:authorization|x-privatekey|x-clientlocalip|x-clientpublicip|x-macaddress)\s*:\s*)(?!['"])[^\s,;}\]]+(?:\s+[^\s,;}\]]+)?"""
        ),
        rf"\1{REDACTED}",
    ),
    # MPIN / PIN (JSON string/int, Python dict repr, query/form params)
    # Placed before the generic quoted-value pattern so numeric MPINs get [REDACTED_MPIN].
    (
        re.compile(
            r"""(?i)(['"]?\b(?:mpin|mpin_code|pin)['"]?\s*[:=]\s*['"]?)(\d{4,6})(['"]?)"""
        ),
        rf"\1{REDACTED_MPIN}\3",
    ),
    # JSON / Python dict / query-string credential and token fields
    (
        re.compile(
            r"""(?i)(['"]?(?:clientcode|client_code|clientid|client_id|password|mpin|totp|api_key|apikey|jwttoken|refreshtoken|feedtoken|access_token|refresh_token|auth_token)['"]?\s*[:=]\s*)(['"])(?!\[REDACTED_MPIN\])(?:\\.|(?!\2).)*\2"""
        ),
        rf"\1\2{REDACTED}\2",
    ),
    # Standalone Bearer tokens, JWTs, IPv4 addresses, MAC addresses
    (re.compile(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*"), f"Bearer {REDACTED}"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b"), REDACTED),
    (re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"), REDACTED),
    (re.compile(r"\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b"), REDACTED),
]

_filter_lock = threading.Lock()
_literal_secrets: set[str] = set()


def register_secrets(secrets: Iterable[str | None]) -> None:
    with _filter_lock:
        for value in secrets:
            if isinstance(value, str):
                cleaned = value.strip()
                if len(cleaned) >= 4:
                    _literal_secrets.add(cleaned)


def redact_text(text: str, extra_literals: Iterable[str] = ()) -> str:
    result = text
    for pattern, replacement in _HEADER_OR_FIELD_PATTERNS:
        result = pattern.sub(replacement, result)

    with _filter_lock:
        literals = list(_literal_secrets)
    for value in extra_literals:
        if isinstance(value, str) and len(value.strip()) >= 4:
            literals.append(value.strip())

    # Replace longest literals first to avoid partial leftovers.
    for secret in sorted(set(literals), key=len, reverse=True):
        if secret in result:
            result = result.replace(secret, REDACTED)

    return result


class SecretRedactingFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            if record.name == "uvicorn.access" and isinstance(record.args, tuple):
                new_args = tuple(
                    redact_text(arg) if isinstance(arg, str) else arg
                    for arg in record.args
                )
                if new_args != record.args:
                    record.args = new_args
                if isinstance(record.msg, str):
                    redacted_msg = redact_text(record.msg)
                    if redacted_msg != record.msg:
                        record.msg = redacted_msg
                return True

            rendered = record.getMessage()
            redacted = redact_text(rendered)
            if redacted != rendered:
                record.msg = redacted
                record.args = None
        except Exception:
            # Never crash logging; drop nothing unexpectedly.
            pass
        return True


class SecretRedactingFormatter(logging.Formatter):
    """Formatter that runs redact_text() over the full formatted log line,
    including record.exc_info, record.exc_text, and stack_info."""

    def __init__(
        self,
        fmt: str | None = None,
        datefmt: str | None = None,
        style: str = "%",
        base_formatter: logging.Formatter | None = None,
    ) -> None:
        super().__init__(fmt=fmt, datefmt=datefmt, style=style)
        self._base_formatter = base_formatter

    def format(self, record: logging.LogRecord) -> str:
        if self._base_formatter is not None:
            formatted = self._base_formatter.format(record)
        else:
            formatted = super().format(record)
        return redact_text(formatted)


_REDACT_FILTER = SecretRedactingFilter()


def _attach_to_logger(target: logging.Logger) -> None:
    if _REDACT_FILTER not in target.filters:
        target.addFilter(_REDACT_FILTER)
    for handler in target.handlers:
        if _REDACT_FILTER not in handler.filters:
            handler.addFilter(_REDACT_FILTER)
        if not isinstance(handler.formatter, SecretRedactingFormatter):
            handler.setFormatter(SecretRedactingFormatter(base_formatter=handler.formatter))


def install_log_redaction(extra_secrets: Iterable[str | None] = ()) -> SecretRedactingFilter:
    """
    Attach the secret-redacting filter and formatter to the root logger,
    logzero/SmartConnect logger, all currently registered named loggers, and
    every attached handler.
    Safe to call repeatedly (e.g. after SmartConnect() attaches a new logfile).
    """
    register_secrets(extra_secrets)

    _attach_to_logger(logging.getLogger())

    if logzero is not None and getattr(logzero, "logger", None) is not None:
        _attach_to_logger(logzero.logger)

    _attach_to_logger(logging.getLogger("SmartApi.smartConnect"))

    for obj in list(logging.Logger.manager.loggerDict.values()):
        if isinstance(obj, logging.Logger):
            _attach_to_logger(obj)

    return _REDACT_FILTER
