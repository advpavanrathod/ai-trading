import logging

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .historical import router as historical_router
from .market_feed import engine
from .websocket_manager import manager

logging.basicConfig(
    level=settings.LOG_LEVEL,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("oi_app.main")

app = FastAPI(title="NIFTY OI Live Feed")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(historical_router)


@app.on_event("startup")
async def on_startup():
    await engine.start()


@app.on_event("shutdown")
async def on_shutdown():
    engine.stop()


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "atmStrike": engine.current_atm,
        "trackedTokens": len(engine.token_states),
    }


@app.get("/api/config")
async def config():
    return {
        "expiry": settings.EXPIRY_STR,
        "strikeStep": settings.STRIKE_STEP,
        "strikeCount": settings.STRIKE_COUNT,
        "pollIntervalSeconds": settings.POLL_INTERVAL_SECONDS,
    }


@app.websocket("/ws/oi")
async def oi_websocket(ws: WebSocket):
    await manager.connect(ws)
    try:
        while True:
            # We don't expect inbound messages, but need to keep the
            # receive loop alive to detect disconnects.
            await ws.receive_text()
    except WebSocketDisconnect:
        await manager.disconnect(ws)
    except Exception:
        await manager.disconnect(ws)
