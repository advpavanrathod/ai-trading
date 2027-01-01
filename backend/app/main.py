from __future__ import annotations

import asyncio
from datetime import datetime
import json
import logging
from pathlib import Path
import threading

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .config import settings
from .historical import router as historical_router
from .market_feed import engine, read_today_trade_journal
from .data_readiness import get_readiness_message
from .log_redaction import SecretRedactingFormatter, install_log_redaction
from .websocket_manager import SEND_TIMEOUT_SECONDS, manager

from .market_session import (
    IST,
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
class _DailyIstFileHandler(logging.FileHandler):
    """File handler that rolls over to logs/<YYYY-MM-DD>/app.log on IST date change."""

    def __init__(self, logs_root: Path, filename: str = "app.log", encoding: str = "utf-8"):
        self._logs_root = logs_root
        self._filename = filename
        self._current_date = datetime.now(tz=IST).date().isoformat()
        target = self._resolve_target(self._current_date)
        super().__init__(target, encoding=encoding)

    def _resolve_target(self, date_str: str) -> Path:
        day_dir = self._logs_root / date_str
        day_dir.mkdir(parents=True, exist_ok=True)
        return day_dir / self._filename

    def emit(self, record: logging.LogRecord) -> None:
        today = datetime.now(tz=IST).date().isoformat()
        if today != self._current_date:
            self.acquire()
            try:
                if today != self._current_date:
                    new_target = self._resolve_target(today)
                    old_filename = self.baseFilename
                    self.baseFilename = str(new_target)
                    try:
                        new_stream = self._open()
                    except Exception:
                        self.baseFilename = old_filename
                        raise
                    old_stream = self.stream
                    self.stream = new_stream
                    self._current_date = today
                    if old_stream:
                        try:
                            old_stream.close()
                        except Exception:
                            self.handleError(record)
            except Exception:
                self.handleError(record)
            finally:
                self.release()
        super().emit(record)


_LOGS_ROOT = Path(__file__).resolve().parent.parent / "logs"
_file_handler = _DailyIstFileHandler(_LOGS_ROOT, "app.log", encoding="utf-8")
_file_handler.setLevel(logging.WARNING)
_file_handler.setFormatter(SecretRedactingFormatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s"))
logging.getLogger("oi_app").addHandler(_file_handler)
install_log_redaction(
    extra_secrets=(
        settings.API_KEY,
        settings.CLIENT_CODE,
        settings.MPIN,
        settings.TOTP_SECRET,
    )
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

    await engine.stop_async(timeout=3.0)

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

        "straddleDecayBlockEnabled":
            settings.STRADDLE_DECAY_BLOCK_ENABLED,

        "historyRetentionSeconds":
            settings.HISTORY_RETENTION_SECONDS,

        "niftyLotSize":
            settings.NIFTY_LOT_SIZE,

        "defaultLots":
            settings.DEFAULT_LOTS,

        "maxOptionSlPct":
            settings.MAX_OPTION_SL_PCT,
    }


# ============================================================
# AUTOMATED TRADE JOURNAL
# ============================================================

class TradeJournalCreateRequest(BaseModel):
    timestamp: float | None = None
    symbol: str
    direction: str
    strike_type: str = ""
    entry: float | None = None
    sl: float | None = None
    t1: float | None = None
    t2: float | None = None
    adx: float | None = None
    rvol: float | None = None
    quality_score: float | None = None
    agreement_count: int | None = None
    spot_price: float | None = None
    straddle_state: str = ""
    key_takeaway: str = ""


@app.get("/api/journal")
async def get_trade_journal():
    """
    Return today's logged TRADE_READY signals from trade_journal.csv.
    """
    return await asyncio.to_thread(read_today_trade_journal)


@app.post("/api/journal")
async def create_trade_journal_entry(payload: TradeJournalCreateRequest):
    """
    Append a frontend-verified TRADE_READY signal to trade_journal.csv
    using the engine's 300s (symbol, direction) deduplication.
    """
    logged, skip_reason = await asyncio.to_thread(
        engine.record_verified_journal_entry_with_reason,
        timestamp=payload.timestamp,
        symbol=payload.symbol,
        direction=payload.direction,
        strike_type=payload.strike_type,
        entry=payload.entry,
        sl=payload.sl,
        t1=payload.t1,
        t2=payload.t2,
        adx=payload.adx,
        rvol=payload.rvol,
        quality_score=payload.quality_score,
        agreement_count=payload.agreement_count,
        spot_price=payload.spot_price,
        straddle_state=payload.straddle_state,
        key_takeaway=payload.key_takeaway,
    )
    if not logged and skip_reason:
        return {"status": "ok", "logged": False, "reason": skip_reason}
    return {"status": "ok", "logged": logged}


# ============================================================
# SIGNAL DECISION LOGGER (JSONL)
# ============================================================

_signal_log_lock = threading.Lock()
MAX_SIGNAL_LOG_BYTES = 128 * 1024  # 128 KiB per event


class SignalDecisionLogRequest(BaseModel):
    timestamp: float | None = None
    spot: float | None = None
    atmStrike: float | None = None
    dataFreshness: dict
    sniperDecision: dict
    signalPersistence: dict
    straddle: dict
    dualVwap: dict | None = None
    orb: dict | None = None
    executionPlan: dict | None = None
    swingStructure: dict | None = None
    gates: dict | None = None


def _append_signal_decision_jsonl(record: dict) -> str:
    now_ist = datetime.now(tz=IST)
    day_dir = _LOGS_ROOT / now_ist.date().isoformat()
    day_dir.mkdir(parents=True, exist_ok=True)
    log_path = day_dir / "signal_decisions.jsonl"
    record.setdefault("timestamp", now_ist.timestamp())
    record["timestamp_ist"] = now_ist.isoformat(timespec="milliseconds")
    line = json.dumps(record, separators=(",", ":")) + "\n"
    with _signal_log_lock:
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write(line)
    return str(log_path)


@app.post("/api/signal-log")
async def append_signal_log(payload: SignalDecisionLogRequest):
    """
    Append a single frontend signal-decision event to
    backend/logs/<YYYY-MM-DD>/signal_decisions.jsonl.
    """
    record = payload.model_dump()
    encoded_size = len(json.dumps(record, separators=(",", ":")).encode("utf-8"))
    if encoded_size > MAX_SIGNAL_LOG_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Signal log payload too large ({encoded_size} bytes > {MAX_SIGNAL_LOG_BYTES} bytes).",
        )
    await asyncio.to_thread(_append_signal_decision_jsonl, record)
    return {"status": "ok"}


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

    await ws.accept()

    # Send full intraday spotHistory once on initial client connect;
    # subsequent 1.0s snapshots send only the trailing 120 samples.
    try:
        if engine.token_states or engine.spot_history:
            initial_payload = await asyncio.to_thread(
                engine._build_snapshot_payload,
                full_history=True,
            )
            await asyncio.wait_for(
                ws.send_json(initial_payload),
                timeout=SEND_TIMEOUT_SECONDS,
            )
    except Exception:
        return

    await manager.register(ws)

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