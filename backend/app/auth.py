import logging

import pyotp
from SmartApi import SmartConnect

from .config import settings

logger = logging.getLogger("oi_app.auth")


def login() -> SmartConnect:
    """
    Creates a fresh authenticated SmartConnect session.
    Raises RuntimeError on failure (caller decides retry policy).
    """
    smart_api = SmartConnect(api_key=settings.API_KEY)
    totp = pyotp.TOTP(settings.TOTP_SECRET).now()

    session = smart_api.generateSession(settings.CLIENT_CODE, settings.MPIN, totp)
    if not session.get("status"):
        raise RuntimeError(f"Login failed: {session}")

    logger.info("SmartAPI login successful.")
    return smart_api
