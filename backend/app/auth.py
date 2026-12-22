import logging

import pyotp
from SmartApi import SmartConnect

from .config import settings
from .log_redaction import install_log_redaction, register_secrets

logger = logging.getLogger("oi_app.auth")


def login() -> SmartConnect:
    """
    Creates a fresh authenticated SmartConnect session.
    Raises RuntimeError on failure (caller decides retry policy).
    """
    smart_api = SmartConnect(api_key=settings.API_KEY)
    # SmartConnect.__init__ attaches a logzero RotatingFileHandler at runtime.
    install_log_redaction(
        extra_secrets=(
            settings.API_KEY,
            settings.CLIENT_CODE,
            settings.MPIN,
            settings.TOTP_SECRET,
        )
    )
    totp = pyotp.TOTP(settings.TOTP_SECRET).now()

    session = smart_api.generateSession(settings.CLIENT_CODE, settings.MPIN, totp)
    if not session.get("status"):
        raise RuntimeError(f"Login failed: {session}")

    data = session.get("data") or {}
    if isinstance(data, dict):
        register_secrets(
            (
                data.get("jwtToken"),
                data.get("refreshToken"),
                data.get("feedToken"),
            )
        )
    logger.info("SmartAPI login successful.")
    return smart_api
