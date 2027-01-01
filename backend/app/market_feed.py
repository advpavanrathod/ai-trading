from __future__ import annotations

import asyncio
import csv
import json
import logging
import math
import os
import tempfile
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from dataclasses import dataclass, field
from datetime import datetime, time as dt_time, timedelta
from pathlib import Path
from typing import Any

from SmartApi.smartWebSocketV2 import SmartWebSocketV2

from .auth import login
from .config import settings
from .market_session import IST, LIVE_START, is_market_closed, is_market_live
from .oi_event_engine import detect_oi_event
from .instruments import (
    get_atm_strike,
    get_current_nifty_price,
    get_target_strikes,
    load_nifty_option_tokens,
)
from .websocket_manager import manager
from .data_readiness import (
    DataReadinessResult,
    calculate_data_readiness,
)
from .signal_engine import (
    SignalEngineConfig,
    calculate_contract_oi_metrics,
    calculate_relative_volume,
    compute_strike_key_takeaway,
    evaluate_market_signal,
)

logger = logging.getLogger("oi_app.feed")

SESSION_CACHE_PATH = Path(__file__).resolve().parent.parent / "data" / "oi_session_cache.json"
TRADE_JOURNAL_PATH = Path(__file__).resolve().parent.parent / "data" / "trade_journal.csv"
TRADE_JOURNAL_COLUMNS = [
    "timestamp_ist",
    "date_ist",
    "spot_price",
    "direction",
    "symbol",
    "moneyness",
    "entry_price",
    "stop_loss",
    "target_1",
    "target_2",
    "adx",
    "rvol",
    "quality_score",
    "agreement_count",
    "straddle_state",
    "key_takeaway",
]
CACHE_SAVE_INTERVAL_SECONDS = 30.0
TRADE_JOURNAL_DEDUP_SECONDS = 300.0
TRADE_JOURNAL_DIRECTION_COOLDOWN_SECONDS = 90.0
_journal_lock = threading.Lock()
CONTRACT_CACHE_WINDOW_SECONDS = 1500.0  # 25 minutes
BACKFILL_CALL_TIMEOUT_SECONDS = 2.5
BACKFILL_CALL_DELAY_SECONDS = 0.85
BACKFILL_MAX_WORKERS = 4
BACKFILL_MAX_CONSECUTIVE_TIMEOUTS = 2
BACKFILL_MAX_CONSECUTIVE_RATE_LIMITS = 2
BACKFILL_FRESH_SKIP_SECONDS = 180.0
BACKFILL_RATE_LIMIT_MAX_RETRIES = 1
BACKFILL_RATE_LIMIT_BACKOFF_SECONDS = (2.5,)
FIVE_MIN_MIN_PRICE_CHANGE = 0.25
FIVE_MIN_MIN_OI_CHANGE = 1.0


def _is_rate_limit_error(exc: Exception) -> bool:
    return "exceeding access rate" in str(exc).lower()


def _parse_iso_ts_ist(raw: Any) -> float:
    if raw is None or not str(raw).strip():
        return 0.0
    try:
        dt = datetime.fromisoformat(str(raw).strip())
    except (ValueError, TypeError):
        return 0.0
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=IST)
    return dt.timestamp()


def _parse_optional_float(val: Any) -> float | None:
    if val is None or val == "":
        return None
    try:
        num = float(val)
        return num if math.isfinite(num) else None
    except (TypeError, ValueError):
        return None


def _ensure_trade_journal_schema(target: Path) -> bool:
    """
    Ensure an existing trade_journal.csv header matches TRADE_JOURNAL_COLUMNS.
    If the header differs (e.g. legacy 14-column file before quality_score and
    agreement_count were added), atomically rewrite the file with the updated
    header while preserving existing values mapped by column name.
    Caller must hold _journal_lock.
    Returns True if the file was migrated.
    """
    if not target.exists() or target.stat().st_size == 0:
        return False

    with target.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        existing_fields = reader.fieldnames or []
        if list(existing_fields) == TRADE_JOURNAL_COLUMNS:
            return False
        existing_rows = list(reader)

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            newline="",
            dir=target.parent,
            prefix=f".{target.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp_file:
            tmp_path = Path(tmp_file.name)
            writer = csv.DictWriter(tmp_file, fieldnames=TRADE_JOURNAL_COLUMNS)
            writer.writeheader()
            for row in existing_rows:
                migrated_row = {col: (row.get(col) if row.get(col) is not None else "") for col in TRADE_JOURNAL_COLUMNS}
                writer.writerow(migrated_row)
            tmp_file.flush()
            os.fsync(tmp_file.fileno())
        os.replace(tmp_path, target)
        tmp_path = None
        logger.info(
            "Migrated %s header from %d columns to %d columns (%d rows preserved).",
            target,
            len(existing_fields),
            len(TRADE_JOURNAL_COLUMNS),
            len(existing_rows),
        )
        return True
    finally:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def read_today_trade_journal(
    journal_path: Path | str = TRADE_JOURNAL_PATH,
    target_date: str | None = None,
) -> dict[str, Any]:
    """
    Read today's (IST) logged SNIPER READY signals from trade_journal.csv.
    """
    today_ist = target_date or datetime.now(tz=IST).date().isoformat()
    target = Path(journal_path)
    if not target.exists():
        return {"date": today_ist, "count": 0, "entries": []}

    entries: list[dict[str, Any]] = []
    try:
        with _journal_lock:
            with target.open("r", encoding="utf-8", newline="") as handle:
                reader = csv.DictReader(handle)
                for row in reader:
                    row_date = (row.get("date_ist") or "").strip()
                    ts_ist = (row.get("timestamp_ist") or "").strip()
                    if row_date != today_ist and not ts_ist.startswith(today_ist):
                        continue
                    raw_score = _parse_optional_float(row.get("quality_score"))
                    raw_agreement = _parse_optional_float(row.get("agreement_count"))
                    entries.append(
                        {
                            "timestamp_ist": ts_ist,
                            "date_ist": row_date or today_ist,
                            "spot_price": _parse_optional_float(row.get("spot_price")),
                            "direction": (row.get("direction") or "").strip(),
                            "symbol": (row.get("symbol") or "").strip(),
                            "moneyness": (row.get("moneyness") or "").strip(),
                            "entry_price": _parse_optional_float(row.get("entry_price")),
                            "stop_loss": _parse_optional_float(row.get("stop_loss")),
                            "target_1": _parse_optional_float(row.get("target_1")),
                            "target_2": _parse_optional_float(row.get("target_2")),
                            "adx": _parse_optional_float(row.get("adx")),
                            "rvol": _parse_optional_float(row.get("rvol")),
                            "quality_score": raw_score,
                            "agreement_count": int(raw_agreement) if raw_agreement is not None else None,
                            "straddle_state": (row.get("straddle_state") or "").strip(),
                            "key_takeaway": (row.get("key_takeaway") or "").strip(),
                        }
                    )
    except Exception as exc:
        logger.warning("Failed to read trade journal CSV: %s", exc)

    return {"date": today_ist, "count": len(entries), "entries": entries}


# ============================================================
# OI FIELD COMPATIBILITY
# ============================================================

_OI_KEYS = (
    "opnInterest",
    "openInterest",
    "oi",
)


def _extract_oi(row: dict):
    for key in _OI_KEYS:
        if key in row and row[key] is not None:
            try:
                return float(row[key])
            except (TypeError, ValueError):
                return None

    return None


def _extract_ltp(row: dict):
    if "ltp" in row and row["ltp"] is not None:
        try:
            return float(row["ltp"])
        except (TypeError, ValueError):
            return None

    return None


def _extract_volume(row: dict):
    volume_keys = (
        "tradeVolume",
        "tradedVolume",
        "volumeTraded",
        "volume",
        "trade_volume",
        "traded_volume",
    )

    for key in volume_keys:
        if key in row and row[key] is not None:
            try:
                return float(row[key])
            except (TypeError, ValueError):
                return None

    return None


def _extract_exch_feed_time(row: dict, fallback_ts: float) -> float:
    raw = row.get("exchFeedTime")
    if raw is None or raw == "":
        return fallback_ts
    try:
        dt = datetime.strptime(str(raw).strip(), "%d-%b-%Y %H:%M:%S")
        dt = dt.replace(tzinfo=IST)
        ts = dt.timestamp()
        return ts if math.isfinite(ts) and ts > 0.0 else fallback_ts
    except (TypeError, ValueError):
        return fallback_ts


# ============================================================
# SNAPSHOT
# ============================================================

@dataclass
class Snapshot:
    ts: float
    ltp: float
    oi: float
    volume: float


# ============================================================
# NIFTY SPOT SNAPSHOT
# ============================================================

@dataclass
class SpotSnapshot:
    ts: float
    price: float


# ============================================================
# ATM STRADDLE SNAPSHOT
# ============================================================

@dataclass
class StraddleSnapshot:
    ts: float
    atm_strike: float
    combined_premium: float
    ce_ltp: float
    pe_ltp: float


# ============================================================
# TOKEN STATE
# ============================================================

@dataclass
class TokenState:
    strike: float
    option_type: str
    token: str

    history: deque = field(
        default_factory=deque
    )

    day_open_oi: float | None = None
    day_open_oi_ts: float | None = None
    day_open_date: str | None = None
    peak_day_oi: float | None = None
    last_ws_tick_ts: float = 0.0
    first_drop_ts: float = 0.0
    last_volume_source: str = ""
    last_vol_warn_ts: float = 0.0
    last_ts_lag_warn_ts: float = 0.0
    rest_backward_vol_count: int = 0
    rest_backward_last_vol: float | None = None

    def record_day_open_oi(
        self,
        snap: Snapshot,
        contract_history_map: dict[tuple[float, str], deque] | None = None,
        *,
        allow_earlier_overwrite: bool = False,
    ) -> bool:
        if snap.oi is None or snap.oi < 0:
            return False
        ist_dt = datetime.fromtimestamp(snap.ts, tz=IST)
        ist_date = ist_dt.date().isoformat()
        if ist_dt.time() < LIVE_START:
            return False
        locked_open = False
        if self.day_open_date != ist_date:
            self.day_open_date = ist_date
            self.day_open_oi = snap.oi
            self.day_open_oi_ts = snap.ts
            self.peak_day_oi = snap.oi
            locked_open = True
        else:
            if self.day_open_oi is None:
                self.day_open_oi = snap.oi
                self.day_open_oi_ts = snap.ts
                locked_open = True
            elif allow_earlier_overwrite and (
                self.day_open_oi_ts is not None and snap.ts < self.day_open_oi_ts
            ):
                self.day_open_oi = snap.oi
                self.day_open_oi_ts = snap.ts
                locked_open = True
            if self.peak_day_oi is None or snap.oi > self.peak_day_oi:
                self.peak_day_oi = snap.oi
        if locked_open and contract_history_map is not None:
            key = (self.strike, self.option_type)
            if not contract_history_map.get(key):
                contract_history_map[key] = deque([snap])
        return locked_open

    def add(
        self,
        snap: Snapshot,
        retention_seconds: int,
    ):
        self.history.append(snap)
        self.record_day_open_oi(snap)

        cutoff = (
            snap.ts
            - retention_seconds
        )

        while (
            self.history
            and self.history[0].ts < cutoff
        ):
            self.history.popleft()

    def get_day_delta_oi(self) -> float | None:
        if not self.history or self.day_open_oi is None:
            return None
        return round(self.history[-1].oi - self.day_open_oi, 2)

    def get_delta_oi_15m(self, window_seconds: float = 900.0) -> float | None:
        if len(self.history) < 2:
            return None
        latest = self.history[-1]
        effective_window = max(60.0, window_seconds - 60.0)
        prior = self.snapshot_before(effective_window)
        if prior is None or prior is latest:
            return None
        latest_dt = datetime.fromtimestamp(latest.ts, tz=IST)
        if latest_dt.time() >= LIVE_START:
            prior_dt = datetime.fromtimestamp(prior.ts, tz=IST)
            if prior_dt.date() != latest_dt.date() or prior_dt.time() < LIVE_START:
                return None
        return round(latest.oi - prior.oi, 2)

    def snapshot_before(
        self,
        seconds_ago: float,
    ):
        if not self.history:
            return None

        target = (
            self.history[-1].ts
            - seconds_ago
        )

        best = None

        for snap in self.history:
            if snap.ts <= target:
                best = snap
            else:
                break

        return best


# ============================================================
# ROLLING VWAP
# ============================================================

def _rolling_option_vwap(
    history: deque,
    window_seconds: int,
):
    if len(history) < 2:
        return None

    cutoff = (
        history[-1].ts
        - window_seconds
    )

    weighted_price = 0.0
    traded_volume = 0.0

    previous = history[0]

    for current in list(history)[1:]:

        if current.ts > cutoff:

            volume_delta = (
                current.volume
                - previous.volume
            )

            if volume_delta > 0:

                weighted_price += (
                    current.ltp
                    * volume_delta
                )

                traded_volume += (
                    volume_delta
                )

        previous = current

    if traded_volume <= 0:
        return None

    return round(
        weighted_price
        / traded_volume,
        2,
    )


# ============================================================
# SIGNAL CLASSIFICATION
# ============================================================

def _classify(
    price_change: float,
    oi_change: float,
    min_price_change: float = 0.0,
    min_oi_change: float = 0.0,
) -> str:

    if (
        (min_price_change > 0.0 and abs(price_change) < min_price_change)
        or (min_oi_change > 0.0 and abs(oi_change) <= min_oi_change)
    ):
        return "NEUTRAL"

    if (
        price_change > 0
        and oi_change > 0
    ):
        return "LONG_BUILDUP"

    if (
        price_change < 0
        and oi_change > 0
    ):
        return "SHORT_BUILDUP"

    if (
        price_change > 0
        and oi_change < 0
    ):
        return "SHORT_COVERING"

    if (
        price_change < 0
        and oi_change < 0
    ):
        return "LONG_UNWINDING"

    return "NEUTRAL"


# ============================================================
# WINDOW SIGNAL
# ============================================================

def _window_signal(
    state: TokenState,
    seconds_ago: float,
):

    if not state.history:
        return {
            "oiChange": None,
            "priceChange": None,
            "signal": "PENDING",
        }

    latest = state.history[-1]

    prior = state.snapshot_before(
        seconds_ago
    )

    if (
        prior is None
        or prior is latest
    ):
        return {
            "oiChange": None,
            "priceChange": None,
            "signal": "PENDING",
        }

    price_change = round(
        latest.ltp
        - prior.ltp,
        2,
    )

    oi_change = (
        latest.oi
        - prior.oi
    )

    # Avoid false 5M ΔOI = 0 between exchange OI broadcast intervals:
    # keep price_change strictly anchored to the 300s snapshot, and if oi_change == 0
    # scan backward up to 480s (8 minutes) for the most recent snapshot with oi != latest.oi.
    if (
        seconds_ago >= 300.0
        and oi_change == 0.0
        and len(state.history) >= 2
    ):
        latest_dt = datetime.fromtimestamp(latest.ts, tz=IST)
        fallback_cutoff = latest.ts - 480.0
        for candidate in reversed(state.history):
            if candidate is latest:
                continue
            if candidate.ts < fallback_cutoff:
                break
            if candidate.ts > prior.ts:
                continue
            if latest_dt.time() >= LIVE_START:
                cand_dt = datetime.fromtimestamp(candidate.ts, tz=IST)
                if cand_dt.date() != latest_dt.date() or cand_dt.time() < LIVE_START:
                    break
            if candidate.oi != latest.oi:
                oi_change = latest.oi - candidate.oi
                break

    is_five_min = seconds_ago >= 300.0
    return {
        "oiChange": oi_change,
        "priceChange": price_change,
        "signal": _classify(
            price_change,
            oi_change,
            min_price_change=FIVE_MIN_MIN_PRICE_CHANGE if is_five_min else 0.0,
            min_oi_change=FIVE_MIN_MIN_OI_CHANGE if is_five_min else 0.0,
        ),
    }


# ============================================================
# OI FEED ENGINE
# ============================================================

class OiFeedEngine:

    def __init__(self):

        self.smart_api = None

        self.strikes_map: dict = {}

        self.token_states: dict[
            str,
            TokenState
        ] = {}

        self.data_readiness_result: (
            DataReadinessResult
        ) = calculate_data_readiness([])

        self.current_atm = None

        # ----------------------------------------------------
        # LIVE NIFTY SPOT
        # ----------------------------------------------------

        self.current_spot = None
        self.last_spot_tick_ts = 0.0
        self.spot_prev_close: float | None = None

        self.spot_history: deque = deque()

        # ----------------------------------------------------
        # INTRADAY OI & STRADDLE CACHES
        # ----------------------------------------------------

        self.day_open_oi_map: dict[tuple[float, str], tuple[str, float]] = {}

        self.peak_day_oi_map: dict[tuple[float, str], tuple[str, float]] = {}

        self.contract_history_map: dict[tuple[float, str], deque] = {}

        self.straddle_history: deque = deque()

        self.orb_date: str | None = None
        self.orb_high: float | None = None
        self.orb_low: float | None = None

        self.last_cache_save_ts = 0.0
        self._cache_save_lock = threading.Lock()

        self._prev_sniper_ready: bool = False  # retained for test_snapshot_journal_requires_score_at_least_75
        self._last_logged_signal_key: tuple[str, str] | None = None
        self._last_logged_signal_ts: float = 0.0
        self._last_logged_direction_ts: dict[str, float] = {}
        self.last_journal_skip_reason: str | None = None

        # ----------------------------------------------------
        # LOGIN
        # ----------------------------------------------------

        self.last_login_ts = 0.0
        self._next_login_retry_ts = 0.0

        # ----------------------------------------------------
        # ATM RECOMPUTE
        # ----------------------------------------------------

        self.last_strike_recompute_ts = 0.0

        # ----------------------------------------------------
        # STOP
        # ----------------------------------------------------

        self._stop = asyncio.Event()

        self._state_lock = threading.RLock()

        # ----------------------------------------------------
        # SMART WEBSOCKET
        # ----------------------------------------------------

        self.websocket = None

        self.websocket_connected = False

        self.websocket_subscribed_tokens = set()

        self.websocket_loop = None
        self._ws_thread: threading.Thread | None = None
        self._run_task: asyncio.Task | None = None
        self._backfill_task: asyncio.Task | None = None
        self._token_backfill_tasks: set[asyncio.Task] = set()
        self._backfill_in_flight_tokens: set[str] = set()
        self._strikes_load_task: asyncio.Task | None = None
        self._next_strikes_load_ts: float = 0.0
        self._ws_generation: int = 0
        self._ws_reconnect_backoff = 10.0
        self._ws_lag_reconnect_backoff = 10.0
        self._next_ws_reconnect_ts = 0.0
        self._ws_lag_started_mono = 0.0
        self._last_spot_ts_lag_warn_ts = 0.0
        self._last_fresh_ws_mono = 0.0
        self._ws_fresh_since_mono = 0.0
        self._last_ws_open_mono = 0.0
        self._last_spot_resubscribe_mono = 0.0

        # ----------------------------------------------------
        # DIAGNOSTICS
        # ----------------------------------------------------

        self.websocket_tick_count = 0

        self.nifty_tick_count = 0

        self.option_tick_count = 0
        self.last_ws_option_tick_ts = 0.0
        self._last_stale_token_warn_ts: dict[str, float] = {}

        # ----------------------------------------------------
        # BROADCAST COALESCING
        # - Full snapshot: 1.0s minimum interval (slim spotHistory)
        # - Fast tick delta: 40ms minimum interval (instant on Spot change)
        # ----------------------------------------------------

        self._BROADCAST_MIN_INTERVAL_SECONDS = 1.0
        self._last_broadcast_ts = 0.0
        self._broadcast_timer: threading.Timer | None = None
        self._broadcast_lock = threading.Lock()

        self._FAST_TICK_INTERVAL_SECONDS = 0.04
        self._last_fast_tick_ts = 0.0
        self._fast_tick_timer: threading.Timer | None = None
        self._fast_tick_lock = threading.Lock()


    # ========================================================
    # DATA READINESS
    # ========================================================

    def _update_data_readiness(self):

        self.data_readiness_result = (
            calculate_data_readiness(
                self.token_states.values()
            )
        )

        return self.data_readiness_result


    # ========================================================
    # NIFTY SPOT HISTORY & ORB (09:15-09:30 IST)
    # ========================================================

    def _record_orb_spot(
        self,
        timestamp: float,
        price: float,
    ) -> None:
        if not math.isfinite(timestamp) or not math.isfinite(price) or price <= 0.0:
            return
        ist_dt = datetime.fromtimestamp(timestamp, tz=IST)
        ist_time = ist_dt.time()
        orb_end = LIVE_START.replace(minute=30)
        if not (LIVE_START <= ist_time <= orb_end):
            return
        today_str = ist_dt.date().isoformat()
        if self.orb_date != today_str:
            self.orb_date = today_str
            self.orb_high = round(float(price), 2)
            self.orb_low = round(float(price), 2)
        else:
            p = round(float(price), 2)
            self.orb_high = p if self.orb_high is None else round(max(self.orb_high, p), 2)
            self.orb_low = p if self.orb_low is None else round(min(self.orb_low, p), 2)

    def _add_spot_history(
        self,
        timestamp: float,
        price: float,
    ):
        if not math.isfinite(timestamp) or not math.isfinite(price) or price <= 0.0:
            return

        if self.spot_history and timestamp < self.spot_history[-1].ts:
            timestamp = self.spot_history[-1].ts

        self._record_orb_spot(timestamp, price)

        logger.debug(
            "SPOT HISTORY APPEND | timestamp=%s | price=%s | history_before=%d",
            timestamp,
            price,
            len(self.spot_history),
        )

        self.spot_history.append(
            SpotSnapshot(
                ts=timestamp,
                price=price,
            )
        )

        cutoff = (
            timestamp
            - settings.HISTORY_RETENTION_SECONDS
        )

        while (
            self.spot_history
            and self.spot_history[0].ts < cutoff
        ):
            self.spot_history.popleft()


    def _record_option_snapshot(
        self,
        state: TokenState,
        snap: Snapshot,
        source: str = "unknown",
    ) -> bool:
        effective_source = source
        if state.history:
            latest = state.history[-1]
            now_mono = time.monotonic()
            if snap.ts < latest.ts:
                if state.first_drop_ts <= 0.0:
                    state.first_drop_ts = now_mono
                if (now_mono - state.first_drop_ts) < 30.0:
                    logger.debug(
                        "Dropping out-of-order snapshot for %s %s (source=%s): ts=%.2f < latest_ts=%.2f",
                        state.strike,
                        state.option_type,
                        source,
                        snap.ts,
                        latest.ts,
                    )
                    return False
                logger.warning(
                    "Recovering frozen token %s %s (source=%s) after %.1fs of out-of-order timestamps "
                    "(new_ts=%.2f, old_latest_ts=%.2f).",
                    state.strike,
                    state.option_type,
                    source,
                    now_mono - state.first_drop_ts,
                    snap.ts,
                    latest.ts,
                )
                state.history.clear()
                state.first_drop_ts = 0.0
                state.rest_backward_vol_count = 0
                state.rest_backward_last_vol = None
            else:
                snap_dt = datetime.fromtimestamp(snap.ts, tz=IST)
                latest_dt = datetime.fromtimestamp(latest.ts, tz=IST)
                if snap_dt.date() > latest_dt.date():
                    logger.info(
                        "Resetting prior-day history for %s %s on new trading day (prev=%s, new=%s).",
                        state.strike,
                        state.option_type,
                        latest_dt.date().isoformat(),
                        snap_dt.date().isoformat(),
                    )
                    state.history.clear()
                    state.first_drop_ts = 0.0
                    state.rest_backward_vol_count = 0
                    state.rest_backward_last_vol = None
                elif (
                    latest_dt.date() == snap_dt.date()
                    and latest_dt.time() < LIVE_START
                    and snap_dt.time() >= LIVE_START
                ):
                    logger.info(
                        "Resetting pre-09:15 cached history for %s %s on first live tick (ts=%.2f, vol=%.0f).",
                        state.strike,
                        state.option_type,
                        snap.ts,
                        snap.volume,
                    )
                    state.history.clear()
                    state.first_drop_ts = 0.0
                    state.rest_backward_vol_count = 0
                    state.rest_backward_last_vol = None
                elif (
                    snap_dt.date() == latest_dt.date()
                    and latest.volume > 0.0
                    and snap.volume < latest.volume * 0.99
                ):
                    if source == "ws" and state.last_volume_source == "rest":
                        if (now_mono - state.last_vol_warn_ts) >= 60.0:
                            state.last_vol_warn_ts = now_mono
                            logger.warning(
                                "Clamping backward WS volume for %s %s (source=%s): "
                                "ws_vol=%.0f < 0.99 * rest_latest=%.0f (clamped to %.0f; ts=%.2f, latest_ts=%.2f)",
                                state.strike,
                                state.option_type,
                                source,
                                snap.volume,
                                latest.volume,
                                latest.volume,
                                snap.ts,
                                latest.ts,
                            )
                        snap = Snapshot(
                            ts=snap.ts,
                            ltp=snap.ltp,
                            oi=snap.oi,
                            volume=latest.volume,
                        )
                        effective_source = "rest"
                    elif source == "rest":
                        if (
                            state.rest_backward_last_vol is not None
                            and snap.volume >= state.rest_backward_last_vol
                        ):
                            state.rest_backward_vol_count += 1
                        else:
                            state.rest_backward_vol_count = 1
                        state.rest_backward_last_vol = snap.volume
                        if state.rest_backward_vol_count >= 3:
                            logger.warning(
                                "Re-anchoring backward REST volume for %s %s after %d consecutive REST polls "
                                "(new_vol=%.0f, old_latest=%.0f, ts=%.2f, latest_ts=%.2f).",
                                state.strike,
                                state.option_type,
                                state.rest_backward_vol_count,
                                snap.volume,
                                latest.volume,
                                snap.ts,
                                latest.ts,
                            )
                            state.rest_backward_vol_count = 0
                            state.rest_backward_last_vol = None
                            state.first_drop_ts = 0.0
                        else:
                            if state.first_drop_ts <= 0.0:
                                state.first_drop_ts = now_mono
                            logger.debug(
                                "Dropping backward-volume snapshot for %s %s (source=%s, count=%d/3): "
                                "vol=%.0f < 0.99 * latest=%.0f (ts=%.2f, latest_ts=%.2f)",
                                state.strike,
                                state.option_type,
                                source,
                                state.rest_backward_vol_count,
                                snap.volume,
                                latest.volume,
                                snap.ts,
                                latest.ts,
                            )
                            return False
                    else:
                        if state.first_drop_ts <= 0.0:
                            state.first_drop_ts = now_mono
                        if (now_mono - state.first_drop_ts) < 30.0:
                            logger.warning(
                                "Dropping backward-volume snapshot for %s %s (source=%s): "
                                "vol=%.0f < 0.99 * latest=%.0f (ts=%.2f, latest_ts=%.2f)",
                                state.strike,
                                state.option_type,
                                source,
                                snap.volume,
                                latest.volume,
                                snap.ts,
                                latest.ts,
                            )
                            return False
                        logger.warning(
                            "Clamping persistent backward volume for %s %s (source=%s) after %.1fs "
                            "without clearing history (new_vol=%.0f, clamped_to=%.0f).",
                            state.strike,
                            state.option_type,
                            source,
                            now_mono - state.first_drop_ts,
                            snap.volume,
                            latest.volume,
                        )
                        snap = Snapshot(
                            ts=snap.ts,
                            ltp=snap.ltp,
                            oi=snap.oi,
                            volume=latest.volume,
                        )
                        state.first_drop_ts = 0.0
                elif source == "rest":
                    state.rest_backward_vol_count = 0
                    state.rest_backward_last_vol = None
        state.first_drop_ts = 0.0
        state.last_volume_source = effective_source
        state.add(
            snap,
            settings.HISTORY_RETENTION_SECONDS,
        )
        key = (state.strike, state.option_type)
        self.contract_history_map[key] = state.history
        if state.day_open_oi is not None and state.day_open_date is not None:
            self.day_open_oi_map[key] = (
                state.day_open_date,
                state.day_open_oi,
            )
        if state.peak_day_oi is not None and state.day_open_date is not None:
            self.peak_day_oi_map[key] = (
                state.day_open_date,
                state.peak_day_oi,
            )
        return True

    def _record_straddle_snapshot(
        self,
        timestamp: float,
        atm_strike: float | None,
        ce_ltp: float | None,
        pe_ltp: float | None,
    ):
        if (
            atm_strike is None
            or ce_ltp is None
            or pe_ltp is None
            or ce_ltp <= 0.0
            or pe_ltp <= 0.0
        ):
            return

        combined = round(ce_ltp + pe_ltp, 2)
        if self.straddle_history:
            last = self.straddle_history[-1]
            if timestamp < last.ts:
                logger.debug(
                    "Dropping out-of-order straddle snapshot: ts=%.2f < last_ts=%.2f",
                    timestamp,
                    last.ts,
                )
                return
            if (
                last.atm_strike == atm_strike
                and abs(timestamp - last.ts) < 1.0
                and last.combined_premium == combined
            ):
                return

        self.straddle_history.append(
            StraddleSnapshot(
                ts=timestamp,
                atm_strike=atm_strike,
                combined_premium=combined,
                ce_ltp=ce_ltp,
                pe_ltp=pe_ltp,
            )
        )

        cutoff = timestamp - settings.HISTORY_RETENTION_SECONDS
        while self.straddle_history and self.straddle_history[0].ts < cutoff:
            self.straddle_history.popleft()

    def _save_session_cache(self, cache_path: Path | str = SESSION_CACHE_PATH) -> None:
        """
        Persist day_open_oi_map, trailing 25m contract_history_map, and straddle_history
        to a lightweight JSON file keyed by today's IST date.
        """
        try:
            target = Path(cache_path)
            target.parent.mkdir(parents=True, exist_ok=True)
            now_ts = time.time()
            today_ist = datetime.fromtimestamp(now_ts, tz=IST).date().isoformat()
            cutoff_25m = now_ts - CONTRACT_CACHE_WINDOW_SECONDS

            # Snapshot token histories safely from both contract_history_map and active token_states
            with self._state_lock:
                merged_histories: dict[tuple[float, str], list[Snapshot]] = {}
                for key, hist in list(self.contract_history_map.items()):
                    merged_histories[key] = list(hist)
                for state in list(self.token_states.values()):
                    if state.history:
                        merged_histories[(state.strike, state.option_type)] = list(state.history)
                    if state.day_open_oi is not None and state.day_open_date == today_ist:
                        self.day_open_oi_map[(state.strike, state.option_type)] = (
                            state.day_open_date,
                            state.day_open_oi,
                        )
                    if state.peak_day_oi is not None and state.day_open_date == today_ist:
                        self.peak_day_oi_map[(state.strike, state.option_type)] = (
                            state.day_open_date,
                            state.peak_day_oi,
                        )
                day_open_items = list(self.day_open_oi_map.items())
                peak_day_items = list(self.peak_day_oi_map.items())
                straddle_snapshot_list = list(self.straddle_history)
                spot_snapshot_list = list(self.spot_history)
                spot_prev_close_snap = self.spot_prev_close
                orb_date_snap = self.orb_date
                orb_high_snap = self.orb_high
                orb_low_snap = self.orb_low

            now_ist_dt = datetime.fromtimestamp(now_ts, tz=IST)
            is_after_live_open = now_ist_dt.time() >= LIVE_START

            day_open_serialized: dict[str, dict[str, Any]] = {}
            if is_after_live_open:
                for (strike, opt_type), (d_str, oi_val) in day_open_items:
                    if d_str == today_ist and math.isfinite(oi_val):
                        day_open_serialized[f"{strike}|{opt_type}"] = {
                            "date": d_str,
                            "oi": float(oi_val),
                        }

            peak_day_serialized: dict[str, dict[str, Any]] = {}
            if is_after_live_open:
                for (strike, opt_type), (d_str, peak_val) in peak_day_items:
                    if d_str == today_ist and math.isfinite(peak_val):
                        peak_day_serialized[f"{strike}|{opt_type}"] = {
                            "date": d_str,
                            "oi": float(peak_val),
                        }

            contract_hist_serialized: dict[str, list[dict[str, float]]] = {}
            for (strike, opt_type), snaps in merged_histories.items():
                recent = [
                    {
                        "ts": float(s.ts),
                        "ltp": float(s.ltp),
                        "oi": float(s.oi),
                        "volume": float(s.volume),
                    }
                    for s in snaps
                    if s.ts >= cutoff_25m
                    and math.isfinite(s.ts)
                    and math.isfinite(s.ltp)
                    and math.isfinite(s.oi)
                    and math.isfinite(s.volume)
                    and datetime.fromtimestamp(s.ts, tz=IST).time() >= LIVE_START
                ]
                if recent:
                    contract_hist_serialized[f"{strike}|{opt_type}"] = recent

            straddle_serialized = [
                {
                    "ts": float(s.ts),
                    "atm_strike": float(s.atm_strike),
                    "combined_premium": float(s.combined_premium),
                    "ce_ltp": float(s.ce_ltp),
                    "pe_ltp": float(s.pe_ltp),
                }
                for s in straddle_snapshot_list
                if s.ts >= cutoff_25m
                and math.isfinite(s.ts)
                and math.isfinite(s.combined_premium)
                and datetime.fromtimestamp(s.ts, tz=IST).time() >= LIVE_START
            ]

            cutoff_spot_120m = now_ts - 7200.0
            spot_serialized = [
                {
                    "ts": float(s.ts),
                    "price": float(s.price),
                }
                for s in spot_snapshot_list
                if s.ts >= cutoff_spot_120m
                and math.isfinite(s.ts)
                and math.isfinite(s.price)
                and s.price > 0.0
                and datetime.fromtimestamp(s.ts, tz=IST).date().isoformat() == today_ist
                and datetime.fromtimestamp(s.ts, tz=IST).time() >= LIVE_START
            ]

            payload = {
                "date": today_ist,
                "saved_at": now_ts,
                "day_open_oi_map": day_open_serialized,
                "peak_day_oi_map": peak_day_serialized,
                "contract_history_map": contract_hist_serialized,
                "straddle_history": straddle_serialized,
                "spot_history": spot_serialized,
                "spot_prev_close": spot_prev_close_snap,
                "orb": {
                    "date": orb_date_snap,
                    "high": orb_high_snap,
                    "low": orb_low_snap,
                },
            }

            tmp_path: Path | None = None
            with self._cache_save_lock:
                try:
                    with tempfile.NamedTemporaryFile(
                        mode="w",
                        encoding="utf-8",
                        dir=target.parent,
                        prefix=f".{target.name}.",
                        suffix=".tmp",
                        delete=False,
                    ) as tmp_file:
                        tmp_path = Path(tmp_file.name)
                        json.dump(payload, tmp_file)
                        tmp_file.flush()
                        os.fsync(tmp_file.fileno())
                    os.replace(tmp_path, target)
                    tmp_path = None
                finally:
                    if tmp_path is not None and tmp_path.exists():
                        try:
                            tmp_path.unlink()
                        except OSError:
                            pass
            logger.debug(
                "Saved OI session cache: date=%s open_keys=%d hist_keys=%d straddle=%d",
                today_ist,
                len(day_open_serialized),
                len(contract_hist_serialized),
                len(straddle_serialized),
            )
        except Exception as exc:
            logger.warning("Failed to save OI session cache: %s", exc)

    def _load_session_cache(self, cache_path: Path | str = SESSION_CACHE_PATH) -> bool:
        """
        Restore today's day_open_oi_map, contract_history_map, and straddle_history
        from JSON cache if the saved date matches today's IST date.
        """
        try:
            target = Path(cache_path)
            if target.parent.exists():
                for orphan in target.parent.glob(f".{target.name}.*.tmp"):
                    try:
                        orphan.unlink()
                        logger.info("Removed orphaned session cache temp file: %s", orphan.name)
                    except OSError as exc:
                        logger.debug("Could not remove orphaned temp file %s: %s", orphan.name, exc)
            if not target.exists():
                return False

            raw = json.loads(target.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return False

            now_ts = time.time()
            today_ist = datetime.fromtimestamp(now_ts, tz=IST).date().isoformat()
            if raw.get("date") != today_ist:
                logger.info(
                    "Ignoring stale OI session cache for date=%s (today=%s).",
                    raw.get("date"),
                    today_ist,
                )
                return False

            cutoff = now_ts - settings.HISTORY_RETENTION_SECONDS

            saved_at = _parse_optional_float(raw.get("saved_at"))
            saved_before_open = (
                saved_at is not None
                and datetime.fromtimestamp(saved_at, tz=IST).time() < LIVE_START
            )

            loaded_open = 0
            if not saved_before_open:
                for key_str, entry in (raw.get("day_open_oi_map") or {}).items():
                    if not isinstance(entry, dict) or "|" not in key_str:
                        continue
                    strike_s, opt_type = key_str.split("|", 1)
                    d_str = entry.get("date")
                    oi_val = entry.get("oi")
                    if d_str != today_ist or oi_val is None:
                        continue
                    self.day_open_oi_map[(float(strike_s), opt_type)] = (d_str, float(oi_val))
                    loaded_open += 1

                for key_str, entry in (raw.get("peak_day_oi_map") or {}).items():
                    if not isinstance(entry, dict) or "|" not in key_str:
                        continue
                    strike_s, opt_type = key_str.split("|", 1)
                    d_str = entry.get("date")
                    peak_val = entry.get("oi")
                    if d_str != today_ist or peak_val is None:
                        continue
                    self.peak_day_oi_map[(float(strike_s), opt_type)] = (d_str, float(peak_val))

            loaded_hist = 0
            for key_str, items in (raw.get("contract_history_map") or {}).items():
                if not isinstance(items, list) or "|" not in key_str:
                    continue
                strike_s, opt_type = key_str.split("|", 1)
                dq: deque = deque()
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    ts_v = float(item["ts"])
                    if ts_v < cutoff or datetime.fromtimestamp(ts_v, tz=IST).time() < LIVE_START:
                        continue
                    dq.append(
                        Snapshot(
                            ts=ts_v,
                            ltp=float(item["ltp"]),
                            oi=float(item["oi"]),
                            volume=float(item["volume"]),
                        )
                    )
                if dq:
                    self.contract_history_map[(float(strike_s), opt_type)] = dq
                    loaded_hist += 1

            loaded_straddle = 0
            for item in raw.get("straddle_history") or []:
                if not isinstance(item, dict):
                    continue
                ts_v = float(item["ts"])
                if ts_v < cutoff or datetime.fromtimestamp(ts_v, tz=IST).time() < LIVE_START:
                    continue
                self.straddle_history.append(
                    StraddleSnapshot(
                        ts=ts_v,
                        atm_strike=float(item["atm_strike"]),
                        combined_premium=float(item["combined_premium"]),
                        ce_ltp=float(item["ce_ltp"]),
                        pe_ltp=float(item["pe_ltp"]),
                    )
                )
                loaded_straddle += 1

            cutoff_spot_120m = now_ts - 7200.0
            loaded_spot = 0
            restored_spot: list[SpotSnapshot] = []
            for item in raw.get("spot_history") or []:
                if not isinstance(item, dict):
                    continue
                ts_v = _parse_optional_float(item.get("ts", item.get("timestamp")))
                price_v = _parse_optional_float(item.get("price"))
                if ts_v is None or price_v is None or price_v <= 0.0:
                    continue
                if ts_v < cutoff_spot_120m:
                    continue
                dt_v = datetime.fromtimestamp(ts_v, tz=IST)
                if dt_v.date().isoformat() != today_ist or dt_v.time() < LIVE_START:
                    continue
                restored_spot.append(SpotSnapshot(ts=ts_v, price=price_v))

            if restored_spot:
                restored_spot.sort(key=lambda s: s.ts)
                self.spot_history = deque(restored_spot)
                loaded_spot = len(restored_spot)
                if self.current_spot is None:
                    self.current_spot = restored_spot[-1].price

            prev_close_cached = _parse_optional_float(raw.get("spot_prev_close"))
            if prev_close_cached is not None and prev_close_cached > 0.0:
                self.spot_prev_close = prev_close_cached

            orb_raw = raw.get("orb")
            if isinstance(orb_raw, dict) and orb_raw.get("date") == today_ist:
                orb_hi = _parse_optional_float(orb_raw.get("high"))
                orb_lo = _parse_optional_float(orb_raw.get("low"))
                if orb_hi is not None and orb_lo is not None:
                    self.orb_date = today_ist
                    self.orb_high = orb_hi
                    self.orb_low = orb_lo

            logger.info(
                "Loaded OI session cache for %s: day_open=%d histories=%d straddle=%d spot=%d",
                today_ist,
                loaded_open,
                loaded_hist,
                loaded_straddle,
                loaded_spot,
            )
            return bool(loaded_open or loaded_hist or loaded_straddle or loaded_spot)
        except Exception as exc:
            logger.warning("Failed to load OI session cache: %s", exc)
            return False

    def _hydrate_journal_cooldowns(
        self,
        journal_path: Path | str = TRADE_JOURNAL_PATH,
        target_date: str | None = None,
    ) -> int:
        """
        Hydrate in-memory journal dedup/cooldown timestamps from today's
        trade_journal.csv so a backend restart doesn't reset the 90s/300s windows.
        """
        try:
            journal = read_today_trade_journal(
                journal_path=journal_path,
                target_date=target_date,
            )
            entries = journal.get("entries") or []
            if not entries:
                return 0

            latest_key: tuple[str, str] | None = None
            latest_ts = 0.0
            direction_ts: dict[str, float] = {}
            hydrated = 0

            for entry in entries:
                ts_val = _parse_iso_ts_ist(entry.get("timestamp_ist"))
                if ts_val <= 0.0:
                    continue
                direction = str(entry.get("direction") or "").strip().upper()
                symbol = str(entry.get("symbol") or "").strip()
                hydrated += 1
                if ts_val >= latest_ts:
                    latest_ts = ts_val
                    latest_key = (symbol, direction)
                if direction in ("BULLISH", "BEARISH"):
                    prev_dir_ts = direction_ts.get(direction, 0.0)
                    if ts_val >= prev_dir_ts:
                        direction_ts[direction] = ts_val

            with self._state_lock:
                if latest_key is not None and latest_ts > self._last_logged_signal_ts:
                    self._last_logged_signal_key = latest_key
                    self._last_logged_signal_ts = latest_ts
                for direction, ts_val in direction_ts.items():
                    if ts_val > self._last_logged_direction_ts.get(direction, 0.0):
                        self._last_logged_direction_ts[direction] = ts_val

            if hydrated:
                logger.info(
                    "Hydrated %d trade journal cooldown entries for %s (directions=%s).",
                    hydrated,
                    journal.get("date"),
                    sorted(direction_ts.keys()),
                )
            return hydrated
        except Exception as exc:
            logger.warning("Failed to hydrate trade journal cooldowns: %s", exc)
            return 0

    def _log_trade_journal_row_with_reason(
        self,
        timestamp: float,
        spot_price: float | None,
        market_signal: Any,
        option_rows: list[dict[str, Any]] | None = None,
        journal_path: Path | str = TRADE_JOURNAL_PATH,
    ) -> tuple[bool, str | None]:
        """
        Append an entry to trade_journal.csv whenever SNIPER READY flips to YES
        during live market hours. Performs disk I/O under _journal_lock (never
        holding _state_lock during file I/O).
        """
        try:
            rec = getattr(market_signal, "recommendedContract", None)
            if not isinstance(rec, dict):
                return False, None

            dv = getattr(market_signal, "dualVwapConfirmation", None) or {}
            raw_bias = str(getattr(market_signal, "bias", "") or "").strip().upper()
            direction = (
                raw_bias
                if raw_bias in ("BULLISH", "BEARISH")
                else str(dv.get("effectiveBias") or "NEUTRAL").strip().upper()
            )
            symbol = str(rec.get("symbol", "") or "").strip()
            signal_key = (symbol, direction)

            with self._state_lock:
                if (
                    self._last_logged_signal_key == signal_key
                    and 0.0 <= (timestamp - self._last_logged_signal_ts) < TRADE_JOURNAL_DEDUP_SECONDS
                ):
                    skip_reason = (
                        f"Skipping duplicate trade journal entry for {symbol} ({direction}) "
                        f"within {TRADE_JOURNAL_DEDUP_SECONDS:.0f}s window."
                    )
                    self.last_journal_skip_reason = skip_reason
                    logger.debug("%s", skip_reason)
                    return False, skip_reason

            target = Path(journal_path)
            target.parent.mkdir(parents=True, exist_ok=True)

            ist_dt = datetime.fromtimestamp(timestamp, tz=IST)
            sm = getattr(market_signal, "straddleMonitor", None) or {}
            rv = getattr(market_signal, "relativeVolume", None) or {}

            kt = rec.get("key_takeaway")
            if not isinstance(kt, dict) and option_rows:
                match = next(
                    (
                        r for r in option_rows
                        if r.get("strike") == rec.get("strike")
                        and r.get("optionType") == rec.get("option_type")
                    ),
                    None,
                )
                kt = match.get("key_takeaway") if isinstance(match, dict) else None

            takeaway_label = (
                str(kt.get("label") or "")
                if isinstance(kt, dict)
                else ""
            )

            raw_quality_score = _parse_optional_float(getattr(market_signal, "score", None))
            raw_agreement_count = _parse_optional_float(getattr(market_signal, "agreementCount", None))

            row_data = {
                "timestamp_ist": ist_dt.isoformat(timespec="seconds"),
                "date_ist": ist_dt.date().isoformat(),
                "spot_price": round(float(spot_price), 2) if spot_price is not None else "",
                "direction": direction,
                "symbol": symbol,
                "moneyness": rec.get("moneyness", ""),
                "entry_price": rec.get("entry_price", ""),
                "stop_loss": rec.get("stop_loss", ""),
                "target_1": rec.get("target_1", ""),
                "target_2": rec.get("target_2", ""),
                "adx": dv.get("adx") if dv.get("adx") is not None else "",
                "rvol": rec.get("rvol") if rec.get("rvol") is not None else rv.get("ratio", ""),
                "quality_score": round(raw_quality_score, 2) if raw_quality_score is not None else "",
                "agreement_count": int(raw_agreement_count) if raw_agreement_count is not None else "",
                "straddle_state": sm.get("straddleState", ""),
                "key_takeaway": takeaway_label,
            }

            with _journal_lock:
                _ensure_trade_journal_schema(target)
                with self._state_lock:
                    needs_disk_seed = not self._last_logged_signal_key
                if needs_disk_seed and target.exists() and target.stat().st_size > 0:
                    try:
                        last_row: dict[str, str] | None = None
                        with target.open("r", encoding="utf-8", newline="") as read_handle:
                            for row in csv.DictReader(read_handle):
                                last_row = row
                        if isinstance(last_row, dict):
                            last_date = str(last_row.get("date_ist") or "").strip()
                            last_ts = _parse_iso_ts_ist(last_row.get("timestamp_ist"))
                            last_key = (
                                str(last_row.get("symbol") or "").strip(),
                                str(last_row.get("direction") or "").strip().upper(),
                            )
                            if last_date == row_data["date_ist"] and last_ts > 0.0 and last_key[0]:
                                with self._state_lock:
                                    if not self._last_logged_signal_key:
                                        self._last_logged_signal_key = last_key
                                        self._last_logged_signal_ts = last_ts
                                if (
                                    last_key == signal_key
                                    and 0.0 <= (timestamp - last_ts) < TRADE_JOURNAL_DEDUP_SECONDS
                                ):
                                    skip_reason = (
                                        f"Skipping duplicate trade journal entry for {symbol} ({direction}) "
                                        f"within {TRADE_JOURNAL_DEDUP_SECONDS:.0f}s window (seeded from disk)."
                                    )
                                    with self._state_lock:
                                        self.last_journal_skip_reason = skip_reason
                                    logger.debug("%s", skip_reason)
                                    return False, skip_reason
                    except Exception as seed_exc:
                        logger.warning(
                            "Failed to seed trade journal dedup state from %s; continuing with append: %s",
                            target,
                            seed_exc,
                        )

                write_header = (not target.exists()) or target.stat().st_size == 0
                with target.open("a", encoding="utf-8", newline="") as handle:
                    writer = csv.DictWriter(handle, fieldnames=TRADE_JOURNAL_COLUMNS)
                    if write_header:
                        writer.writeheader()
                    writer.writerow(row_data)

            with self._state_lock:
                self._last_logged_signal_key = signal_key
                self._last_logged_signal_ts = float(timestamp)
                if direction in ("BULLISH", "BEARISH"):
                    self._last_logged_direction_ts[direction] = float(timestamp)
                self.last_journal_skip_reason = None

            logger.info(
                "Logged SNIPER READY signal to %s: %s (%s) entry=%s score=%s agreement=%s",
                target,
                row_data["symbol"],
                row_data["direction"],
                row_data["entry_price"],
                row_data["quality_score"],
                row_data["agreement_count"],
            )
            return True, None
        except Exception as exc:
            logger.warning("Failed to append trade journal entry: %s", exc)
            return False, None

    def _log_trade_journal_row(
        self,
        timestamp: float,
        spot_price: float | None,
        market_signal: Any,
        option_rows: list[dict[str, Any]] | None = None,
        journal_path: Path | str = TRADE_JOURNAL_PATH,
    ) -> bool:
        logged, _ = self._log_trade_journal_row_with_reason(
            timestamp=timestamp,
            spot_price=spot_price,
            market_signal=market_signal,
            option_rows=option_rows,
            journal_path=journal_path,
        )
        return logged

    def record_verified_journal_entry_with_reason(
        self,
        *,
        timestamp: float | None = None,
        symbol: str,
        direction: str,
        strike_type: str = "",
        entry: float | None = None,
        sl: float | None = None,
        t1: float | None = None,
        t2: float | None = None,
        adx: float | None = None,
        rvol: float | None = None,
        quality_score: float | None = None,
        agreement_count: int | None = None,
        spot_price: float | None = None,
        straddle_state: str = "",
        key_takeaway: str = "",
        journal_path: Path | str = TRADE_JOURNAL_PATH,
        direction_cooldown_seconds: float = TRADE_JOURNAL_DIRECTION_COOLDOWN_SECONDS,
    ) -> tuple[bool, str | None]:
        """
        Log a frontend-verified TRADE_READY signal with:
          1. Same-direction cooldown (`direction_cooldown_seconds`, default 90s)
             to prevent overlapping breakout entries on adjacent strikes seconds apart.
          2. `_log_trade_journal_row` deduplication (300s per (symbol, direction)).
        Returns `(logged, skip_reason)` without holding `_state_lock` during disk I/O.
        """
        from types import SimpleNamespace

        ts = float(timestamp) if timestamp is not None and math.isfinite(timestamp) else time.time()
        norm_dir = str(direction or "").strip().upper()
        if norm_dir in ("LONG", "CE"):
            norm_dir = "BULLISH"
        elif norm_dir in ("SHORT", "PE"):
            norm_dir = "BEARISH"

        with self._state_lock:
            last_dir_ts = self._last_logged_direction_ts.get(norm_dir)
            if (
                norm_dir in ("BULLISH", "BEARISH")
                and last_dir_ts is not None
                and 0.0 <= (ts - last_dir_ts) < direction_cooldown_seconds
            ):
                elapsed = ts - last_dir_ts
                skip_reason = (
                    f"Same-direction cooldown active for {norm_dir} "
                    f"({elapsed:.1f}s < {direction_cooldown_seconds:.0f}s window); "
                    f"suppressed {str(symbol or '').strip()}."
                )
                self.last_journal_skip_reason = skip_reason
                logger.info("%s", skip_reason)
                return False, skip_reason

            resolved_spot = spot_price if spot_price is not None else self.current_spot

        fake_signal = SimpleNamespace(
            bias=norm_dir,
            score=quality_score if quality_score is not None else 0.0,
            agreementCount=agreement_count,
            recommendedContract={
                "symbol": str(symbol or "").strip(),
                "moneyness": str(strike_type or "").strip(),
                "entry_price": entry if entry is not None else "",
                "stop_loss": sl if sl is not None else "",
                "target_1": t1 if t1 is not None else "",
                "target_2": t2 if t2 is not None else "",
                "rvol": rvol if rvol is not None else "",
                "key_takeaway": {"label": str(key_takeaway or "").strip()},
            },
            dualVwapConfirmation={
                "effectiveBias": norm_dir,
                "adx": adx,
            },
            straddleMonitor={
                "straddleState": str(straddle_state or "").strip(),
            },
            relativeVolume={
                "ratio": rvol if rvol is not None else "",
            },
        )
        return self._log_trade_journal_row_with_reason(
            timestamp=ts,
            spot_price=resolved_spot,
            market_signal=fake_signal,
            journal_path=journal_path,
        )

    def record_verified_journal_entry(
        self,
        *,
        timestamp: float | None = None,
        symbol: str,
        direction: str,
        strike_type: str = "",
        entry: float | None = None,
        sl: float | None = None,
        t1: float | None = None,
        t2: float | None = None,
        adx: float | None = None,
        rvol: float | None = None,
        quality_score: float | None = None,
        agreement_count: int | None = None,
        spot_price: float | None = None,
        straddle_state: str = "",
        key_takeaway: str = "",
        journal_path: Path | str = TRADE_JOURNAL_PATH,
        direction_cooldown_seconds: float = TRADE_JOURNAL_DIRECTION_COOLDOWN_SECONDS,
    ) -> bool:
        logged, _ = self.record_verified_journal_entry_with_reason(
            timestamp=timestamp,
            symbol=symbol,
            direction=direction,
            strike_type=strike_type,
            entry=entry,
            sl=sl,
            t1=t1,
            t2=t2,
            adx=adx,
            rvol=rvol,
            quality_score=quality_score,
            agreement_count=agreement_count,
            spot_price=spot_price,
            straddle_state=straddle_state,
            key_takeaway=key_takeaway,
            journal_path=journal_path,
            direction_cooldown_seconds=direction_cooldown_seconds,
        )
        return logged

    def _seed_straddle_from_token_history(
        self,
        atm_strike: float | None,
        ce_state: TokenState | None,
        pe_state: TokenState | None,
    ) -> None:
        """
        Seed missing straddle_history 1M bars from in-memory CE & PE token histories
        if straddle_history has fewer than 6 bars for the active ATM strike.
        """
        if atm_strike is None or ce_state is None or pe_state is None:
            return
        existing_for_atm = [
            s for s in self.straddle_history if float(s.atm_strike) == float(atm_strike)
        ]
        if len(existing_for_atm) >= 6:
            return

        ce_by_min: dict[int, tuple[float, float]] = {}
        for snap in ce_state.history:
            if math.isfinite(snap.ltp) and snap.ltp > 0.0:
                ce_by_min[int(snap.ts // 60) * 60] = (snap.ts, snap.ltp)

        pe_by_min: dict[int, tuple[float, float]] = {}
        for snap in pe_state.history:
            if math.isfinite(snap.ltp) and snap.ltp > 0.0:
                pe_by_min[int(snap.ts // 60) * 60] = (snap.ts, snap.ltp)

        existing_mins = {int(s.ts // 60) * 60 for s in existing_for_atm}
        added = 0
        for minute_bucket in sorted(set(ce_by_min.keys()) & set(pe_by_min.keys())):
            if minute_bucket in existing_mins:
                continue
            ce_ts, ce_ltp = ce_by_min[minute_bucket]
            pe_ts, pe_ltp = pe_by_min[minute_bucket]
            self.straddle_history.append(
                StraddleSnapshot(
                    ts=max(ce_ts, pe_ts),
                    atm_strike=atm_strike,
                    combined_premium=round(ce_ltp + pe_ltp, 2),
                    ce_ltp=ce_ltp,
                    pe_ltp=pe_ltp,
                )
            )
            added += 1

        if added:
            sorted_hist = sorted(self.straddle_history, key=lambda s: s.ts)
            self.straddle_history = deque(sorted_hist)

    def _backfill_intraday_history_sync(
        self,
        target_tokens: set[str] | None = None,
    ) -> None:
        """
        Backfill today's 1-minute NIFTY spot and all tracked option tokens from 09:15 IST
        on startup so 20 EMA, 14 ADX, Day ΔOI, 15M ΔOI, 10M VWAP, and ATM Straddle
        evaluate immediately without a post-restart warming delay.

        When `target_tokens` is provided, runs a targeted option-only backfill for just
        those tokens (e.g. strikes entering the ATM window mid-session) and allows
        earlier >= 09:15 IST snapshots to replace a provisional mid-session day_open_oi.
        """
        if self.smart_api is None or not hasattr(self.smart_api, "getCandleData"):
            return

        targeted_only = target_tokens is not None
        now_ist = datetime.now(tz=IST)
        if now_ist.weekday() >= 5 or now_ist.time() < dt_time(9, 16):
            logger.info("Skipping intraday backfill: market not yet open today.")
            return

        session_open_ist = now_ist.replace(
            hour=LIVE_START.hour,
            minute=LIVE_START.minute,
            second=0,
            microsecond=0,
        )
        lookback_minutes = max(40, int(settings.HISTORY_RETENTION_SECONDS // 60))
        from_spot_ist = max(session_open_ist, now_ist - timedelta(minutes=lookback_minutes))
        if from_spot_ist >= now_ist:
            return

        fmt = "%Y-%m-%d %H:%M"
        from_open_str = session_open_ist.strftime(fmt)
        to_str = now_ist.strftime(fmt)

        executor = ThreadPoolExecutor(max_workers=BACKFILL_MAX_WORKERS)
        consecutive_timeouts = 0
        consecutive_rate_limits = 0

        def _call_with_timeout(fn, *args, timeout_seconds: float | None = None):
            future = executor.submit(fn, *args)
            return future.result(
                timeout=BACKFILL_CALL_TIMEOUT_SECONDS if timeout_seconds is None else timeout_seconds
            )

        def _call_with_retry(
            fn,
            *args,
            timeout_seconds: float | None = None,
            retry_timeout_once: bool = False,
            label: str = "historical",
        ):
            rate_limit_attempt = 0
            timeout_retried = False
            while True:
                try:
                    return _call_with_timeout(
                        fn,
                        *args,
                        timeout_seconds=timeout_seconds,
                    )
                except FuturesTimeoutError:
                    if retry_timeout_once and not timeout_retried:
                        timeout_retried = True
                        effective_timeout = (
                            BACKFILL_CALL_TIMEOUT_SECONDS
                            if timeout_seconds is None
                            else timeout_seconds
                        )
                        logger.warning(
                            "Spot historical backfill timed out after %.1fs (attempt 1/2); retrying once...",
                            effective_timeout,
                        )
                        continue
                    raise
                except Exception as exc:
                    if (
                        _is_rate_limit_error(exc)
                        and rate_limit_attempt < BACKFILL_RATE_LIMIT_MAX_RETRIES
                    ):
                        backoff = BACKFILL_RATE_LIMIT_BACKOFF_SECONDS[
                            min(rate_limit_attempt, len(BACKFILL_RATE_LIMIT_BACKOFF_SECONDS) - 1)
                        ]
                        rate_limit_attempt += 1
                        logger.warning(
                            "Rate limit hit during %s backfill (retry %d/%d); backing off %.1fs...",
                            label,
                            rate_limit_attempt,
                            BACKFILL_RATE_LIMIT_MAX_RETRIES,
                            backoff,
                        )
                        time.sleep(backoff)
                        continue
                    raise

        try:
            now_epoch = now_ist.timestamp()
            today_ist = now_ist.date().isoformat()

            # 1. Backfill NIFTY spot 1M candles (dedicated 6.0s timeout with 1 automatic retry)
            with self._state_lock:
                spot_is_fresh = targeted_only or (
                    len(self.spot_history) >= 20
                    and (now_epoch - self.spot_history[-1].ts) <= BACKFILL_FRESH_SKIP_SECONDS
                )
            if spot_is_fresh:
                if not targeted_only:
                    logger.info("Skipping spot historical backfill: cached spot_history is fresh.")
            else:
                try:
                    spot_params = {
                        "exchange": "NSE",
                        "symboltoken": str(getattr(settings, "NIFTY_INDEX_TOKEN", "99926000")),
                        "interval": "ONE_MINUTE",
                        "fromdate": from_open_str,
                        "todate": to_str,
                    }
                    spot_resp = _call_with_retry(
                        self.smart_api.getCandleData,
                        spot_params,
                        timeout_seconds=6.0,
                        retry_timeout_once=True,
                        label="spot",
                    )
                    consecutive_timeouts = 0
                    consecutive_rate_limits = 0
                    spot_candles = spot_resp.get("data") or [] if isinstance(spot_resp, dict) else []
                    with self._state_lock:
                        existing_spot_mins = {int(s.ts // 60) * 60 for s in self.spot_history}
                        for candle in spot_candles:
                            if not isinstance(candle, (list, tuple)) or len(candle) < 5:
                                continue
                            ts_base = _parse_iso_ts_ist(candle[0])
                            bucket_min = int(ts_base // 60) * 60
                            o_px, h_px, l_px, c_px = (float(candle[1]), float(candle[2]), float(candle[3]), float(candle[4]))
                            if not all(math.isfinite(x) and x > 0.0 for x in (o_px, h_px, l_px, c_px)):
                                continue
                            self._record_orb_spot(float(bucket_min) + 20.0, h_px)
                            self._record_orb_spot(float(bucket_min) + 35.0, l_px)
                            if bucket_min in existing_spot_mins:
                                continue
                            for offset, px in ((5.0, o_px), (20.0, h_px), (35.0, l_px), (50.0, c_px)):
                                self.spot_history.append(SpotSnapshot(ts=float(bucket_min) + offset, price=px))
                            existing_spot_mins.add(bucket_min)
                            self.current_spot = c_px

                        if self.spot_history:
                            cutoff = now_ist.timestamp() - settings.HISTORY_RETENTION_SECONDS
                            sorted_spot = [s for s in sorted(self.spot_history, key=lambda x: x.ts) if s.ts >= cutoff]
                            self.spot_history = deque(sorted_spot)
                            spot_count = len(self.spot_history)
                        else:
                            spot_count = 0
                    if spot_count:
                        logger.info("Backfilled spot_history snapshots: count=%d", spot_count)
                except FuturesTimeoutError:
                    consecutive_timeouts += 1
                    logger.warning(
                        "Spot historical backfill timed out after %.1fs.",
                        6.0,
                    )
                except Exception as exc:
                    if _is_rate_limit_error(exc):
                        consecutive_rate_limits += 1
                    logger.warning("Spot historical backfill skipped: %s", exc)
                finally:
                    if BACKFILL_CALL_DELAY_SECONDS > 0:
                        time.sleep(BACKFILL_CALL_DELAY_SECONDS)

            # 2. Backfill all tracked option tokens from 09:15 IST (Day OI, 15M ΔOI, VWAP, Straddle)
            has_oi_api = hasattr(self.smart_api, "getOIData")
            retention_cutoff = now_epoch - settings.HISTORY_RETENTION_SECONDS
            with self._state_lock:
                atm = self.current_atm
                if targeted_only:
                    token_items = [
                        (tok, st)
                        for tok, st in self.token_states.items()
                        if tok in target_tokens
                    ]
                else:
                    token_items = list(self.token_states.items())
            atm_closes: dict[str, dict[int, float]] = {"CE": {}, "PE": {}}
            backfilled_tokens = 0

            for token, state in token_items:
                if consecutive_timeouts >= BACKFILL_MAX_CONSECUTIVE_TIMEOUTS:
                    logger.warning(
                        "Aborting option historical backfill early after %d consecutive timeouts.",
                        consecutive_timeouts,
                    )
                    break
                if consecutive_rate_limits >= BACKFILL_MAX_CONSECUTIVE_RATE_LIMITS:
                    logger.warning(
                        "Aborting option historical backfill early after %d consecutive rate-limit errors.",
                        consecutive_rate_limits,
                    )
                    break

                with self._state_lock:
                    token_is_fresh = (
                        not targeted_only
                        and state.day_open_date == today_ist
                        and state.day_open_oi is not None
                        and bool(state.history)
                        and (now_epoch - state.history[-1].ts) <= BACKFILL_FRESH_SKIP_SECONDS
                    )
                if token_is_fresh:
                    continue

                try:
                    c_resp = _call_with_retry(
                        self.smart_api.getCandleData,
                        {
                            "exchange": "NFO",
                            "symboltoken": str(token),
                            "interval": "ONE_MINUTE",
                            "fromdate": from_open_str,
                            "todate": to_str,
                        },
                        label=f"option candles token={token}",
                    )
                    consecutive_timeouts = 0
                    consecutive_rate_limits = 0
                    candles = c_resp.get("data") or [] if isinstance(c_resp, dict) else []

                    oi_by_min: dict[int, float] = {}
                    if has_oi_api:
                        if BACKFILL_CALL_DELAY_SECONDS > 0:
                            time.sleep(BACKFILL_CALL_DELAY_SECONDS)
                        oi_resp = _call_with_retry(
                            self.smart_api.getOIData,
                            {
                                "exchange": "NFO",
                                "symboltoken": str(token),
                                "interval": "ONE_MINUTE",
                                "fromdate": from_open_str,
                                "todate": to_str,
                            },
                            label=f"option OI token={token}",
                        )
                        consecutive_timeouts = 0
                        consecutive_rate_limits = 0
                        oi_rows = oi_resp.get("data") or [] if isinstance(oi_resp, dict) else []
                        for item in oi_rows:
                            if not isinstance(item, dict):
                                continue
                            t_raw = item.get("time") or item.get("timestamp")
                            oi_val = item.get("oi")
                            if t_raw is None or oi_val is None:
                                continue
                            try:
                                oi_num = float(oi_val)
                                if math.isfinite(oi_num) and oi_num >= 0.0:
                                    b_min = int(_parse_iso_ts_ist(t_raw) // 60) * 60
                                    oi_by_min[b_min] = oi_num
                            except (TypeError, ValueError):
                                continue

                    parsed_bars: list[tuple[int, float, float, float | None]] = []
                    for c in candles:
                        if not isinstance(c, (list, tuple)) or len(c) < 6:
                            continue
                        try:
                            b_min = int(_parse_iso_ts_ist(c[0]) // 60) * 60
                            c_px = float(c[4])
                            bar_vol = float(c[5]) if c[5] is not None else 0.0
                        except (TypeError, ValueError):
                            continue
                        if not math.isfinite(c_px) or c_px <= 0.0:
                            continue
                        if not math.isfinite(bar_vol) or bar_vol < 0.0:
                            bar_vol = 0.0
                        oi_num = oi_by_min.get(b_min)
                        if oi_num is None and len(c) >= 7 and c[6] is not None:
                            try:
                                cand_oi = float(c[6])
                                if math.isfinite(cand_oi) and cand_oi >= 0.0:
                                    oi_num = cand_oi
                            except (TypeError, ValueError):
                                oi_num = None
                        parsed_bars.append((b_min, c_px, bar_vol, oi_num))

                    parsed_bars.sort(key=lambda x: x[0])
                    # Angel One getCandleData reports NFO option volume in LOTS,
                    # whereas SmartWebSocketV2 reports vol_traded_for_day in QUANTITY
                    # (lots * NIFTY_LOT_SIZE). Convert backfilled volume to quantity so
                    # both streams share identical units for VWAP and RVOL.
                    lot_size_mult = float(getattr(settings, "NIFTY_LOT_SIZE", 65))
                    with self._state_lock:
                        existing_mins = {int(s.ts // 60) * 60 for s in state.history}
                        last_known_oi: float | None = None
                        cum_vol = 0.0
                        prev_day_open_oi = state.day_open_oi

                        for b_min, c_px, bar_vol, oi_num in parsed_bars:
                            cum_vol += bar_vol * lot_size_mult
                            if oi_num is not None:
                                last_known_oi = oi_num
                            eff_oi = oi_num if oi_num is not None else last_known_oi

                            if atm is not None and float(state.strike) == float(atm) and state.option_type in atm_closes:
                                atm_closes[state.option_type][b_min] = c_px

                            if eff_oi is None:
                                continue

                            snap = Snapshot(
                                ts=float(b_min) + 50.0,
                                ltp=c_px,
                                oi=eff_oi,
                                volume=cum_vol,
                            )
                            # Lock day_open_oi from the earliest >= 09:15 IST snapshot even if older than retention window,
                            # replacing a provisional mid-session day_open_oi when backfilling earlier bars.
                            state.record_day_open_oi(
                                snap,
                                contract_history_map=self.contract_history_map,
                                allow_earlier_overwrite=targeted_only,
                            )
                            key = (state.strike, state.option_type)
                            if state.day_open_oi is not None and state.day_open_date is not None:
                                self.day_open_oi_map[key] = (state.day_open_date, state.day_open_oi)
                            if state.peak_day_oi is not None and state.day_open_date is not None:
                                self.peak_day_oi_map[key] = (state.day_open_date, state.peak_day_oi)

                            if snap.ts >= retention_cutoff and b_min not in existing_mins:
                                state.history.append(snap)
                                existing_mins.add(b_min)

                        if prev_day_open_oi is not None and state.day_open_oi != prev_day_open_oi:
                            logger.info(
                                "Corrected provisional day_open_oi for %s %s (token=%s): %.0f -> %.0f",
                                state.strike,
                                state.option_type,
                                token,
                                prev_day_open_oi,
                                state.day_open_oi,
                            )

                        if state.history:
                            trimmed = [
                                s for s in sorted(state.history, key=lambda x: x.ts)
                                if s.ts >= retention_cutoff
                            ]
                            state.history = deque(trimmed)
                            self.contract_history_map[(state.strike, state.option_type)] = state.history
                            backfilled_tokens += 1
                except FuturesTimeoutError:
                    consecutive_timeouts += 1
                    logger.warning(
                        "Option historical backfill timed out after %.1fs for token=%s.",
                        BACKFILL_CALL_TIMEOUT_SECONDS,
                        token,
                    )
                except Exception as exc:
                    if _is_rate_limit_error(exc):
                        consecutive_rate_limits += 1
                    logger.warning("Option historical backfill failed for token=%s: %s", token, exc)
                finally:
                    if BACKFILL_CALL_DELAY_SECONDS > 0:
                        time.sleep(BACKFILL_CALL_DELAY_SECONDS)

            if backfilled_tokens:
                logger.info("Backfilled option histories for %d/%d tracked tokens", backfilled_tokens, len(self.token_states))

            # 3. Seed ATM Straddle 1M bars directly from fetched ATM CE & PE closes
            if not targeted_only and atm is not None and atm_closes["CE"] and atm_closes["PE"]:
                with self._state_lock:
                    existing_straddle_mins = {
                        int(s.ts // 60) * 60
                        for s in self.straddle_history
                        if float(s.atm_strike) == float(atm)
                    }
                    for b_min in sorted(set(atm_closes["CE"].keys()) & set(atm_closes["PE"].keys())):
                        if b_min in existing_straddle_mins:
                            continue
                        snap_ts = float(b_min) + 50.0
                        if snap_ts < retention_cutoff:
                            continue
                        ce_px = atm_closes["CE"][b_min]
                        pe_px = atm_closes["PE"][b_min]
                        self.straddle_history.append(
                            StraddleSnapshot(
                                ts=snap_ts,
                                atm_strike=atm,
                                combined_premium=round(ce_px + pe_px, 2),
                                ce_ltp=ce_px,
                                pe_ltp=pe_px,
                            )
                        )

                    if self.straddle_history:
                        sorted_straddle = [
                            s for s in sorted(self.straddle_history, key=lambda x: x.ts)
                            if s.ts >= retention_cutoff
                        ]
                        self.straddle_history = deque(sorted_straddle)
                        straddle_count = len(self.straddle_history)
                    else:
                        straddle_count = 0
                if straddle_count:
                    logger.info(
                        "Backfilled straddle_history snapshots: atm=%s count=%d",
                        atm,
                        straddle_count,
                    )
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

    # ========================================================
    # BUILD SNAPSHOT
    # ========================================================

    def _build_snapshot_payload(self, *, full_history: bool = False):

        now = time.time()
        market_closed = not is_market_live()

        engine_config = SignalEngineConfig(
            WEIGHT_5M_STRUCTURE=getattr(settings, "SIGNAL_WEIGHT_5M", 25.0),
            WEIGHT_3M_IMPULSE=getattr(settings, "SIGNAL_WEIGHT_3M", 25.0),
            WEIGHT_1M_EXECUTION=getattr(settings, "SIGNAL_WEIGHT_1M", 20.0),
            WEIGHT_OI_FLOW=getattr(settings, "SIGNAL_WEIGHT_OI", 15.0),
            WEIGHT_RELATIVE_VOLUME=getattr(settings, "SIGNAL_WEIGHT_RVOL", 15.0),
            SPOT_EMA_PERIOD=getattr(settings, "SPOT_EMA_PERIOD", 20),
            SPOT_ADX_PERIOD=getattr(settings, "SPOT_ADX_PERIOD", 14),
            SPOT_ADX_MIN=getattr(settings, "SPOT_ADX_MIN", 18.0),
            OPTION_MIN_RVOL_RATIO=getattr(settings, "OPTION_MIN_RVOL_RATIO", 1.2),
            OPTION_VWAP_MAX_EXTENSION_PCT=getattr(settings, "OPTION_VWAP_MAX_EXTENSION_PCT", 20.0),
            OPTION_VWAP_HIGH_RVOL_MAX_EXTENSION_PCT=getattr(settings, "OPTION_VWAP_HIGH_RVOL_MAX_EXTENSION_PCT", 22.0),
            OPTION_VWAP_HIGH_RVOL_THRESHOLD=getattr(settings, "OPTION_VWAP_HIGH_RVOL_THRESHOLD", 2.0),
            ORB_EARLY_MOMENTUM_BYPASS_ENABLED=getattr(settings, "ORB_EARLY_MOMENTUM_BYPASS_ENABLED", True),
            ORB_EARLY_MOMENTUM_MIN_RVOL=getattr(settings, "ORB_EARLY_MOMENTUM_MIN_RVOL", 1.5),
            STRIKE_STEP=getattr(settings, "STRIKE_STEP", 50),
            STRADDLE_DECAY_BLOCK_ENABLED=getattr(settings, "STRADDLE_DECAY_BLOCK_ENABLED", True),
            NIFTY_LOT_SIZE=getattr(settings, "NIFTY_LOT_SIZE", 65),
            DEFAULT_LOTS=getattr(settings, "DEFAULT_LOTS", 1),
            MAX_OPTION_SL_PCT=getattr(settings, "MAX_OPTION_SL_PCT", 0.15),
        )

        delta_15m_seconds = getattr(settings, "DELTA_OI_15M_SECONDS", 900)

        payload_rows = []
        market_signal = None
        stale_warnings: list[tuple[float, str, str, float, float, float]] = []
        token_states_snap: dict[str, TokenState] = {}
        ltps_by_strike: dict[float, dict[str, tuple[str, float]]] = {}

        with self._state_lock:
            for token, state in self.token_states.items():

                if not state.history:
                    continue

                latest = state.history[-1]
                opt_age = now - latest.ts
                if opt_age > 15.0 and not market_closed:
                    last_warn_ts = self._last_stale_token_warn_ts.get(token, 0.0)
                    if (now - last_warn_ts) >= 60.0:
                        self._last_stale_token_warn_ts[token] = now
                        stale_warnings.append(
                            (
                                state.strike,
                                state.option_type,
                                token,
                                latest.ts,
                                opt_age,
                                state.last_ws_tick_ts,
                            )
                        )

                token_states_snap[token] = TokenState(
                    strike=state.strike,
                    option_type=state.option_type,
                    token=state.token,
                    history=deque(state.history),
                    day_open_oi=state.day_open_oi,
                    day_open_date=state.day_open_date,
                    peak_day_oi=state.peak_day_oi,
                    last_ws_tick_ts=state.last_ws_tick_ts,
                )
                ltps_by_strike.setdefault(state.strike, {})[state.option_type] = (
                    token,
                    latest.ltp,
                )

            # Record ATM straddle premium for Upgrade 4
            straddle_atm = (
                get_atm_strike(self.current_spot, settings.STRIKE_STEP)
                if self.current_spot is not None
                else self.current_atm
            )
            candidate_pair = ltps_by_strike.get(straddle_atm, {}) if straddle_atm is not None else {}
            if "CE" in candidate_pair and "PE" in candidate_pair:
                resolved_straddle_atm = straddle_atm
                atm_pair = candidate_pair
            else:
                resolved_straddle_atm = self.current_atm
                atm_pair = ltps_by_strike.get(self.current_atm, {}) if self.current_atm is not None else {}

            atm_ce_ltp = atm_pair["CE"][1] if "CE" in atm_pair else None
            atm_pe_ltp = atm_pair["PE"][1] if "PE" in atm_pair else None

            if resolved_straddle_atm is not None and "CE" in atm_pair and "PE" in atm_pair:
                ce_state = self.token_states.get(str(atm_pair["CE"][0]))
                pe_state = self.token_states.get(str(atm_pair["PE"][0]))
                self._seed_straddle_from_token_history(resolved_straddle_atm, ce_state, pe_state)

            self._record_straddle_snapshot(
                timestamp=now,
                atm_strike=resolved_straddle_atm,
                ce_ltp=atm_ce_ltp,
                pe_ltp=atm_pe_ltp,
            )

            straddle_history_snap = list(self.straddle_history)
            spot_history_snap = list(self.spot_history)
            atm_strike_snap = self.current_atm
            spot_price_snap = self.current_spot
            spot_timestamp_snap = self.last_spot_tick_ts
            spot_prev_close_snap = self.spot_prev_close
            orb_high_snap = self.orb_high
            orb_low_snap = self.orb_low
            broker_lag_active_snap = bool(
                not market_closed
                and (
                    self._ws_lag_started_mono > 0.0
                    or not self.websocket_connected
                )
            )

        for strike, option_type, token, latest_ts, opt_age, last_ws_tick_ts in stale_warnings:
            logger.warning(
                "Stale option token %s %s (token=%s): "
                "last_snap_ts=%.2f (age=%.1fs) last_ws_tick_ts=%.2f",
                strike,
                option_type,
                token,
                latest_ts,
                opt_age,
                last_ws_tick_ts,
            )

        for token, state in token_states_snap.items():
            latest = state.history[-1]
            ltp = latest.ltp
            oi = latest.oi
            volume = latest.volume

            vwap_10m = _rolling_option_vwap(
                state.history,
                settings.OPTION_VWAP_WINDOW_SECONDS,
            )

            day_delta_oi = state.get_day_delta_oi()
            delta_oi_15m = state.get_delta_oi_15m(delta_15m_seconds)

            instant = _window_signal(
                state,
                seconds_ago=(
                    settings.POLL_INTERVAL_SECONDS
                    * 1.5
                ),
            )

            one_min = _window_signal(
                state,
                seconds_ago=60,
            )

            five_min = _window_signal(
                state,
                seconds_ago=300,
            )

            oi_event = detect_oi_event(
                state.history
            )

            oi_metrics = calculate_contract_oi_metrics(
                state.history,
                config=engine_config,
            )

            rvol_metric = calculate_relative_volume(
                state.history,
                window_seconds=60.0,
                lookback_seconds=engine_config.RVOL_LOOKBACK_SECONDS,
                config=engine_config,
            )

            payload_rows.append(
                {
                    "strike": state.strike,
                    "optionType": state.option_type,
                    "token": token,
                    "ltp": ltp,
                    "lastUpdateTs": latest.ts,
                    "oi": oi,
                    "day_open_oi": state.day_open_oi,
                    "peak_day_oi": state.peak_day_oi,
                    "day_delta_oi": day_delta_oi,
                    "delta_oi_15m": delta_oi_15m,
                    "volume": volume,
                    "vwap10m": vwap_10m,
                    "instant": instant,
                    "oneMin": one_min,
                    "fiveMin": five_min,
                    "oiChange": oi_metrics["oiChange"],
                    "oiChangePct": oi_metrics["oiChangePct"],
                    "oiAcceleration": oi_metrics["oiAcceleration"],
                    "oiTrend": oi_metrics["oiTrend"],
                    "oiStrength": oi_metrics["oiStrength"],
                    "oiPersistence": oi_metrics["oiPersistence"],
                    "oiPersistenceScore": oi_metrics["oiPersistenceScore"],
                    "relativeVolume": rvol_metric.level,
                    "volumeRatio": rvol_metric.ratio,

                    "oiEvent": {
                        "event":
                            oi_event.event,

                        "strength":
                            oi_event.strength,

                        "confidence":
                            oi_event.confidence,

                        "priceChange":
                            oi_event.price_change,

                        "priceChangePct":
                            oi_event.price_change_pct,

                        "oiChange":
                            oi_event.oi_change,

                        "oiChangePct":
                            oi_event.oi_change_pct,

                        "volumeChange":
                            oi_event.volume_change,

                        "volumeRatio":
                            oi_event.volume_ratio,

                        "reason":
                            oi_event.reason,
                    },
                }
            )

        # Pair CE & PE rows per strike for Upgrade 2 Key Takeaway
        by_strike: dict[float, dict[str, dict]] = {}
        for row in payload_rows:
            by_strike.setdefault(row["strike"], {})[row["optionType"]] = row

        for pair in by_strike.values():
            takeaway = compute_strike_key_takeaway(
                pair.get("CE"),
                pair.get("PE"),
                market_closed=market_closed,
            )
            for opt_row in pair.values():
                opt_row["key_takeaway"] = takeaway

        market_signal = evaluate_market_signal(
            spot_history_snap,
            token_states_snap,
            atm_strike_snap,
            config=engine_config,
            current_time=now,
            option_rows=payload_rows,
            straddle_history=straddle_history_snap,
            ce_ltp=atm_ce_ltp,
            pe_ltp=atm_pe_ltp,
            market_closed=market_closed,
            spot_price=spot_price_snap,
            straddle_atm=resolved_straddle_atm,
            orb_high=orb_high_snap,
            orb_low=orb_low_snap,
        )

        # Automatic backend-side journal logging is disabled because the backend
        # lacks the frontend's 8-leg Agreement, Four-Leg Stability, Trigger, and
        # Signal Persistence engines. Verified TRADE_READY signals are logged via
        # POST /api/journal instead.

        spot_history_items = (
            spot_history_snap
            if full_history
            else spot_history_snap[-120:]
        )
        spot_history_payload = [
            {
                "timestamp": item.ts,
                "price": item.price,
            }
            for item in spot_history_items
        ]

        return {
            "type": "snapshot",

            "timestamp": now,

            "atmStrike": atm_strike_snap,

            "spotPrice": spot_price_snap,

            "prevClose": spot_prev_close_snap,

            "spotTimestamp": spot_timestamp_snap,

            "broker_lag_active": broker_lag_active_snap,

            "spotHistory": spot_history_payload,

            "dualVwapConfirmation": market_signal.dualVwapConfirmation,

            "straddleMonitor": market_signal.straddleMonitor,

            "recommendedContract": market_signal.recommendedContract,

            "orbHigh": market_signal.orbHigh,

            "orbLow": market_signal.orbLow,

            "orbStatus": market_signal.orbStatus,

            "preBreakoutCoil": market_signal.preBreakoutCoil,

            "marketSignal": {
                "direction": market_signal.direction,
                "bias": market_signal.bias,
                "score": market_signal.score,
                "confidence": market_signal.confidence,
                "structure5m": market_signal.structure5m,
                "impulse3m": market_signal.impulse3m,
                "execution1m": market_signal.execution1m,
                "alignment": market_signal.alignment,
                "oiFlow": market_signal.oiFlow,
                "relativeVolume": market_signal.relativeVolume,
                "reason": market_signal.reason,
                "breakdown": market_signal.breakdown,
                "dualVwapConfirmation": market_signal.dualVwapConfirmation,
                "straddleMonitor": market_signal.straddleMonitor,
                "recommendedContract": market_signal.recommendedContract,
                "orbHigh": market_signal.orbHigh,
                "orbLow": market_signal.orbLow,
                "orbStatus": market_signal.orbStatus,
                "preBreakoutCoil": market_signal.preBreakoutCoil,
            },

            "data": payload_rows,
        }


    # ========================================================
    # ASYNC BROADCAST HELPER
    # ========================================================

    def _emit_broadcast(self):

        loop = getattr(self, "_loop", None) or self.websocket_loop
        if loop is None or loop.is_closed() or self._stop.is_set():
            return

        try:

            payload = (
                self._build_snapshot_payload()
            )

            if loop.is_closed() or self._stop.is_set():
                return

            future = (
                asyncio.run_coroutine_threadsafe(
                    manager.broadcast(payload),
                    loop,
                )
            )

            # We intentionally do not block the
            # SmartAPI WebSocket thread.
            future.add_done_callback(
                self._broadcast_done
            )

        except RuntimeError:
            # Event loop closed during server shutdown or --reload.
            return

        except Exception:
            logger.exception(
                "Failed to schedule WebSocket broadcast."
            )

    def _flush_coalesced_broadcast(self):

        with self._broadcast_lock:
            self._broadcast_timer = None
            if self._stop.is_set():
                return
            self._last_broadcast_ts = time.monotonic()

        self._emit_broadcast()

    def _schedule_broadcast(self, *, force: bool = False):

        loop = getattr(self, "_loop", None) or self.websocket_loop
        if loop is None or loop.is_closed() or self._stop.is_set():
            return

        emit_now = False
        with self._broadcast_lock:
            now_mono = time.monotonic()
            if force:
                if self._broadcast_timer is not None:
                    self._broadcast_timer.cancel()
                    self._broadcast_timer = None
                self._last_broadcast_ts = now_mono
                emit_now = True
            else:
                elapsed = now_mono - self._last_broadcast_ts
                if elapsed >= self._BROADCAST_MIN_INTERVAL_SECONDS:
                    if self._broadcast_timer is not None:
                        self._broadcast_timer.cancel()
                        self._broadcast_timer = None
                    self._last_broadcast_ts = now_mono
                    emit_now = True
                elif self._broadcast_timer is None:
                    delay = max(
                        0.0,
                        self._BROADCAST_MIN_INTERVAL_SECONDS - elapsed,
                    )
                    timer = threading.Timer(
                        delay,
                        self._flush_coalesced_broadcast,
                    )
                    timer.daemon = True
                    self._broadcast_timer = timer
                    timer.start()

        if emit_now:
            self._emit_broadcast()


    # ========================================================
    # FAST LIGHTWEIGHT TICK DELTA BROADCASTER (<= 40ms)
    # ========================================================

    def _build_fast_tick_payload(self) -> dict[str, Any]:

        now = time.time()
        ltps: dict[str, float] = {}

        with self._state_lock:
            spot_price_snap = self.current_spot
            spot_timestamp_snap = self.last_spot_tick_ts
            for state in self.token_states.values():
                if not state.history:
                    continue
                strike_val = float(state.strike)
                strike_key = (
                    str(int(strike_val))
                    if strike_val.is_integer()
                    else str(strike_val)
                )
                ltps[f"{strike_key}|{state.option_type}"] = state.history[-1].ltp

        return {
            "type": "tick",
            "timestamp": now,
            "spotPrice": spot_price_snap,
            "spotTimestamp": spot_timestamp_snap,
            "ltps": ltps,
        }

    def _emit_fast_tick(self):

        loop = getattr(self, "_loop", None) or self.websocket_loop
        if loop is None or loop.is_closed() or self._stop.is_set():
            return

        try:
            payload = self._build_fast_tick_payload()

            if loop.is_closed() or self._stop.is_set():
                return

            future = asyncio.run_coroutine_threadsafe(
                manager.broadcast(payload),
                loop,
            )
            future.add_done_callback(self._broadcast_done)

        except RuntimeError:
            return

        except Exception:
            logger.exception("Failed to schedule fast tick broadcast.")

    def _flush_fast_tick(self):

        with self._fast_tick_lock:
            self._fast_tick_timer = None
            if self._stop.is_set():
                return
            self._last_fast_tick_ts = time.monotonic()

        self._emit_fast_tick()

    def _schedule_fast_tick(self, *, force: bool = False):

        loop = getattr(self, "_loop", None) or self.websocket_loop
        if loop is None or loop.is_closed() or self._stop.is_set():
            return

        emit_now = False
        with self._fast_tick_lock:
            now_mono = time.monotonic()
            if force:
                if self._fast_tick_timer is not None:
                    self._fast_tick_timer.cancel()
                    self._fast_tick_timer = None
                self._last_fast_tick_ts = now_mono
                emit_now = True
            else:
                elapsed = now_mono - self._last_fast_tick_ts
                if elapsed >= self._FAST_TICK_INTERVAL_SECONDS:
                    if self._fast_tick_timer is not None:
                        self._fast_tick_timer.cancel()
                        self._fast_tick_timer = None
                    self._last_fast_tick_ts = now_mono
                    emit_now = True
                elif self._fast_tick_timer is None:
                    delay = max(
                        0.0,
                        self._FAST_TICK_INTERVAL_SECONDS - elapsed,
                    )
                    timer = threading.Timer(
                        delay,
                        self._flush_fast_tick,
                    )
                    timer.daemon = True
                    self._fast_tick_timer = timer
                    timer.start()

        if emit_now:
            self._emit_fast_tick()


    @staticmethod
    def _broadcast_done(future):

        try:
            future.result()
        except (asyncio.CancelledError, RuntimeError):
            return
        except Exception:
            logger.exception(
                "WebSocket broadcast failed."
            )


    # ========================================================
    # PROCESS SMARTAPI WEBSOCKET TICK
    # ========================================================

    def _handle_websocket_data(
        self,
        ws,
        message,
    ):
        """
        SmartWebSocketV2 callback.

        Receives every live market-data tick.
        """
        if not self._is_active_ws(ws):
            return

        try:

            if not isinstance(
                message,
                dict,
            ):
                logger.warning(
                    "Unexpected WebSocket message: %r",
                    message,
                )
                return

            self.websocket_tick_count += 1

            token = (
                message.get("token")
                or message.get("symbolToken")
                or message.get("symboltoken")
            )

            if token is None:
                logger.debug(
                    "WebSocket message has no token: %s",
                    message,
                )
                return

            token = str(token)

            # =================================================
            # NIFTY INDEX TICK
            # =================================================

            nifty_token = str(
                getattr(
                    settings,
                    "NIFTY_INDEX_TOKEN",
                    "99926000",
                )
            )

            if token == nifty_token:

                ltp_raw = message.get(
                    "last_traded_price"
                )

                if ltp_raw is None:
                    ltp_raw = message.get(
                        "ltp"
                    )

                if ltp_raw is None:
                    logger.debug(
                        "NIFTY WebSocket tick missing LTP: %s",
                        message,
                    )
                    return

                # SmartWebSocketV2 sends prices
                # in paise/paisa units.
                try:
                    spot = float(ltp_raw) / 100.0
                except (TypeError, ValueError):
                    return
                if not math.isfinite(spot) or spot <= 0.0:
                    return

                prev_close_val: float | None = None
                closed_price_raw = message.get("closed_price")
                if closed_price_raw is not None:
                    try:
                        cand_prev_close = float(closed_price_raw) / 100.0
                        if math.isfinite(cand_prev_close) and cand_prev_close > 0.0:
                            prev_close_val = cand_prev_close
                    except (TypeError, ValueError):
                        pass

                timestamp_raw = message.get(
                    "exchange_timestamp"
                )

                if timestamp_raw is not None:

                    try:
                        timestamp = float(timestamp_raw) / 1000.0
                    except (
                        TypeError,
                        ValueError,
                    ):
                        now_mono = time.monotonic()
                        if (now_mono - self._last_spot_ts_lag_warn_ts) >= 60.0:
                            self._last_spot_ts_lag_warn_ts = now_mono
                            logger.warning(
                                "Dropping NIFTY Spot WS tick with unparseable exchange_timestamp=%r.",
                                timestamp_raw,
                            )
                        return

                    if not math.isfinite(timestamp) or timestamp <= 0.0:
                        now_mono = time.monotonic()
                        if (now_mono - self._last_spot_ts_lag_warn_ts) >= 60.0:
                            self._last_spot_ts_lag_warn_ts = now_mono
                            logger.warning(
                                "Dropping NIFTY Spot WS tick with invalid exchange_timestamp=%r.",
                                timestamp_raw,
                            )
                        return

                    now_wall = time.time()
                    if abs(now_wall - timestamp) > 15.0:
                        if is_market_live():
                            now_mono = time.monotonic()
                            if self._ws_lag_started_mono <= 0.0:
                                self._ws_lag_started_mono = now_mono
                            self._ws_fresh_since_mono = 0.0
                            if (now_mono - self._last_spot_ts_lag_warn_ts) >= 60.0:
                                self._last_spot_ts_lag_warn_ts = now_mono
                                logger.warning(
                                    "Dropping lagged NIFTY Spot WS tick: "
                                    "ws_ts=%.2f wall=%.2f delta=%.1fs.",
                                    timestamp,
                                    now_wall,
                                    now_wall - timestamp,
                                )
                        return

                else:
                    timestamp = time.time()

                with self._state_lock:
                    if (
                        self.last_spot_tick_ts > 0.0
                        and timestamp < self.last_spot_tick_ts
                    ):
                        logger.debug(
                            "Ignoring out-of-order NIFTY Spot WS tick: "
                            "ws_ts=%.2f < last_spot_tick_ts=%.2f.",
                            timestamp,
                            self.last_spot_tick_ts,
                        )
                        return
                    spot_changed = (
                        self.current_spot is None
                        or spot != self.current_spot
                    )
                    self.current_spot = spot
                    self.last_spot_tick_ts = timestamp
                    if prev_close_val is not None:
                        self.spot_prev_close = prev_close_val
                    self._add_spot_history(
                        timestamp,
                        spot,
                    )
                    self._ws_lag_started_mono = 0.0
                    now_fresh_mono = time.monotonic()
                    self._last_fresh_ws_mono = now_fresh_mono
                    if self._ws_fresh_since_mono <= 0.0:
                        self._ws_fresh_since_mono = now_fresh_mono
                    elif (
                        self._ws_lag_reconnect_backoff > 10.0
                        and (now_fresh_mono - self._ws_fresh_since_mono) >= 30.0
                    ):
                        self._ws_lag_reconnect_backoff = 10.0
                    self.nifty_tick_count += 1
                    tick_num = self.nifty_tick_count

                logger.debug(
                    "NIFTY WS TICK #%d | spot=%s | token=%s",
                    tick_num,
                    spot,
                    token,
                )

                # Immediately emit a fast tick delta frame on Spot change,
                # and keep the heavy full snapshot on its 1.0s cadence.
                self._schedule_fast_tick(force=spot_changed)
                self._schedule_broadcast()

                return

            # =================================================
            # OPTION TICK
            # =================================================

            with self._state_lock:
                state = self.token_states.get(
                    token
                )

            if state is None:
                return

            ltp_raw = message.get(
                "last_traded_price"
            )

            oi_raw = message.get(
                "open_interest"
            )

            if oi_raw is None:
                oi_raw = message.get(
                    "opnInterest"
                )

            # Angel One SmartWebSocketV2 uses
            # vol_traded_for_day.
            volume_raw = message.get(
                "vol_traded_for_day"
            )

            if volume_raw is None:
                volume_raw = message.get(
                    "volume_trade_for_the_day"
                )

            if volume_raw is None:
                volume_raw = message.get(
                    "tradeVolume"
                )

            timestamp_raw = message.get(
                "exchange_timestamp"
            )

            # -------------------------------------------------
            # LTP
            # -------------------------------------------------

            if ltp_raw is None:
                return

            try:
                ltp = float(ltp_raw) / 100.0
            except (TypeError, ValueError):
                return
            if not math.isfinite(ltp) or ltp < 0.0:
                return

            # -------------------------------------------------
            # OI
            # -------------------------------------------------

            if oi_raw is None:

                # If the WebSocket message does not
                # contain OI, keep the latest OI.
                if state.history:
                    oi = state.history[-1].oi
                else:
                    return

            else:
                try:
                    oi = float(oi_raw)
                except (TypeError, ValueError):
                    return
                if not math.isfinite(oi) or oi < 0.0:
                    return

            # -------------------------------------------------
            # VOLUME
            # -------------------------------------------------

            if volume_raw is None:

                if state.history:
                    volume = (
                        state.history[-1].volume
                    )
                else:
                    volume = 0.0

            else:
                try:
                    volume = float(volume_raw)
                except (TypeError, ValueError):
                    return
                if not math.isfinite(volume) or volume < 0.0:
                    volume = state.history[-1].volume if state.history else 0.0

            # -------------------------------------------------
            # TIMESTAMP
            # -------------------------------------------------

            if timestamp_raw is not None:

                try:
                    timestamp = (
                        float(timestamp_raw)
                        / 1000.0
                    )
                except (
                    TypeError,
                    ValueError,
                ):
                    now_mono = time.monotonic()
                    if (now_mono - state.last_ts_lag_warn_ts) >= 60.0:
                        state.last_ts_lag_warn_ts = now_mono
                        logger.warning(
                            "Dropping WS tick for %s %s (token=%s) with unparseable exchange_timestamp=%r.",
                            state.strike,
                            state.option_type,
                            token,
                            timestamp_raw,
                        )
                    return

                if not math.isfinite(timestamp) or timestamp <= 0.0:
                    now_mono = time.monotonic()
                    if (now_mono - state.last_ts_lag_warn_ts) >= 60.0:
                        state.last_ts_lag_warn_ts = now_mono
                        logger.warning(
                            "Dropping WS tick for %s %s (token=%s) with invalid exchange_timestamp=%r.",
                            state.strike,
                            state.option_type,
                            token,
                            timestamp_raw,
                        )
                    return

                now_wall = time.time()
                if abs(now_wall - timestamp) > 15.0:
                    if is_market_live():
                        now_mono = time.monotonic()
                        if self._ws_lag_started_mono <= 0.0:
                            self._ws_lag_started_mono = now_mono
                        self._ws_fresh_since_mono = 0.0
                        if (now_mono - state.last_ts_lag_warn_ts) >= 60.0:
                            state.last_ts_lag_warn_ts = now_mono
                            logger.warning(
                                "Dropping lagged WS tick for %s %s (token=%s): "
                                "ws_ts=%.2f wall=%.2f delta=%.1fs.",
                                state.strike,
                                state.option_type,
                                token,
                                timestamp,
                                now_wall,
                                now_wall - timestamp,
                            )
                    return

            else:
                timestamp = time.time()

            # -------------------------------------------------
            # STORE TICK
            # -------------------------------------------------

            with self._state_lock:
                prev_ltp = state.history[-1].ltp if state.history else None
                accepted = self._record_option_snapshot(
                    state,
                    Snapshot(
                        ts=timestamp,
                        ltp=ltp,
                        oi=oi,
                        volume=volume,
                    ),
                    source="ws",
                )

                if not accepted:
                    return

                ltp_changed = prev_ltp is None or ltp != prev_ltp
                ws_now = time.time()
                state.last_ws_tick_ts = ws_now
                self.last_ws_option_tick_ts = ws_now
                self._ws_lag_started_mono = 0.0
                now_fresh_mono = time.monotonic()
                self._last_fresh_ws_mono = now_fresh_mono
                if self._ws_fresh_since_mono <= 0.0:
                    self._ws_fresh_since_mono = now_fresh_mono
                elif (
                    self._ws_lag_reconnect_backoff > 10.0
                    and (now_fresh_mono - self._ws_fresh_since_mono) >= 30.0
                ):
                    self._ws_lag_reconnect_backoff = 10.0
                self.option_tick_count += 1
                opt_tick_num = self.option_tick_count

            logger.debug(
                "OPTION WS TICK #%d | token=%s | ltp=%s | oi=%s | volume=%s",
                opt_tick_num,
                token,
                ltp,
                oi,
                volume,
            )

            # -------------------------------------------------
            # Emit fast price delta (<= 40ms) on LTP change,
            # and keep heavy full snapshot on its 1.0s cadence.
            # -------------------------------------------------

            if ltp_changed:
                self._schedule_fast_tick()
            self._schedule_broadcast()

        except Exception:
            logger.exception(
                "Failed to process SmartWebSocketV2 tick: %s",
                message,
            )


    def _is_active_ws(self, ws) -> bool:
        current = self.websocket
        if current is None:
            return False
        if ws is current:
            return True
        current_wsapp = getattr(current, "wsapp", None)
        return current_wsapp is not None and ws is current_wsapp

    def _retire_websocket(self, old_ws, context: str = "reconnect") -> None:
        if old_ws is None:
            return
        noop = lambda *_args, **_kwargs: None
        try:
            old_ws.MAX_RETRY_ATTEMPT = 0
            old_ws.max_retry_attempt = 0
            old_ws.current_retry_attempt = 999
            old_ws.RESUBSCRIBE_FLAG = False
            old_ws.on_data = noop
            old_ws.on_open = noop
            old_ws.on_error = noop
            old_ws.on_close = noop
            wsapp = getattr(old_ws, "wsapp", None)
            if wsapp is not None:
                wsapp.on_open = None
                wsapp.on_error = None
                wsapp.on_close = None
                wsapp.on_data = None
                wsapp.on_ping = None
                wsapp.on_pong = None
        except Exception:
            pass
        try:
            old_ws.close_connection()
        except AttributeError as exc:
            logger.debug(
                "Previous SmartWebSocketV2 already closed during %s (%s).",
                context,
                exc,
            )
        except Exception:
            logger.warning(
                "Failed to close previous SmartWebSocketV2 during %s.",
                context,
                exc_info=True,
            )

    # ========================================================
    # WEBSOCKET OPEN
    # ========================================================

    def _on_websocket_open(
        self,
        ws,
    ):
        if not self._is_active_ws(ws):
            return

        self.websocket_connected = True
        self._ws_reconnect_backoff = 10.0
        self._ws_lag_reconnect_backoff = 10.0
        self._ws_lag_started_mono = 0.0
        self._last_spot_ts_lag_warn_ts = 0.0
        self._last_fresh_ws_mono = 0.0
        self._ws_fresh_since_mono = 0.0
        self._last_ws_open_mono = time.monotonic()

        logger.info(
            "NFO/NSE SmartWebSocketV2 connected."
        )

        self._subscribe_websocket_tokens()


    # ========================================================
    # WEBSOCKET ERROR
    # ========================================================

    def _on_websocket_error(
        self,
        ws,
        error,
    ):
        if ws is not None and not isinstance(ws, str) and not self._is_active_ws(ws):
            return

        self.websocket_connected = False

        err_text = str(error).lower()
        if "429" in err_text or "connection limit" in err_text:
            self._ws_reconnect_backoff = max(self._ws_reconnect_backoff, 30.0)
            self._next_ws_reconnect_ts = max(
                self._next_ws_reconnect_ts,
                time.monotonic() + 30.0,
            )

        logger.error(
            "SmartWebSocketV2 error: %s",
            error,
        )


    # ========================================================
    # WEBSOCKET CLOSE
    # ========================================================

    def _on_websocket_close(
        self,
        ws,
        *_args,
    ):
        if not self._is_active_ws(ws):
            return

        self.websocket_connected = False

        logger.warning(
            "SmartWebSocketV2 connection closed."
        )


    # ========================================================
    # SUBSCRIBE WEBSOCKET TOKENS
    # ========================================================

    def _subscribe_nifty_spot_token(self):

        if self.websocket is None:
            return

        nifty_token = str(
            getattr(
                settings,
                "NIFTY_INDEX_TOKEN",
                "99926000",
            )
        )

        try:

            self.websocket.subscribe(
                "OI_APP_NIFTY",
                self.websocket.SNAP_QUOTE,
                [
                    {
                        "exchangeType":
                            self.websocket.NSE_CM,

                        "tokens":
                            [nifty_token],
                    }
                ],
            )

            logger.info(
                "NIFTY INDEX WebSocket subscribed: "
                "exchangeType=%s token=%s",
                self.websocket.NSE_CM,
                nifty_token,
            )

        except Exception:
            logger.exception(
                "Failed to subscribe NIFTY index WebSocket."
            )

    def _subscribe_websocket_tokens(self):

        if self.websocket is None:
            return

        if not self.token_states:
            logger.warning(
                "WebSocket subscription skipped: "
                "no option tokens."
            )
            return

        option_tokens = list(
            self.token_states.keys()
        )

        nifty_token = str(
            getattr(
                settings,
                "NIFTY_INDEX_TOKEN",
                "99926000",
            )
        )

        # ----------------------------------------------------
        # Subscribe NFO options
        # ----------------------------------------------------

        try:

            self.websocket.subscribe(
                "OI_APP_NFO",
                self.websocket.SNAP_QUOTE,
                [
                    {
                        "exchangeType":
                            self.websocket.NSE_FO,

                        "tokens":
                            option_tokens,
                    }
                ],
            )

            logger.info(
                "NFO WebSocket subscribed: %d option tokens.",
                len(option_tokens),
            )

        except Exception:
            logger.exception(
                "Failed to subscribe NFO option tokens."
            )

        # ----------------------------------------------------
        # Subscribe NIFTY INDEX
        # ----------------------------------------------------

        self._subscribe_nifty_spot_token()

        self.websocket_subscribed_tokens = (
            set(option_tokens)
            | {nifty_token}
        )


    # ========================================================
    # START SMART WEBSOCKET
    # ========================================================

    def _recreate_websocket(self) -> bool:
        """
        Safely retire any existing SmartWebSocketV2 and replace it with a fresh
        instance (auto-retry disabled so OiFeedEngine owns reconnects cleanly).
        """
        self._ws_generation += 1
        old_ws = self.websocket
        self._retire_websocket(old_ws, context="reconnect")

        if self.smart_api is None:
            self.websocket = None
            return False

        new_ws = SmartWebSocketV2(
            self.smart_api.access_token,
            settings.API_KEY,
            settings.CLIENT_CODE,
            self.smart_api.feed_token,
            max_retry_attempt=0,
        )
        new_ws.input_request_dict = {}
        new_ws.on_data = self._handle_websocket_data
        new_ws.on_open = self._on_websocket_open
        new_ws.on_error = self._on_websocket_error
        new_ws.on_close = self._on_websocket_close
        self.websocket = new_ws
        return True

    async def _start_websocket(self):

        if self.websocket is None:
            logger.warning(
                "WebSocket start skipped: websocket is None."
            )
            return

        loop = asyncio.get_running_loop()

        self.websocket_loop = loop

        ws = self.websocket
        gen = self._ws_generation

        def connect_websocket():

            try:
                if gen != self._ws_generation or ws is not self.websocket:
                    return

                logger.info(
                    "STARTING SmartWebSocketV2.connect() (gen=%d)",
                    gen,
                )

                ws.connect()

            except Exception:
                if gen == self._ws_generation and ws is self.websocket:
                    self.websocket_connected = False

                logger.exception(
                    "SmartWebSocketV2 connection failed."
                )

        thread = threading.Thread(
            target=connect_websocket,
            name="smartapi-ws",
            daemon=True,
        )
        self._ws_thread = thread
        thread.start()

        logger.info(
            "SmartWebSocketV2 daemon thread started."
        )


    # ========================================================
    # LOGIN
    # ========================================================

    async def _ensure_login(self):

        loop = asyncio.get_running_loop()

        self.smart_api = await asyncio.wait_for(
            loop.run_in_executor(
                None,
                login,
            ),
            timeout=20.0,
        )

        self.last_login_ts = time.time()

        logger.info(
            "Broker authentication completed."
        )

        # Cleanly retire any previous SmartWebSocketV2 before replacing it.
        self._ws_generation += 1
        self._retire_websocket(self.websocket, context="re-login")

        # ----------------------------------------------------
        # CREATE SMART WEBSOCKET V2
        # ----------------------------------------------------

        self.websocket = (
            SmartWebSocketV2(
                self.smart_api.access_token,
                settings.API_KEY,
                settings.CLIENT_CODE,
                self.smart_api.feed_token,
                max_retry_attempt=0,
            )
        )

        self.websocket_connected = False

        # IMPORTANT:
        # SmartWebSocketV2 calls on_data with
        # (wsapp, message).

        self.websocket.on_data = (
            self._handle_websocket_data
        )

        self.websocket.on_open = (
            self._on_websocket_open
        )

        self.websocket.on_error = (
            self._on_websocket_error
        )

        self.websocket.on_close = (
            self._on_websocket_close
        )

        logger.info(
            "SmartWebSocketV2 callbacks configured."
        )

        await self._start_websocket()


    # ========================================================
    # RECOMPUTE ATM / STRIKES
    # ========================================================

    async def _recompute_strikes(
        self,
        force: bool = False,
    ):

        if not self.strikes_map and not self._stop.is_set():
            self._ensure_strikes_load_started()

        now = time.time()

        if (
            not force
            and (
                now
                - self.last_strike_recompute_ts
            )
            < settings.STRIKE_RECOMPUTE_SECONDS
        ):
            return

        loop = asyncio.get_running_loop()

        with self._state_lock:
            spot_rest_needed = (
                self.last_spot_tick_ts <= 0.0
                or (time.time() - self.last_spot_tick_ts) > 2.5
            )
            spot = self.current_spot

        if spot_rest_needed:
            try:

                spot = await asyncio.wait_for(
                    loop.run_in_executor(
                        None,
                        get_current_nifty_price,
                        self.smart_api,
                    ),
                    timeout=4.0,
                )

                fresh_spot = float(spot)
                if math.isfinite(fresh_spot) and fresh_spot > 0.0:
                    refresh_ts = time.time()
                    with self._state_lock:
                        if (
                            self.last_spot_tick_ts <= 0.0
                            or (refresh_ts - self.last_spot_tick_ts) > 2.5
                        ):
                            self.current_spot = fresh_spot
                            self.last_spot_tick_ts = refresh_ts

                            self._add_spot_history(
                                refresh_ts,
                                self.current_spot,
                            )
                            refreshed_spot = self.current_spot
                        else:
                            refreshed_spot = self.current_spot
                            spot = self.current_spot
                else:
                    raise ValueError(f"Invalid NIFTY spot price: {spot!r}")

                logger.info(
                    "ATM SPOT REFRESH | spot=%s",
                    refreshed_spot,
                )

            except Exception as exc:

                logger.warning(
                    "Unable to fetch NIFTY spot "
                    "during strike recompute: %s",
                    exc,
                )

                with self._state_lock:
                    spot = self.current_spot

        if spot is None:
            return

        atm = get_atm_strike(
            spot,
            settings.STRIKE_STEP,
        )

        with self._state_lock:
            is_mid_session_shift = self.current_atm is not None
            if (
                atm == self.current_atm
                and self.token_states
            ):

                self.last_strike_recompute_ts = now

                return

            target_strikes = (
                get_target_strikes(
                    spot,
                    settings.STRIKE_STEP,
                    settings.STRIKE_COUNT,
                )
            )

            new_states = {}
            newly_added_tokens: list[str] = []

            for strike in target_strikes:

                strike_tokens = (
                    self.strikes_map.get(
                        strike
                    )
                )

                if not strike_tokens:

                    logger.warning(
                        "No instrument found "
                        "for strike=%s",
                        strike,
                    )

                    continue

                for opt_type in (
                    "CE",
                    "PE",
                ):

                    token_info = (
                        strike_tokens.get(
                            opt_type
                        )
                    )

                    if not token_info:

                        logger.warning(
                            "No %s token for strike=%s",
                            opt_type,
                            strike,
                        )

                        continue

                    token = str(
                        token_info["token"]
                    )

                    existing = (
                        self.token_states.get(
                            token
                        )
                    )

                    if existing is None:
                        key = (strike, opt_type)
                        cached_hist = self.contract_history_map.get(key)
                        cached_open = self.day_open_oi_map.get(key)
                        cached_peak = self.peak_day_oi_map.get(key)
                        existing = TokenState(
                            strike,
                            opt_type,
                            token,
                            history=cached_hist if cached_hist is not None else deque(),
                            day_open_date=cached_open[0] if cached_open is not None else None,
                            day_open_oi=cached_open[1] if cached_open is not None else None,
                            peak_day_oi=(
                                cached_peak[1]
                                if cached_peak is not None
                                else (cached_open[1] if cached_open is not None else None)
                            ),
                        )
                        if cached_open is None and existing.day_open_oi is None:
                            newly_added_tokens.append(token)

                    new_states[token] = existing

            self.token_states = new_states

            self.current_atm = atm

            self.last_strike_recompute_ts = now
            recomputed_spot = self.current_spot

        logger.info(
            "Strikes recomputed. "
            "ATM=%s "
            "spot=%s "
            "tracked_tokens=%d",
            atm,
            recomputed_spot,
            len(new_states),
        )

        # ----------------------------------------------------
        # Re-subscribe after ATM/token changes.
        # ----------------------------------------------------

        if self.websocket_connected:

            await loop.run_in_executor(
                None,
                self._subscribe_websocket_tokens,
            )

        if is_mid_session_shift and newly_added_tokens and not self._stop.is_set():
            self._schedule_token_backfill(newly_added_tokens, loop=loop)


    # ========================================================
    # ONE MARKET DATA POLL
    # ========================================================

    async def _poll_once(self):

        with self._state_lock:
            if not self.token_states:
                return

            tokens = list(
                self.token_states.keys()
            )

        loop = asyncio.get_running_loop()

        # ----------------------------------------------------
        # Polling fallback & self-healing for NIFTY spot.
        #
        # WebSocket remains the primary tick source.
        # If the Spot token (99926000) goes silent for > 5.0s,
        # fetch live Spot LTP via REST and resubscribe WS.
        # ----------------------------------------------------

        poll_now = time.time()
        with self._state_lock:
            spot_age = (
                poll_now - self.last_spot_tick_ts
                if self.last_spot_tick_ts > 0.0
                else None
            )
            spot_stale = (
                self.last_spot_tick_ts <= 0.0
                or (poll_now - self.last_spot_tick_ts) > 5.0
            )
            should_resubscribe = (
                spot_stale
                and self.websocket is not None
                and self.websocket_connected
            )

        if spot_stale and not is_market_closed():
            if spot_age is not None:
                logger.warning(
                    "NIFTY Spot WebSocket silent for %.2fs (>5.0s); "
                    "fetching REST LTP and resubscribing token %s.",
                    spot_age,
                    getattr(settings, "NIFTY_INDEX_TOKEN", "99926000"),
                )

            try:

                spot = await asyncio.wait_for(
                    loop.run_in_executor(
                        None,
                        get_current_nifty_price,
                        self.smart_api,
                    ),
                    timeout=4.0,
                )

                fresh_spot = float(spot)
                if not math.isfinite(fresh_spot) or fresh_spot <= 0.0:
                    raise ValueError(f"Invalid NIFTY spot price: {spot!r}")

                fetch_ts = time.time()
                with self._state_lock:
                    # Guard against an in-flight REST response overwriting a
                    # live WebSocket Spot tick that arrived within 2.5s.
                    if (
                        self.last_spot_tick_ts <= 0.0
                        or (fetch_ts - self.last_spot_tick_ts) > 2.5
                    ):
                        self.current_spot = fresh_spot
                        self.last_spot_tick_ts = fetch_ts

                        self._add_spot_history(
                            fetch_ts,
                            self.current_spot,
                        )
                    poll_spot = self.current_spot

                logger.debug(
                    "NIFTY POLL FALLBACK | spot=%s",
                    poll_spot,
                )

            except Exception as exc:

                logger.warning(
                    "Unable to fetch live NIFTY spot: %s",
                    exc,
                )

            if should_resubscribe:
                now_mono = time.monotonic()
                recently_opened = (
                    self._last_ws_open_mono > 0.0
                    and (now_mono - self._last_ws_open_mono) < 20.0
                )
                if (
                    not recently_opened
                    and (now_mono - self._last_spot_resubscribe_mono) >= 20.0
                ):
                    self._last_spot_resubscribe_mono = now_mono
                    try:
                        await asyncio.wait_for(
                            loop.run_in_executor(
                                None,
                                self._subscribe_nifty_spot_token,
                            ),
                            timeout=5.0,
                        )
                    except asyncio.TimeoutError:
                        logger.warning(
                            "NIFTY spot resubscribe timed out after 5.0s; continuing poll loop."
                        )

        # ----------------------------------------------------
        # Poll option market data.
        #
        # This remains as a fallback/history builder.
        # ----------------------------------------------------

        try:

            resp = await asyncio.wait_for(
                loop.run_in_executor(
                    None,
                    lambda: self.smart_api.getMarketData(
                        mode="FULL",
                        exchangeTokens={
                            "NFO": tokens
                        },
                    ),
                ),
                timeout=2.5,
            )

        except asyncio.TimeoutError:

            with self._state_lock:
                atm_tokens = (
                    [
                        t
                        for t, s in self.token_states.items()
                        if self.current_atm is not None
                        and float(s.strike) == float(self.current_atm)
                    ]
                    if self.current_atm is not None
                    else []
                )

            if not atm_tokens:
                logger.warning(
                    "getMarketData timed out after 4.0s; skipping REST option batch for this cycle."
                )
                return

            logger.warning(
                "getMarketData timed out after 4.0s; trying lightweight 2-token ATM fallback (%d tokens).",
                len(atm_tokens),
            )
            try:
                resp = await asyncio.wait_for(
                    loop.run_in_executor(
                        None,
                        lambda: self.smart_api.getMarketData(
                            mode="FULL",
                            exchangeTokens={"NFO": atm_tokens},
                        ),
                    ),
                    timeout=2.0,
                )
            except asyncio.TimeoutError:
                logger.warning(
                    "ATM fallback getMarketData also timed out after 3.0s; skipping cycle."
                )
                return
            except Exception as exc:
                logger.warning(
                    "ATM fallback getMarketData failed: %s",
                    exc,
                )
                return

        except Exception as exc:

            logger.error(
                "getMarketData call failed: %s",
                exc,
            )

            await self._handle_possible_auth_error(
                exc
            )

            return

        if not isinstance(resp, dict) or not resp.get("status"):

            logger.error(
                "getMarketData returned error: %s",
                resp,
            )

            await self._handle_possible_auth_error(
                resp
            )

            return

        data_obj = resp.get("data")
        fetched = (
            data_obj.get("fetched", [])
            if isinstance(data_obj, dict)
            else []
        )
        if not isinstance(fetched, list):
            fetched = []

        now = time.time()

        with self._state_lock:
            ws_fresh = (
                self.last_ws_option_tick_ts > 0.0
                and (now - self.last_ws_option_tick_ts) < 10.0
            )
            ws_age = now - self.last_ws_option_tick_ts

        if ws_fresh:
            logger.debug(
                "Global WS fresh (age=%.2fs < 10s); only updating tokens with no history or no per-token WS tick.",
                ws_age,
            )

        with self._state_lock:
            for row in fetched:

                token = (
                    row.get("symbolToken")
                    or row.get("symboltoken")
                )

                if token is None:
                    continue

                token = str(token)

                state = (
                    self.token_states.get(
                        token
                    )
                )

                if state is None:
                    continue

                # When global WS is fresh, skip only if this token has history
                # AND its own WS tick is under 10s old (silent tokens refresh via REST).
                if (
                    ws_fresh
                    and state.history
                    and state.last_ws_tick_ts > 0.0
                    and (now - state.last_ws_tick_ts) < 10.0
                ):
                    continue

                # Never overwrite a fresher per-token WebSocket tick backward.
                if (
                    state.last_ws_tick_ts > 0.0
                    and (time.time() - state.last_ws_tick_ts) < 2.5
                ):
                    continue

                ltp = _extract_ltp(
                    row
                )

                oi = _extract_oi(
                    row
                )

                volume = _extract_volume(
                    row
                )

                if ltp is None:
                    continue

                if oi is None:

                    if state.history:
                        oi = state.history[-1].oi
                    else:
                        continue

                if volume is None:

                    if state.history:
                        volume = state.history[-1].volume
                    else:
                        volume = 0.0

                tick_ts = _extract_exch_feed_time(row, now)

                self._record_option_snapshot(
                    state,
                    Snapshot(
                        ts=tick_ts,
                        ltp=ltp,
                        oi=oi,
                        volume=volume,
                    ),
                    source="rest",
                )

        with self._state_lock:
            self._update_data_readiness()

        # Polling snapshot remains as a fallback.
        snapshot_payload = await asyncio.to_thread(
            self._build_snapshot_payload
        )
        await manager.broadcast(
            snapshot_payload
        )


    # ========================================================
    # AUTH ERROR HANDLER
    # ========================================================

    async def _handle_possible_auth_error(
        self,
        err,
    ):

        text = str(err).lower()

        if any(
            key in text
            for key in (
                "token",
                "auth",
                "session",
                "login",
            )
        ):

            logger.warning(
                "Possible auth issue detected, "
                "re-logging in."
            )

            try:

                await self._ensure_login()

            except Exception as exc:

                logger.error(
                    "Re-login failed: %s",
                    exc,
                )

        else:

            await asyncio.sleep(
                settings.POLL_INTERVAL_SECONDS
            )


    # ========================================================
    # MAIN FEED LOOP
    # ========================================================

    async def _try_ensure_login(
        self,
        context: str,
        retry_cooldown_seconds: float = 15.0,
    ) -> bool:
        now_mono = time.monotonic()
        if now_mono < self._next_login_retry_ts:
            return False
        try:
            await self._ensure_login()
            self._next_login_retry_ts = 0.0
            return True
        except Exception as exc:
            self._next_login_retry_ts = now_mono + retry_cooldown_seconds
            logger.error(
                "Broker login failed during %s (%s); retrying in %.0fs.",
                context,
                exc,
                retry_cooldown_seconds,
            )
            return False

    async def _run(self):

        logger.info(
            "OI feed engine started. "
            "poll_interval=%.2fs",
            settings.POLL_INTERVAL_SECONDS,
        )

        while not self._stop.is_set():

            loop_start = time.time()

            # ------------------------------------------------
            # Safety-net re-login
            # ------------------------------------------------

            if (
                time.time()
                - self.last_login_ts
                > settings.RELOGIN_INTERVAL_SECONDS
            ):

                await self._try_ensure_login("scheduled relogin")

            # ------------------------------------------------
            # Automatic WebSocket reconnect with backoff (10s -> 20s)
            # (keeps 30s override when set by explicit 429/limit errors)
            # ------------------------------------------------

            if (
                not self.websocket_connected
                and not self._stop.is_set()
                and is_market_live()
            ):
                now_reconnect = time.monotonic()
                if now_reconnect >= self._next_ws_reconnect_ts:
                    backoff = max(10.0, self._ws_reconnect_backoff)
                    self._next_ws_reconnect_ts = now_reconnect + backoff
                    if self._ws_reconnect_backoff < 30.0:
                        self._ws_reconnect_backoff = min(20.0, max(10.0, backoff * 1.5))
                    logger.warning(
                        "SmartWebSocketV2 disconnected during market session; "
                        "attempting reconnect (next backoff=%.1fs).",
                        self._ws_reconnect_backoff,
                    )
                    if self._recreate_websocket():
                        await self._start_websocket()
                    else:
                        await self._try_ensure_login("ws reconnect")
            elif (
                self.websocket_connected
                and not self._stop.is_set()
                and is_market_live()
            ):
                now_mono = time.monotonic()
                if self._ws_lag_started_mono > 0.0:
                    lag_duration = now_mono - self._ws_lag_started_mono
                    since_fresh = (
                        now_mono - self._last_fresh_ws_mono
                        if self._last_fresh_ws_mono > 0.0
                        else lag_duration
                    )
                    if (
                        lag_duration >= 10.0
                        and since_fresh >= 10.0
                        and now_mono >= self._next_ws_reconnect_ts
                    ):
                        cooldown = min(20.0, max(10.0, self._ws_lag_reconnect_backoff))
                        self._next_ws_reconnect_ts = now_mono + cooldown
                        self._ws_lag_reconnect_backoff = min(20.0, max(10.0, cooldown * 1.5))
                        logger.warning(
                            "WebSocket ticks lagged >15s for %.1fs with no fresh tick; "
                            "forcing reconnect (cooldown=%.1fs, next backoff=%.1fs).",
                            lag_duration,
                            cooldown,
                            self._ws_lag_reconnect_backoff,
                        )
                        self._ws_lag_started_mono = 0.0
                        self._ws_fresh_since_mono = 0.0
                        self.websocket_connected = False
                        if self._recreate_websocket():
                            await self._start_websocket()
                        else:
                            await self._try_ensure_login("ws lag reconnect")
                elif (
                    self._last_ws_open_mono > 0.0
                    and (now_mono - self._last_ws_open_mono) >= 20.0
                    and now_mono >= self._next_ws_reconnect_ts
                ):
                    since_fresh = (
                        now_mono - self._last_fresh_ws_mono
                        if self._last_fresh_ws_mono > 0.0
                        else (now_mono - self._last_ws_open_mono)
                    )
                    last_pong = getattr(self.websocket, "last_pong_timestamp", None)
                    pong_age = (
                        time.time() - float(last_pong)
                        if isinstance(last_pong, (int, float))
                        and not isinstance(last_pong, bool)
                        and last_pong > 0.0
                        else None
                    )
                    pong_stale = pong_age is None or pong_age >= 20.0
                    if since_fresh >= 20.0 and pong_stale:
                        cooldown = min(20.0, max(10.0, self._ws_lag_reconnect_backoff))
                        self._next_ws_reconnect_ts = now_mono + cooldown
                        self._ws_lag_reconnect_backoff = min(20.0, max(10.0, cooldown * 1.5))
                        logger.warning(
                            "WebSocket silent for %.1fs (pong_age=%s); "
                            "forcing reconnect (cooldown=%.1fs, next backoff=%.1fs).",
                            since_fresh,
                            f"{pong_age:.1f}s" if pong_age is not None else "none",
                            cooldown,
                            self._ws_lag_reconnect_backoff,
                        )
                        self._ws_lag_started_mono = 0.0
                        self._ws_fresh_since_mono = 0.0
                        self.websocket_connected = False
                        if self._recreate_websocket():
                            await self._start_websocket()
                        else:
                            await self._try_ensure_login("ws silent reconnect")

            # ------------------------------------------------
            # Recalculate ATM / strikes
            # ------------------------------------------------

            await self._recompute_strikes()

            # ------------------------------------------------
            # Poll fallback
            # ------------------------------------------------

            await self._poll_once()

            if time.time() - self.last_cache_save_ts >= CACHE_SAVE_INTERVAL_SECONDS:
                loop = asyncio.get_running_loop()
                await loop.run_in_executor(None, self._save_session_cache)
                self.last_cache_save_ts = time.time()

            elapsed = (
                time.time()
                - loop_start
            )

            poll_interval = (
                30.0
                if is_market_closed()
                else settings.POLL_INTERVAL_SECONDS
            )
            sleep_for = max(
                0.0,
                poll_interval
                - elapsed,
            )

            try:

                await asyncio.wait_for(
                    self._stop.wait(),
                    timeout=sleep_for,
                )

            except asyncio.TimeoutError:
                pass


    # ========================================================
    # START
    # ========================================================

    async def _run_backfill_background(self) -> None:
        try:
            await asyncio.to_thread(self._backfill_intraday_history_sync)
            await asyncio.to_thread(self._save_session_cache)
            self.last_cache_save_ts = time.time()
        except Exception as exc:
            logger.warning("Background historical backfill failed: %s", exc)

    def _schedule_token_backfill(
        self,
        tokens: list[str],
        *,
        loop: asyncio.AbstractEventLoop | None = None,
    ) -> asyncio.Task | None:
        if self.smart_api is None or not hasattr(self.smart_api, "getCandleData"):
            return None
        with self._state_lock:
            to_backfill = [
                str(tok)
                for tok in tokens
                if str(tok) not in self._backfill_in_flight_tokens
            ]
            if not to_backfill:
                return None
            self._backfill_in_flight_tokens.update(to_backfill)

        target_set = set(to_backfill)

        async def _run_targeted() -> None:
            current_task = asyncio.current_task()
            try:
                await asyncio.to_thread(
                    self._backfill_intraday_history_sync,
                    target_set,
                )
                await asyncio.to_thread(self._save_session_cache)
                self.last_cache_save_ts = time.time()
            except Exception as exc:
                logger.warning(
                    "Targeted mid-session backfill failed for tokens=%s: %s",
                    sorted(target_set),
                    exc,
                )
            finally:
                with self._state_lock:
                    self._backfill_in_flight_tokens.difference_update(target_set)
                    if current_task is not None:
                        self._token_backfill_tasks.discard(current_task)

        target_loop = loop or asyncio.get_running_loop()
        task = target_loop.create_task(
            _run_targeted(),
            name=f"oi-backfill-targeted-{len(target_set)}",
        )
        with self._state_lock:
            self._token_backfill_tasks.add(task)
        return task

    async def _load_strikes_map_background(self) -> None:
        try:
            loaded = await asyncio.to_thread(
                load_nifty_option_tokens,
                settings.EXPIRY_STR,
            )
            if not loaded:
                return
            with self._state_lock:
                self.strikes_map = loaded
            self._next_strikes_load_ts = 0.0
            logger.info(
                "Populated strikes_map with %d strikes for expiry=%s.",
                len(loaded),
                settings.EXPIRY_STR,
            )
            if not self._stop.is_set():
                await self._recompute_strikes(force=True)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self._next_strikes_load_ts = time.monotonic() + 45.0
            logger.error(
                "Failed to load NIFTY option tokens for expiry=%s: %s (retrying in 45s)",
                settings.EXPIRY_STR,
                exc,
            )

    def _ensure_strikes_load_started(self) -> None:
        if self._strikes_load_task is None or self._strikes_load_task.done():
            if time.monotonic() < self._next_strikes_load_ts:
                return
            self._strikes_load_task = asyncio.create_task(
                self._load_strikes_map_background(),
                name="oi-load-strikes",
            )

    async def start(self):

        self._load_session_cache()
        self._hydrate_journal_cooldowns()

        await self._ensure_login()

        self._ensure_strikes_load_started()
        try:
            await asyncio.wait_for(
                asyncio.shield(self._strikes_load_task),
                timeout=45.0,
            )
        except asyncio.TimeoutError:
            logger.warning(
                "load_nifty_option_tokens still running after 45.0s for expiry=%s; "
                "continuing startup while keeping background load alive.",
                settings.EXPIRY_STR,
            )

        if self.strikes_map:
            await self._recompute_strikes(
                force=True
            )

        await asyncio.to_thread(self._save_session_cache)
        self.last_cache_save_ts = time.time()

        self._backfill_task = asyncio.create_task(
            self._run_backfill_background(),
            name="oi-backfill",
        )

        self._run_task = asyncio.create_task(
            self._run(),
            name="oi-feed-loop",
        )

        logger.info(
            "NIFTY OI Live Feed engine started."
        )


    # ========================================================
    # STOP
    # ========================================================

    def stop(self, *, save_cache: bool = True):

        self._stop.set()
        with self._broadcast_lock:
            if self._broadcast_timer is not None:
                self._broadcast_timer.cancel()
                self._broadcast_timer = None
        with self._fast_tick_lock:
            if self._fast_tick_timer is not None:
                self._fast_tick_timer.cancel()
                self._fast_tick_timer = None

        self._ws_generation += 1
        self._retire_websocket(self.websocket, context="shutdown")

        self.websocket_connected = False
        if save_cache:
            self._save_session_cache()

        logger.info(
            "NIFTY OI Live Feed engine stopped."
        )

    async def stop_async(self, timeout: float = 3.0) -> None:
        """
        Stop loops, close the SmartWebSocketV2 connection immediately, and
        cancel background asyncio tasks with a short timeout so uvicorn exits
        cleanly without waiting on the default executor.
        """
        self.stop(save_cache=False)
        await asyncio.to_thread(self._save_session_cache)

        with self._state_lock:
            targeted_tasks = list(self._token_backfill_tasks)
        tasks = [
            task
            for task in (
                self._run_task,
                self._backfill_task,
                self._strikes_load_task,
                *targeted_tasks,
            )
            if task is not None and not task.done()
        ]
        for task in tasks:
            task.cancel()

        if tasks:
            try:
                await asyncio.wait_for(
                    asyncio.gather(*tasks, return_exceptions=True),
                    timeout=timeout,
                )
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass

        self._run_task = None
        self._backfill_task = None
        self._strikes_load_task = None
        with self._state_lock:
            self._token_backfill_tasks.clear()
            self._backfill_in_flight_tokens.clear()


# ============================================================
# GLOBAL ENGINE INSTANCE
# ============================================================

engine = OiFeedEngine()