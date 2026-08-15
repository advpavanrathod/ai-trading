from __future__ import annotations

import logging

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .historical import router as historical_router
from .market_feed import engine
from .data_readiness import get_readiness_message
from .websocket_manager import manager

from .market_session import (
    get_market_session,
    get_market_session_label,
    get_market_session_description,
    is_market_live,
    is_market_closed,
)


# ============================================================
# LOGGING
# ============================================================

logging.basicConfig(
    level=settings.LOG_LEVEL,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

logger = logging.getLogger("oi_app.main")


# ============================================================
# FASTAPI APPLICATION
# ============================================================

app = FastAPI(
    title="NIFTY OI Live Feed"
)


# ============================================================
# CORS
# ============================================================

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ============================================================
# ROUTERS
# ============================================================

app.include_router(
    historical_router
)


# ============================================================
# STARTUP
# ============================================================

@app.on_event("startup")
async def on_startup():
    logger.info(
        "Starting NIFTY OI Live Feed engine..."
    )

    await engine.start()

    logger.info(
        "NIFTY OI Live Feed engine started."
    )


# ============================================================
# SHUTDOWN
# ============================================================

@app.on_event("shutdown")
async def on_shutdown():
    logger.info(
        "Stopping NIFTY OI Live Feed engine..."
    )

    engine.stop()

    logger.info(
        "NIFTY OI Live Feed engine stopped."
    )


# ============================================================
# HEALTH
# ============================================================

@app.get("/api/health")
async def health():
    """
    Basic backend health information.
    """

    return {
        "status": "ok",
        "atmStrike": engine.current_atm,
        "trackedTokens": len(
            engine.token_states
        ),
    }


# ============================================================
# MARKET SESSION
# ============================================================

@app.get("/api/session")
async def session():
    """
    Return the current Indian market session.

    This endpoint is completely offline.

    It does NOT:
        - call a broker
        - call an external API
        - access the internet

    It uses the local market_session engine.
    """

    current_session = get_market_session()

    return {
        "session": current_session.value,

        "label": get_market_session_label(),

        "description":
            get_market_session_description(),

        "isLive":
            is_market_live(),

        "isClosed":
            is_market_closed(),
    }


# ============================================================
# DATA READINESS
# ============================================================

@app.get("/api/readiness")
async def readiness():
    """
    Return historical data readiness for
    1-minute and 5-minute engines.
    """

    result = engine.data_readiness_result

    return {
        "overallState":
            result.overall_state,

        "fullyReady":
            result.fully_ready,

        "message":
            get_readiness_message(result),

        # ----------------------------------------------------
        # 1-MINUTE
        # ----------------------------------------------------

        "oneMinute": {
            "state":
                result.one_minute.state,

            "ready":
                result.one_minute.ready,

            "availableSeconds":
                result.one_minute.available_seconds,

            "requiredSeconds":
                result.one_minute.required_seconds,

            "remainingSeconds":
                result.one_minute.remaining_seconds,

            "progressPercent":
                result.one_minute.progress_percent,
        },

        # ----------------------------------------------------
        # 5-MINUTE
        # ----------------------------------------------------

        "fiveMinute": {
            "state":
                result.five_minute.state,

            "ready":
                result.five_minute.ready,

            "availableSeconds":
                result.five_minute.available_seconds,

            "requiredSeconds":
                result.five_minute.required_seconds,

            "remainingSeconds":
                result.five_minute.remaining_seconds,

            "progressPercent":
                result.five_minute.progress_percent,
        },
    }


# ============================================================
# CONFIGURATION
# ============================================================

@app.get("/api/config")
async def config():
    """
    Return non-sensitive dashboard configuration.
    """

    return {
        "expiry":
            settings.EXPIRY_STR,

        "strikeStep":
            settings.STRIKE_STEP,

        "strikeCount":
            settings.STRIKE_COUNT,

        "pollIntervalSeconds":
            settings.POLL_INTERVAL_SECONDS,
    }


# ============================================================
# OI WEBSOCKET
# ============================================================

@app.websocket("/ws/oi")
async def oi_websocket(
    ws: WebSocket,
):
    """
    Live option-chain WebSocket.

    The frontend does not normally send messages.
    The receive loop is kept alive so disconnects
    can be detected cleanly.
    """

    await manager.connect(ws)

    try:

        while True:

            await ws.receive_text()

    except WebSocketDisconnect:

        await manager.disconnect(ws)

    except Exception as exc:

        logger.exception(
            "OI WebSocket error: %s",
            exc,
        )

        await manager.disconnect(ws)