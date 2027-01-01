from __future__ import annotations

import logging
import math
import time
from dataclasses import dataclass, field
from datetime import datetime, time as dt_time, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("oi_app.signal_engine")

IST_TZ = timezone(timedelta(hours=5, minutes=30))
ORB_START_TIME = dt_time(9, 15)
ORB_END_TIME = dt_time(9, 30)
ENTRY_CUTOFF_TIME = dt_time(15, 10)


# ============================================================
# CONSTANTS & TYPES
# ============================================================

DIRECTION_STRONG_BULLISH = "STRONG_BULLISH"
DIRECTION_BULLISH = "BULLISH"
DIRECTION_EARLY_BULLISH = "EARLY_BULLISH"
DIRECTION_NEUTRAL = "NEUTRAL"
DIRECTION_EARLY_BEARISH = "EARLY_BEARISH"
DIRECTION_BEARISH = "BEARISH"
DIRECTION_STRONG_BEARISH = "STRONG_BEARISH"
DIRECTION_CONFLICT = "CONFLICT"

BIAS_BULLISH = "BULLISH"
BIAS_BEARISH = "BEARISH"
BIAS_NEUTRAL = "NEUTRAL"

RVOL_LOW = "LOW"
RVOL_NORMAL = "NORMAL"
RVOL_ELEVATED = "ELEVATED"
RVOL_STRONG = "STRONG"
RVOL_EXCEPTIONAL = "EXCEPTIONAL"

OI_TREND_ACCELERATING = "ACCELERATING"
OI_TREND_DECELERATING = "DECELERATING"
OI_TREND_STEADY = "STEADY"
OI_TREND_FLAT = "FLAT"

OI_PERSISTENCE_HIGH = "HIGH"
OI_PERSISTENCE_MODERATE = "MODERATE"
OI_PERSISTENCE_LOW = "LOW"
OI_PERSISTENCE_NONE = "NONE"


# ============================================================
# CONFIGURATION
# ============================================================

@dataclass(frozen=True)
class SignalEngineConfig:
    # --------------------------------------------------------
    # Timeframe Windows (Seconds)
    # --------------------------------------------------------
    WINDOW_1M_SECONDS: float = 60.0
    WINDOW_3M_SECONDS: float = 180.0
    WINDOW_5M_SECONDS: float = 300.0

    # Historical lookback for baseline calculations
    RVOL_LOOKBACK_SECONDS: float = 900.0
    STALE_DATA_THRESHOLD_SECONDS: float = 120.0

    # --------------------------------------------------------
    # Price Impulse Thresholds (Points on NIFTY)
    # --------------------------------------------------------
    MIN_1M_PRICE_MOVE: float = 3.0
    STRONG_1M_PRICE_MOVE: float = 7.0

    MIN_3M_PRICE_MOVE: float = 5.0
    STRONG_3M_PRICE_MOVE: float = 12.0
    EXPLOSIVE_3M_PRICE_MOVE: float = 20.0

    MIN_5M_PRICE_MOVE: float = 8.0
    STRONG_5M_PRICE_MOVE: float = 18.0

    # --------------------------------------------------------
    # Relative Volume Thresholds
    # --------------------------------------------------------
    RVOL_LOW_THRESHOLD: float = 0.70
    RVOL_NORMAL_THRESHOLD: float = 1.20
    RVOL_ELEVATED_THRESHOLD: float = 1.50
    RVOL_STRONG_THRESHOLD: float = 2.00

    # --------------------------------------------------------
    # OI Thresholds (Contract Level & Aggregate)
    # --------------------------------------------------------
    MIN_OI_CHANGE_PCT: float = 0.10
    STRONG_OI_CHANGE_PCT: float = 0.50
    EXPLOSIVE_OI_CHANGE_PCT: float = 1.00

    # Minimum consecutive ticks of matching OI delta for persistence
    PERSISTENCE_TICK_WINDOW: int = 4
    MIN_PERSISTENCE_SCORE_HIGH: float = 0.75
    MIN_PERSISTENCE_SCORE_MODERATE: float = 0.50

    # --------------------------------------------------------
    # Component Scoring Weights (Max Points Sum = 100)
    # --------------------------------------------------------
    WEIGHT_5M_STRUCTURE: float = 25.0
    WEIGHT_3M_IMPULSE: float = 25.0
    WEIGHT_1M_EXECUTION: float = 20.0
    WEIGHT_OI_FLOW: float = 15.0
    WEIGHT_RELATIVE_VOLUME: float = 15.0

    # Strike Distance Weights from ATM
    STRIKE_WEIGHT_ATM: float = 3.0
    STRIKE_WEIGHT_STEP_1: float = 2.0  # ATM ± 50
    STRIKE_WEIGHT_STEP_2: float = 1.5  # ATM ± 100
    STRIKE_WEIGHT_STEP_3: float = 1.0  # ATM ± 150

    # Dual-VWAP & Straddle Decay Chop Filter
    SPOT_EMA_PERIOD: int = 20
    SPOT_ADX_PERIOD: int = 14
    SPOT_ADX_MIN: float = 18.0
    EARLY_MOMENTUM_MIN_ADX: float = 15.0
    EARLY_MOMENTUM_ADX_MIN_RVOL: float = 1.5
    OPTION_MIN_RVOL_RATIO: float = 1.0
    OPTION_VWAP_MAX_EXTENSION_PCT: float = 20.0
    OPTION_VWAP_HIGH_RVOL_MAX_EXTENSION_PCT: float = 22.0
    OPTION_VWAP_HIGH_RVOL_THRESHOLD: float = 2.0
    ORB_EARLY_MOMENTUM_BYPASS_ENABLED: bool = True
    ORB_EARLY_MOMENTUM_MIN_RVOL: float = 1.5
    STRIKE_STEP: int = 50
    STRADDLE_DECAY_BLOCK_ENABLED: bool = True
    NIFTY_LOT_SIZE: int = 65
    DEFAULT_LOTS: int = 1
    MAX_OPTION_SL_PCT: float = 0.15


DEFAULT_CONFIG = SignalEngineConfig()


# ============================================================
# DATA STRUCTURES
# ============================================================

@dataclass
class SpotTimeframeMetric:
    direction: str  # BULLISH, BEARISH, NEUTRAL
    change: float
    change_pct: float
    strength: str  # LOW, NORMAL, STRONG, EXPLOSIVE
    score: float
    max_score: float
    is_ready: bool


@dataclass
class OiFlowMetric:
    bias: str  # BULLISH, BEARISH, NEUTRAL
    change_pct: float
    acceleration: str  # ACCELERATING, DECELERATING, STEADY, FLAT
    acceleration_val: float
    persistence: str  # HIGH, MODERATE, LOW, NONE
    persistence_score: float  # 0.0 to 1.0
    score: float
    max_score: float
    reason: str


@dataclass
class RelativeVolumeMetric:
    ratio: float
    level: str  # LOW, NORMAL, ELEVATED, STRONG, EXCEPTIONAL
    score: float
    max_score: float
    current_volume: float
    baseline_volume: float


@dataclass
class MarketSignalResult:
    direction: str  # EARLY_BULLISH, BULLISH, STRONG_BULLISH, etc.
    bias: str  # BULLISH, BEARISH, NEUTRAL
    score: float  # 0 to 100
    confidence: float  # 0 to 100 (%)
    structure5m: Dict[str, Any]
    impulse3m: Dict[str, Any]
    execution1m: Dict[str, Any]
    alignment: str
    oiFlow: Dict[str, Any]
    relativeVolume: Dict[str, Any]
    reason: str
    breakdown: Dict[str, float]
    dualVwapConfirmation: Dict[str, Any] = field(default_factory=dict)
    straddleMonitor: Dict[str, Any] = field(default_factory=dict)
    recommendedContract: Optional[Dict[str, Any]] = None
    orbHigh: Optional[float] = None
    orbLow: Optional[float] = None
    orbStatus: str = "FORMING"
    preBreakoutCoil: bool = False


# ============================================================
# SAFE ACCESSORS & TIMEFRAME SNAPSHOT SEARCH
# ============================================================

def _safe_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        num = float(val)
        if math.isnan(num) or math.isinf(num):
            return None
        return num
    except (TypeError, ValueError):
        return None


def _find_snapshot_near_time(
    history: Any,
    target_seconds_ago: float,
    current_time: Optional[float] = None,
) -> Optional[Any]:
    """
    Find the historical observation closest to (now - target_seconds_ago).
    Correctly accounts for irregular tick arrival and gaps.
    """
    snaps = list(history)
    if not snaps:
        return None

    now_ts = current_time
    if now_ts is None:
        last_snap = snaps[-1]
        now_ts = getattr(last_snap, "ts", getattr(last_snap, "timestamp", None))
        if now_ts is None:
            now_ts = time.time()

    target_ts = now_ts - target_seconds_ago
    best_snap = None
    smallest_diff = float("inf")

    for s in snaps:
        s_ts = getattr(s, "ts", getattr(s, "timestamp", None))
        if s_ts is None:
            continue
        diff = abs(s_ts - target_ts)
        if s_ts <= target_ts + 5.0:  # Allow 5s tolerance
            if diff < smallest_diff:
                smallest_diff = diff
                best_snap = s

    # Fallback to the first element if target is older than all available history
    if best_snap is None and snaps:
        first_ts = getattr(snaps[0], "ts", getattr(snaps[0], "timestamp", None))
        if first_ts is not None and first_ts <= target_ts + 10.0:
            best_snap = snaps[0]

    return best_snap


# ============================================================
# 1. SPOT PRICE IMPULSE & STRUCTURE (5M / 3M / 1M)
# ============================================================

def calculate_spot_metric(
    spot_history: Any,
    window_seconds: float,
    min_move: float,
    strong_move: float,
    max_weight: float,
    current_time: Optional[float] = None,
) -> SpotTimeframeMetric:
    """
    Calculate price change, % change, direction, and score for a given window.
    """
    snaps = list(spot_history)
    if len(snaps) < 2:
        return SpotTimeframeMetric(
            direction=BIAS_NEUTRAL,
            change=0.0,
            change_pct=0.0,
            strength="NONE",
            score=0.0,
            max_score=max_weight,
            is_ready=False,
        )

    latest = snaps[-1]
    latest_price = _safe_float(getattr(latest, "price", getattr(latest, "ltp", None)))
    latest_ts = _safe_float(getattr(latest, "ts", getattr(latest, "timestamp", None)))

    if latest_price is None or latest_ts is None:
        return SpotTimeframeMetric(
            direction=BIAS_NEUTRAL,
            change=0.0,
            change_pct=0.0,
            strength="NONE",
            score=0.0,
            max_score=max_weight,
            is_ready=False,
        )

    now_ts = current_time if current_time is not None else latest_ts
    prior = _find_snapshot_near_time(snaps, window_seconds, now_ts)

    if prior is None or prior is latest:
        return SpotTimeframeMetric(
            direction=BIAS_NEUTRAL,
            change=0.0,
            change_pct=0.0,
            strength="WARMING_UP",
            score=0.0,
            max_score=max_weight,
            is_ready=False,
        )

    prior_price = _safe_float(getattr(prior, "price", getattr(prior, "ltp", None)))
    prior_ts = _safe_float(getattr(prior, "ts", getattr(prior, "timestamp", None)))

    if prior_price is None or prior_ts is None:
        return SpotTimeframeMetric(
            direction=BIAS_NEUTRAL,
            change=0.0,
            change_pct=0.0,
            strength="NONE",
            score=0.0,
            max_score=max_weight,
            is_ready=False,
        )

    elapsed = latest_ts - prior_ts
    if elapsed < window_seconds * 0.6:
        is_ready = False
    else:
        is_ready = True

    change = round(latest_price - prior_price, 2)
    change_pct = round((change / prior_price) * 100, 3) if prior_price > 0 else 0.0

    abs_change = abs(change)
    if abs_change < min_move:
        direction = BIAS_NEUTRAL
        strength = "NORMAL"
        score = round((abs_change / max(1e-5, min_move)) * (max_weight * 0.4), 1)
    else:
        direction = BIAS_BULLISH if change > 0 else BIAS_BEARISH
        if abs_change >= strong_move * 1.5:
            strength = "EXPLOSIVE"
            score = max_weight
        elif abs_change >= strong_move:
            strength = "STRONG"
            score = round(max_weight * 0.9, 1)
        else:
            strength = "NORMAL"
            progress = (abs_change - min_move) / max(1e-5, (strong_move - min_move))
            score = round((max_weight * 0.5) + (progress * max_weight * 0.35), 1)

    return SpotTimeframeMetric(
        direction=direction,
        change=change,
        change_pct=change_pct,
        strength=strength,
        score=score,
        max_score=max_weight,
        is_ready=is_ready,
    )


# ============================================================
# 2. OI PARTICIPATION, ACCELERATION & PERSISTENCE
# ============================================================

def calculate_contract_oi_metrics(
    history: Any,
    config: SignalEngineConfig = DEFAULT_CONFIG,
) -> Dict[str, Any]:
    """
    Calculate OI metrics for a single option contract:
    - oiChange, oiChangePct
    - oiAcceleration
    - oiPersistence, oiPersistenceScore
    - oiTrend, oiStrength
    """
    snaps = list(history)
    if len(snaps) < 2:
        return {
            "oiChange": 0.0,
            "oiChangePct": 0.0,
            "oiAcceleration": 0.0,
            "oiTrend": OI_TREND_FLAT,
            "oiStrength": "LOW",
            "oiPersistence": OI_PERSISTENCE_NONE,
            "oiPersistenceScore": 0.0,
        }

    latest = snaps[-1]
    latest_oi = _safe_float(getattr(latest, "oi", None))
    latest_ts = _safe_float(getattr(latest, "ts", None))

    if latest_oi is None or latest_ts is None:
        return {
            "oiChange": 0.0,
            "oiChangePct": 0.0,
            "oiAcceleration": 0.0,
            "oiTrend": OI_TREND_FLAT,
            "oiStrength": "LOW",
            "oiPersistence": OI_PERSISTENCE_NONE,
            "oiPersistenceScore": 0.0,
        }

    # 1-minute window
    prior_1m = _find_snapshot_near_time(snaps, config.WINDOW_1M_SECONDS, latest_ts)
    if prior_1m is None or prior_1m is latest:
        prior_1m = snaps[0]

    prior_oi_val = _safe_float(getattr(prior_1m, "oi", None))
    prior_oi_1m = prior_oi_val if prior_oi_val is not None else latest_oi
    oi_change_1m = latest_oi - prior_oi_1m
    oi_change_pct = round((oi_change_1m / prior_oi_1m) * 100, 3) if prior_oi_1m > 0 else 0.0

    # 5-minute OI change with up to 480s (8m) backward fallback when OI == 0
    # between exchange OI broadcast intervals (price remains strictly anchored to 300s).
    prior_5m = _find_snapshot_near_time(snaps, config.WINDOW_5M_SECONDS, latest_ts)
    if prior_5m is None or prior_5m is latest:
        prior_5m = snaps[0]
    prior_oi_5m_val = _safe_float(getattr(prior_5m, "oi", None))
    prior_oi_5m = prior_oi_5m_val if prior_oi_5m_val is not None else latest_oi
    oi_chg_5m = latest_oi - prior_oi_5m
    if oi_chg_5m == 0.0 and len(snaps) >= 2:
        prior_5m_ts = _safe_float(getattr(prior_5m, "ts", None))
        fallback_cutoff_5m = latest_ts - 480.0
        for candidate in reversed(snaps):
            if candidate is latest:
                continue
            cand_ts = _safe_float(getattr(candidate, "ts", None))
            if cand_ts is not None and cand_ts < fallback_cutoff_5m:
                break
            if prior_5m_ts is not None and cand_ts is not None and cand_ts > prior_5m_ts:
                continue
            cand_oi = _safe_float(getattr(candidate, "oi", None))
            if cand_oi is not None and cand_oi != latest_oi:
                oi_chg_5m = latest_oi - cand_oi
                break

    # Acceleration: compare recent 30s rate vs preceding 30s rate
    mid_snap = _find_snapshot_near_time(snaps, 30.0, latest_ts)
    early_snap = _find_snapshot_near_time(snaps, 60.0, latest_ts)

    oi_accel = 0.0
    if mid_snap is not None and early_snap is not None:
        mid_oi_val = _safe_float(getattr(mid_snap, "oi", None))
        mid_oi = mid_oi_val if mid_oi_val is not None else latest_oi
        early_oi_val = _safe_float(getattr(early_snap, "oi", None))
        early_oi = early_oi_val if early_oi_val is not None else mid_oi

        mid_ts = getattr(mid_snap, "ts", latest_ts - 30.0)
        early_ts = getattr(early_snap, "ts", latest_ts - 60.0)

        dt_recent = max(1.0, latest_ts - mid_ts)
        dt_prior = max(1.0, mid_ts - early_ts)

        rate_recent = (latest_oi - mid_oi) / dt_recent
        rate_prior = (mid_oi - early_oi) / dt_prior
        oi_accel = round(rate_recent - rate_prior, 2)

    # Persistence: check consistency of OI delta direction matching the 1M move
    recent_ticks = snaps[-config.PERSISTENCE_TICK_WINDOW:] if len(snaps) >= config.PERSISTENCE_TICK_WINDOW else snaps
    deltas = []
    for i in range(1, len(recent_ticks)):
        prev_tick_oi = _safe_float(getattr(recent_ticks[i - 1], "oi", None))
        curr_tick_oi = _safe_float(getattr(recent_ticks[i], "oi", None))
        if prev_tick_oi is not None and curr_tick_oi is not None:
            deltas.append(curr_tick_oi - prev_tick_oi)

    if len(deltas) >= 2:
        if oi_change_1m > 0:
            matching_count = sum(1 for d in deltas if d > 0)
        elif oi_change_1m < 0:
            matching_count = sum(1 for d in deltas if d < 0)
        else:
            matching_count = sum(1 for d in deltas if d == 0)
        total_deltas = len(deltas)
        persistence_score = round(matching_count / total_deltas, 2)
    else:
        persistence_score = 0.0

    if persistence_score >= config.MIN_PERSISTENCE_SCORE_HIGH:
        persistence = OI_PERSISTENCE_HIGH
    elif persistence_score >= config.MIN_PERSISTENCE_SCORE_MODERATE:
        persistence = OI_PERSISTENCE_MODERATE
    elif persistence_score > 0.0:
        persistence = OI_PERSISTENCE_LOW
    else:
        persistence = OI_PERSISTENCE_NONE

    abs_pct = abs(oi_change_pct)
    if oi_accel > 50.0 and abs_pct >= config.MIN_OI_CHANGE_PCT:
        trend = OI_TREND_ACCELERATING
    elif oi_accel < -50.0 and abs_pct >= config.MIN_OI_CHANGE_PCT:
        trend = OI_TREND_DECELERATING
    elif abs_pct >= config.MIN_OI_CHANGE_PCT:
        trend = OI_TREND_STEADY
    else:
        trend = OI_TREND_FLAT

    if abs_pct >= config.EXPLOSIVE_OI_CHANGE_PCT:
        strength = "EXPLOSIVE"
    elif abs_pct >= config.STRONG_OI_CHANGE_PCT:
        strength = "STRONG"
    elif abs_pct >= config.MIN_OI_CHANGE_PCT:
        strength = "NORMAL"
    else:
        strength = "LOW"

    return {
        "oiChange": round(oi_change_1m, 2),
        "oiChange5m": round(oi_chg_5m, 2),
        "oiChangePct": oi_change_pct,
        "oiAcceleration": oi_accel,
        "oiTrend": trend,
        "oiStrength": strength,
        "oiPersistence": persistence,
        "oiPersistenceScore": persistence_score,
    }


# ============================================================
# 3. RELATIVE VOLUME (RVOL) ENGINE
# ============================================================

def calculate_relative_volume(
    history: Any,
    window_seconds: float = 60.0,
    lookback_seconds: float = 900.0,
    config: SignalEngineConfig = DEFAULT_CONFIG,
) -> RelativeVolumeMetric:
    """
    Calculate incremental volume for the current window and compare against
    the historical non-overlapping window baseline (SmartAPI cumulative volume safe).
    """
    snaps = list(history)
    max_weight = config.WEIGHT_RELATIVE_VOLUME

    if len(snaps) < 2:
        return RelativeVolumeMetric(
            ratio=1.0,
            level=RVOL_NORMAL,
            score=round(max_weight * 0.5, 1),
            max_score=max_weight,
            current_volume=0.0,
            baseline_volume=0.0,
        )

    latest = snaps[-1]
    latest_vol = _safe_float(getattr(latest, "volume", None))
    latest_ts = _safe_float(getattr(latest, "ts", None))

    if latest_vol is None or latest_ts is None:
        return RelativeVolumeMetric(
            ratio=1.0,
            level=RVOL_NORMAL,
            score=round(max_weight * 0.5, 1),
            max_score=max_weight,
            current_volume=0.0,
            baseline_volume=0.0,
        )

    prior = _find_snapshot_near_time(snaps, window_seconds, latest_ts)
    if prior is None or prior is latest:
        prior = snaps[0]

    prior_vol = _safe_float(getattr(prior, "volume", None))
    prior_ts = _safe_float(getattr(prior, "ts", None))
    if prior_vol is None:
        prior_vol = latest_vol

    if latest_vol < prior_vol:
        current_incremental = 0.0
    else:
        elapsed_curr = (latest_ts - prior_ts) if prior_ts is not None else window_seconds
        scale_curr = max(1.0, elapsed_curr / max(1.0, window_seconds))
        current_incremental = (latest_vol - prior_vol) / scale_curr

    # Build non-overlapping per-minute incremental volume deltas over lookback_seconds.
    # Excludes zero/negative deltas (warmup gaps / volume resets).
    cutoff_ts = latest_ts - lookback_seconds
    bucket_last: Dict[int, Tuple[float, float]] = {}
    for s in snaps[:-1]:
        s_ts = _safe_float(getattr(s, "ts", None))
        s_vol = _safe_float(getattr(s, "volume", None))
        if s_ts is None or s_vol is None or s_ts < cutoff_ts - window_seconds:
            continue
        b_idx = int(s_ts // max(1.0, window_seconds))
        prev_b = bucket_last.get(b_idx)
        if prev_b is None or s_ts >= prev_b[0]:
            bucket_last[b_idx] = (s_ts, s_vol)

    historical_windows: List[float] = []
    sorted_buckets = sorted(bucket_last.items(), key=lambda kv: kv[0])
    for idx in range(1, len(sorted_buckets)):
        prev_ts, prev_vol = sorted_buckets[idx - 1][1]
        curr_ts, curr_vol = sorted_buckets[idx][1]
        if curr_ts < cutoff_ts or curr_vol <= prev_vol:
            continue
        dt_s = curr_ts - prev_ts
        if dt_s <= 0.0:
            continue
        rate = (curr_vol - prev_vol) / max(1.0, dt_s / max(1.0, window_seconds))
        if rate > 0.0:
            historical_windows.append(rate)

    if len(historical_windows) >= 3:
        # Use median so isolated backfill/gap transition spikes cannot blow up the baseline.
        sorted_hw = sorted(historical_windows)
        mid = len(sorted_hw) // 2
        if len(sorted_hw) % 2 == 1:
            baseline = sorted_hw[mid]
        else:
            baseline = (sorted_hw[mid - 1] + sorted_hw[mid]) / 2.0
    else:
        baseline = current_incremental if current_incremental > 0 else 1.0

    raw_ratio = (current_incremental / baseline) if baseline > 0 else 1.0
    ratio = round(min(10.0, raw_ratio), 2)

    if ratio < config.RVOL_LOW_THRESHOLD:
        level = RVOL_LOW
        score = round(max_weight * 0.3, 1)
    elif ratio < config.RVOL_NORMAL_THRESHOLD:
        level = RVOL_NORMAL
        score = round(max_weight * 0.6, 1)
    elif ratio < config.RVOL_ELEVATED_THRESHOLD:
        level = RVOL_ELEVATED
        score = round(max_weight * 0.8, 1)
    elif ratio < config.RVOL_STRONG_THRESHOLD:
        level = RVOL_STRONG
        score = round(max_weight * 0.95, 1)
    else:
        level = RVOL_EXCEPTIONAL
        score = max_weight

    return RelativeVolumeMetric(
        ratio=ratio,
        level=level,
        score=score,
        max_score=max_weight,
        current_volume=round(current_incremental, 2),
        baseline_volume=round(baseline, 2),
    )


# ============================================================
# 4. OPTION-SIDE AGGREGATE OI FLOW & CONTEXT
# ============================================================

def evaluate_aggregate_oi_flow(
    token_states: Dict[str, Any],
    atm_strike: Optional[float],
    config: SignalEngineConfig = DEFAULT_CONFIG,
) -> Tuple[OiFlowMetric, RelativeVolumeMetric]:
    """
    Synthesize option-side participation:
    Combines CE & PE price action, OI change, OI acceleration, and relative volume
    weighted by distance to ATM strike.
    """
    max_weight = config.WEIGHT_OI_FLOW
    if not token_states or atm_strike is None:
        return (
            OiFlowMetric(
                bias=BIAS_NEUTRAL,
                change_pct=0.0,
                acceleration=OI_TREND_FLAT,
                acceleration_val=0.0,
                persistence=OI_PERSISTENCE_NONE,
                persistence_score=0.0,
                score=0.0,
                max_score=max_weight,
                reason="Waiting for option chain data.",
            ),
            RelativeVolumeMetric(
                ratio=1.0,
                level=RVOL_NORMAL,
                score=round(config.WEIGHT_RELATIVE_VOLUME * 0.5, 1),
                max_score=config.WEIGHT_RELATIVE_VOLUME,
                current_volume=0.0,
                baseline_volume=0.0,
            ),
        )

    bullish_weighted_oi = 0.0
    bearish_weighted_oi = 0.0
    total_weights = 0.0
    total_oi_change_pct = 0.0
    total_accel = 0.0
    persistence_scores = []
    rvol_ratios = []

    for state in token_states.values():
        if not hasattr(state, "history") or not state.history:
            continue

        strike = getattr(state, "strike", None)
        opt_type = getattr(state, "option_type", "")
        if strike is None:
            continue

        dist = abs(strike - atm_strike)
        if dist == 0:
            weight = config.STRIKE_WEIGHT_ATM
        elif dist <= 50:
            weight = config.STRIKE_WEIGHT_STEP_1
        elif dist <= 100:
            weight = config.STRIKE_WEIGHT_STEP_2
        elif dist <= 150:
            weight = config.STRIKE_WEIGHT_STEP_3
        else:
            weight = 0.0

        if weight <= 0:
            continue

        metrics = calculate_contract_oi_metrics(state.history, config)
        rvol_metric = calculate_relative_volume(state.history, config.WINDOW_1M_SECONDS, config.RVOL_LOOKBACK_SECONDS, config)

        oi_chg = metrics["oiChange"]
        oi_pct = metrics["oiChangePct"]
        accel = metrics["oiAcceleration"]
        persistence_scores.append(metrics["oiPersistenceScore"])
        rvol_ratios.append(rvol_metric.ratio)

        snaps = list(state.history)
        if len(snaps) >= 2:
            last_ltp = _safe_float(getattr(snaps[-1], "ltp", None))
            latest_ts = _safe_float(getattr(snaps[-1], "ts", None))
            prior_1m = (
                _find_snapshot_near_time(snaps, config.WINDOW_1M_SECONDS, latest_ts)
                if latest_ts is not None
                else None
            )
            if prior_1m is None or prior_1m is snaps[-1]:
                prior_1m = snaps[0]
            prior_ltp = _safe_float(getattr(prior_1m, "ltp", None))
            price_chg = (last_ltp - prior_ltp) if (last_ltp is not None and prior_ltp is not None) else 0.0
        else:
            price_chg = 0.0

        # CALL option interpretation:
        if opt_type == "CE":
            if price_chg >= 0 and oi_chg >= 0:
                bullish_weighted_oi += weight * abs(oi_pct)
            elif price_chg < 0 and oi_chg >= 0:
                bearish_weighted_oi += weight * abs(oi_pct)
            elif price_chg >= 0 and oi_chg < 0:
                bullish_weighted_oi += weight * abs(oi_pct) * 0.7
            elif price_chg < 0 and oi_chg < 0:
                bearish_weighted_oi += weight * abs(oi_pct) * 0.7

        # PUT option interpretation:
        elif opt_type == "PE":
            if price_chg < 0 and oi_chg >= 0:
                bullish_weighted_oi += weight * abs(oi_pct)
            elif price_chg >= 0 and oi_chg >= 0:
                bearish_weighted_oi += weight * abs(oi_pct)
            elif price_chg < 0 and oi_chg < 0:
                bullish_weighted_oi += weight * abs(oi_pct) * 0.7
            elif price_chg >= 0 and oi_chg < 0:
                bearish_weighted_oi += weight * abs(oi_pct) * 0.7

        total_weights += weight
        total_oi_change_pct += abs(oi_pct) * weight
        total_accel += accel * weight

    if total_weights > 0:
        avg_oi_pct = round(total_oi_change_pct / total_weights, 3)
        avg_accel = round(total_accel / total_weights, 2)
    else:
        avg_oi_pct = 0.0
        avg_accel = 0.0

    avg_persistence = sum(persistence_scores) / len(persistence_scores) if persistence_scores else 0.0
    avg_rvol = sum(rvol_ratios) / len(rvol_ratios) if rvol_ratios else 1.0

    diff = bullish_weighted_oi - bearish_weighted_oi
    tot = bullish_weighted_oi + bearish_weighted_oi

    if tot > 0:
        ratio = diff / tot
    else:
        ratio = 0.0

    if ratio > 0.20:
        oi_bias = BIAS_BULLISH
    elif ratio < -0.20:
        oi_bias = BIAS_BEARISH
    else:
        oi_bias = BIAS_NEUTRAL

    if oi_bias != BIAS_NEUTRAL:
        base_oi_score = max_weight * 0.5
        pct_bonus = min(max_weight * 0.25, (avg_oi_pct / max(1e-5, config.EXPLOSIVE_OI_CHANGE_PCT)) * (max_weight * 0.25))
        persistence_bonus = (avg_persistence) * (max_weight * 0.25)
        oi_score = round(base_oi_score + pct_bonus + persistence_bonus, 1)
    else:
        oi_score = round(max_weight * 0.3, 1)

    if avg_persistence >= config.MIN_PERSISTENCE_SCORE_HIGH:
        persistence_label = OI_PERSISTENCE_HIGH
    elif avg_persistence >= config.MIN_PERSISTENCE_SCORE_MODERATE:
        persistence_label = OI_PERSISTENCE_MODERATE
    elif avg_persistence > 0.0:
        persistence_label = OI_PERSISTENCE_LOW
    else:
        persistence_label = OI_PERSISTENCE_NONE

    if avg_accel > 30.0:
        trend_label = OI_TREND_ACCELERATING
    elif avg_accel < -30.0:
        trend_label = OI_TREND_DECELERATING
    elif avg_oi_pct >= config.MIN_OI_CHANGE_PCT:
        trend_label = OI_TREND_STEADY
    else:
        trend_label = OI_TREND_FLAT

    rvol_weight = config.WEIGHT_RELATIVE_VOLUME
    if avg_rvol < config.RVOL_LOW_THRESHOLD:
        rvol_level = RVOL_LOW
        rvol_score = round(rvol_weight * 0.3, 1)
    elif avg_rvol < config.RVOL_NORMAL_THRESHOLD:
        rvol_level = RVOL_NORMAL
        rvol_score = round(rvol_weight * 0.6, 1)
    elif avg_rvol < config.RVOL_ELEVATED_THRESHOLD:
        rvol_level = RVOL_ELEVATED
        rvol_score = round(rvol_weight * 0.8, 1)
    elif avg_rvol < config.RVOL_STRONG_THRESHOLD:
        rvol_level = RVOL_STRONG
        rvol_score = round(rvol_weight * 0.95, 1)
    else:
        rvol_level = RVOL_EXCEPTIONAL
        rvol_score = rvol_weight

    return (
        OiFlowMetric(
            bias=oi_bias,
            change_pct=avg_oi_pct,
            acceleration=trend_label,
            acceleration_val=avg_accel,
            persistence=persistence_label,
            persistence_score=round(avg_persistence, 2),
            score=oi_score,
            max_score=max_weight,
            reason=f"Aggregate OI Flow: {oi_bias} ({trend_label}, persistence={persistence_label})",
        ),
        RelativeVolumeMetric(
            ratio=round(avg_rvol, 2),
            level=rvol_level,
            score=rvol_score,
            max_score=rvol_weight,
            current_volume=0.0,
            baseline_volume=0.0,
        ),
    )


# ============================================================
# 5. MULTI-TIMEFRAME ALIGNMENT & EARLY MOVE DETECTION
# ============================================================

def determine_alignment_and_direction(
    structure5m: SpotTimeframeMetric,
    impulse3m: SpotTimeframeMetric,
    execution1m: SpotTimeframeMetric,
    oi_flow: OiFlowMetric,
    rvol: RelativeVolumeMetric,
    structure15m: Optional[SpotTimeframeMetric] = None,
) -> Tuple[str, str, str]:
    """
    Synthesizes 5M, 3M, 1M, OI, and RVOL to determine:
    1. Overall Signal Direction (e.g. EARLY_BULLISH, BULLISH, STRONG_BULLISH, CONFLICT, NEUTRAL)
    2. Overall Bias (BULLISH, BEARISH, NEUTRAL)
    3. Alignment Description (e.g. STRONG_ALIGNMENT, DEVELOPING_SETUP, EARLY_BREAKOUT, REVERSAL_CONFLICT)
    """
    s5 = structure5m.direction
    i3 = impulse3m.direction
    e1 = execution1m.direction

    # 1. Direct Conflict / Potential Reversal: 5M structure directly contradicts 3M
    if (s5 == BIAS_BULLISH and i3 == BIAS_BEARISH) or (s5 == BIAS_BEARISH and i3 == BIAS_BULLISH):
        alignment = "REVERSAL_CONFLICT"
        direction = DIRECTION_CONFLICT
        bias = BIAS_NEUTRAL

    # 2. Strong Alignment: All three price timeframes agree
    elif s5 == BIAS_BULLISH and i3 == BIAS_BULLISH and e1 == BIAS_BULLISH:
        alignment = "STRONG_ALIGNMENT"
        if oi_flow.bias == BIAS_BULLISH and rvol.level in (RVOL_STRONG, RVOL_EXCEPTIONAL):
            direction = DIRECTION_STRONG_BULLISH
        else:
            direction = DIRECTION_BULLISH
        bias = BIAS_BULLISH

    elif s5 == BIAS_BEARISH and i3 == BIAS_BEARISH and e1 == BIAS_BEARISH:
        alignment = "STRONG_ALIGNMENT"
        if oi_flow.bias == BIAS_BEARISH and rvol.level in (RVOL_STRONG, RVOL_EXCEPTIONAL):
            direction = DIRECTION_STRONG_BEARISH
        else:
            direction = DIRECTION_BEARISH
        bias = BIAS_BEARISH

    # 3. Early Breakout: 5M neutral/developing, but 3M impulse and 1M execution active.
    # Do not flip opposite to an active 15M directional trend.
    elif (
        (s5 in (BIAS_NEUTRAL, BIAS_BULLISH))
        and i3 == BIAS_BULLISH
        and e1 == BIAS_BULLISH
        and (structure15m is None or structure15m.direction != BIAS_BEARISH)
    ):
        alignment = "EARLY_BREAKOUT"
        if oi_flow.acceleration == OI_TREND_ACCELERATING or rvol.level in (RVOL_ELEVATED, RVOL_STRONG, RVOL_EXCEPTIONAL):
            direction = DIRECTION_BULLISH
        else:
            direction = DIRECTION_EARLY_BULLISH
        bias = BIAS_BULLISH

    elif (
        (s5 in (BIAS_NEUTRAL, BIAS_BEARISH))
        and i3 == BIAS_BEARISH
        and e1 == BIAS_BEARISH
        and (structure15m is None or structure15m.direction != BIAS_BULLISH)
    ):
        alignment = "EARLY_BREAKOUT"
        if oi_flow.acceleration == OI_TREND_ACCELERATING or rvol.level in (RVOL_ELEVATED, RVOL_STRONG, RVOL_EXCEPTIONAL):
            direction = DIRECTION_BEARISH
        else:
            direction = DIRECTION_EARLY_BEARISH
        bias = BIAS_BEARISH

    # 4. Developing Setup: 3M Strong Impulse starting while 1M confirms or OI flow confirms (5M neutral)
    elif (
        s5 == BIAS_NEUTRAL
        and i3 == BIAS_BULLISH
        and (e1 == BIAS_BULLISH or oi_flow.bias == BIAS_BULLISH)
        and (structure15m is None or structure15m.direction != BIAS_BEARISH)
    ):
        alignment = "DEVELOPING_SETUP"
        direction = DIRECTION_EARLY_BULLISH
        bias = BIAS_BULLISH

    elif (
        s5 == BIAS_NEUTRAL
        and i3 == BIAS_BEARISH
        and (e1 == BIAS_BEARISH or oi_flow.bias == BIAS_BEARISH)
        and (structure15m is None or structure15m.direction != BIAS_BULLISH)
    ):
        alignment = "DEVELOPING_SETUP"
        direction = DIRECTION_EARLY_BEARISH
        bias = BIAS_BEARISH

    # 5. Pullback setup: 5M and 3M aligned, 1M temporary pullback
    elif s5 == BIAS_BULLISH and i3 == BIAS_BULLISH and e1 != BIAS_BEARISH:
        alignment = "DEVELOPING_SETUP"
        direction = DIRECTION_BULLISH
        bias = BIAS_BULLISH

    elif s5 == BIAS_BEARISH and i3 == BIAS_BEARISH and e1 != BIAS_BULLISH:
        alignment = "DEVELOPING_SETUP"
        direction = DIRECTION_BEARISH
        bias = BIAS_BEARISH

    else:
        alignment = "NEUTRAL_CHOP"
        direction = DIRECTION_NEUTRAL
        bias = BIAS_NEUTRAL

    return direction, bias, alignment


# ============================================================
# 6. SIGNAL SCORE, CONFIDENCE & EXPLANATION
# ============================================================

def calculate_signal_score_and_confidence(
    structure5m: SpotTimeframeMetric,
    impulse3m: SpotTimeframeMetric,
    execution1m: SpotTimeframeMetric,
    oi_flow: OiFlowMetric,
    rvol: RelativeVolumeMetric,
    direction: str,
    bias: str,
    alignment: str,
    config: SignalEngineConfig = DEFAULT_CONFIG,
) -> Tuple[float, float, str, Dict[str, float]]:
    """
    Calculate transparent score (0-100), direction-separated confidence (0-100%),
    and generate human-readable explainable rationale.
    """
    breakdown = {
        "structure5m": structure5m.score,
        "impulse3m": impulse3m.score,
        "execution1m": execution1m.score,
        "oi": oi_flow.score,
        "volume": rvol.score,
        "total": round(structure5m.score + impulse3m.score + execution1m.score + oi_flow.score + rvol.score, 1),
    }

    raw_score = breakdown["total"]
    total_score = min(100.0, max(0.0, raw_score))

    confidence = total_score

    # 1. Conflict Penalty: If 5M structure and 3M/1M impulse point in opposite directions
    if alignment == "REVERSAL_CONFLICT" or direction == DIRECTION_CONFLICT:
        confidence = max(20.0, confidence * 0.5)

    # 2. High volume alone with NO price movement must NOT produce high confidence
    if impulse3m.direction == BIAS_NEUTRAL and execution1m.direction == BIAS_NEUTRAL and rvol.ratio > 1.5:
        confidence = min(40.0, confidence * 0.6)

    # 3. Price move with zero OI participation gets a moderate confidence haircut
    if bias != BIAS_NEUTRAL and oi_flow.bias != bias and oi_flow.bias != BIAS_NEUTRAL:
        confidence = max(30.0, confidence * 0.75)

    # 4. Bonus confidence when structure, impulse, OI flow, and RVOL all agree
    if direction in (DIRECTION_STRONG_BULLISH, DIRECTION_STRONG_BEARISH) and oi_flow.persistence == OI_PERSISTENCE_HIGH:
        confidence = min(98.0, confidence * 1.15)

    confidence = round(min(100.0, max(0.0, confidence)), 1)

    # Generate Human Explainable Reason
    reasons: List[str] = []

    if direction in (DIRECTION_STRONG_BULLISH, DIRECTION_BULLISH, DIRECTION_EARLY_BULLISH):
        if direction == DIRECTION_EARLY_BULLISH:
            reasons.append("Early bullish move developing:")
        elif direction == DIRECTION_STRONG_BULLISH:
            reasons.append("Strong bullish alignment confirmed:")
        else:
            reasons.append("Bullish setup in progress:")

        if impulse3m.direction == BIAS_BULLISH:
            reasons.append(f"3M impulse +{impulse3m.change} pts ({impulse3m.strength})")
        if execution1m.direction == BIAS_BULLISH:
            reasons.append(f"1M confirmation +{execution1m.change} pts")
        if structure5m.direction == BIAS_BULLISH:
            reasons.append(f"5M structure +{structure5m.change} pts")

        if oi_flow.bias == BIAS_BULLISH:
            reasons.append(f"accelerating OI participation (+{oi_flow.change_pct}%, {oi_flow.persistence} persistence)")
        if rvol.level in (RVOL_ELEVATED, RVOL_STRONG, RVOL_EXCEPTIONAL):
            reasons.append(f"elevated relative volume ({rvol.ratio}x RVOL)")

    elif direction in (DIRECTION_STRONG_BEARISH, DIRECTION_BEARISH, DIRECTION_EARLY_BEARISH):
        if direction == DIRECTION_EARLY_BEARISH:
            reasons.append("Early bearish move developing:")
        elif direction == DIRECTION_STRONG_BEARISH:
            reasons.append("Strong bearish alignment confirmed:")
        else:
            reasons.append("Bearish setup in progress:")

        if impulse3m.direction == BIAS_BEARISH:
            reasons.append(f"3M impulse {impulse3m.change} pts ({impulse3m.strength})")
        if execution1m.direction == BIAS_BEARISH:
            reasons.append(f"1M confirmation {execution1m.change} pts")
        if structure5m.direction == BIAS_BEARISH:
            reasons.append(f"5M structure {structure5m.change} pts")

        if oi_flow.bias == BIAS_BEARISH:
            reasons.append(f"bearish OI accumulation (+{oi_flow.change_pct}%, {oi_flow.persistence} persistence)")
        if rvol.level in (RVOL_ELEVATED, RVOL_STRONG, RVOL_EXCEPTIONAL):
            reasons.append(f"elevated relative volume ({rvol.ratio}x RVOL)")

    elif direction == DIRECTION_CONFLICT:
        reasons.append("Timeframe conflict: 5M structure and 3M/1M impulse are opposing each other. Standing aside.")

    else:
        reasons.append("Market is currently neutral/choppy with no sustained directional impulse.")

    reason_str = " ".join(reasons)
    return total_score, confidence, reason_str, breakdown


# ============================================================
# 7. KEY TAKEAWAY, SPOT EMA/ADX, DUAL-VWAP & STRADDLE DECAY
# ============================================================

SQUEEZE_MIN_PEAK_BUILD_PCT = 0.10
SQUEEZE_MIN_PEAK_UNWIND_PCT = 0.03
SQUEEZE_MIN_15M_UNWIND_PCT = 0.005
SQUEEZE_MIN_VWAP_BUFFER_PCT = 0.005


def _check_writer_squeeze_leg(row: Optional[Dict[str, Any]]) -> Tuple[bool, float, float]:
    """
    Detect writer squeeze fuel on an option leg:
      - Previously added >= 10% OI above day_open_oi (tracked via peak_day_oi)
      - Now unwound >= 3% from peak_day_oi
      - 15M delta OI < -max(1, abs(current_oi) * SQUEEZE_MIN_15M_UNWIND_PCT)
      - LTP >= 10M VWAP * (1 + SQUEEZE_MIN_VWAP_BUFFER_PCT)
    """
    if not isinstance(row, dict):
        return False, 0.0, 0.0

    day_open_oi = _safe_float(row.get("day_open_oi"))
    peak_day_oi = _safe_float(row.get("peak_day_oi"))
    current_oi = _safe_float(row.get("oi"))
    delta_15m = _safe_float(row.get("delta_oi_15m"))
    ltp = _safe_float(row.get("ltp"))
    vwap = _safe_float(row.get("vwap10m"))

    if (
        day_open_oi is None
        or day_open_oi <= 0.0
        or peak_day_oi is None
        or peak_day_oi <= 0.0
        or current_oi is None
        or current_oi < 0.0
        or delta_15m is None
        or ltp is None
        or vwap is None
        or vwap <= 0.0
        or delta_15m >= -max(1.0, abs(current_oi) * SQUEEZE_MIN_15M_UNWIND_PCT)
        or ltp < vwap * (1.0 + SQUEEZE_MIN_VWAP_BUFFER_PCT)
    ):
        return False, 0.0, 0.0

    added_pct = (peak_day_oi - day_open_oi) / day_open_oi
    unwound_pct = (peak_day_oi - current_oi) / peak_day_oi
    if added_pct >= SQUEEZE_MIN_PEAK_BUILD_PCT and unwound_pct >= SQUEEZE_MIN_PEAK_UNWIND_PCT:
        return True, added_pct, unwound_pct
    return False, added_pct, unwound_pct


def compute_strike_key_takeaway(
    ce_row: Optional[Dict[str, Any]],
    pe_row: Optional[Dict[str, Any]],
    market_closed: bool = False,
) -> Dict[str, Any]:
    """
    Pair CE and PE legs at a strike against their 10M VWAP, peak OI fuel,
    and 15M/Day delta OI to derive a concise market takeaway badge.
    """
    if market_closed:
        return {
            "label": "NEUTRAL",
            "sentiment": "NEUTRAL",
            "squeeze_active": False,
            "reason": "Market is closed; takeaway is set to NEUTRAL.",
        }

    if not ce_row or not pe_row:
        return {
            "label": "NEUTRAL",
            "sentiment": "NEUTRAL",
            "squeeze_active": False,
            "reason": "Waiting for both CE and PE contracts at this strike.",
        }

    ce_squeeze, ce_added, ce_unwound = _check_writer_squeeze_leg(ce_row)
    pe_squeeze, pe_added, pe_unwound = _check_writer_squeeze_leg(pe_row)

    if ce_squeeze and not pe_squeeze:
        return {
            "label": "SQUEEZE IN PROGRESS",
            "sentiment": "BULLISH",
            "squeeze_active": True,
            "squeeze_side": "CE",
            "reason": (
                f"CE Writer Squeeze Fuel: OI built +{ce_added * 100:.1f}% above open, "
                f"unwound -{ce_unwound * 100:.1f}% from peak with 15M ΔOI < 0 and CE LTP > 10M VWAP."
            ),
        }

    if pe_squeeze and not ce_squeeze:
        return {
            "label": "SQUEEZE IN PROGRESS",
            "sentiment": "BEARISH",
            "squeeze_active": True,
            "squeeze_side": "PE",
            "reason": (
                f"PE Writer Squeeze Fuel: OI built +{pe_added * 100:.1f}% above open, "
                f"unwound -{pe_unwound * 100:.1f}% from peak with 15M ΔOI < 0 and PE LTP > 10M VWAP."
            ),
        }

    ce_15m = _safe_float(ce_row.get("delta_oi_15m"))
    pe_15m = _safe_float(pe_row.get("delta_oi_15m"))
    ce_day = _safe_float(ce_row.get("day_delta_oi"))
    pe_day = _safe_float(pe_row.get("day_delta_oi"))

    if ce_15m is not None and pe_15m is not None:
        ce_doi, pe_doi = ce_15m, pe_15m
        source = "15M ΔOI"
    elif ce_day is not None and pe_day is not None:
        ce_doi, pe_doi = ce_day, pe_day
        source = "Day ΔOI"
    else:
        return {
            "label": "NEUTRAL",
            "sentiment": "NEUTRAL",
            "squeeze_active": False,
            "reason": "Waiting for 15M / intraday OI delta history.",
        }

    ce_ltp = _safe_float(ce_row.get("ltp"))
    pe_ltp = _safe_float(pe_row.get("ltp"))
    ce_vwap = _safe_float(ce_row.get("vwap10m"))
    pe_vwap = _safe_float(pe_row.get("vwap10m"))

    ce_vwap_ok = ce_ltp is not None and ce_vwap is not None and ce_vwap > 0
    pe_vwap_ok = pe_ltp is not None and pe_vwap is not None and pe_vwap > 0

    # 1. CE Writer Trap: CE ΔOI < 0 AND PE ΔOI > 0 AND CE LTP > CE 10M VWAP
    if ce_doi < 0 and pe_doi > 0 and ce_vwap_ok and ce_ltp > ce_vwap:
        return {
            "label": "BULLISH UNWINDING",
            "sentiment": "BULLISH",
            "squeeze_active": False,
            "reason": (
                f"CE Writer Trap ({source}): CE ΔOI {ce_doi:+,.0f}, "
                f"PE ΔOI {pe_doi:+,.0f}, CE LTP {ce_ltp:.2f} > 10M VWAP {ce_vwap:.2f}."
            ),
        }

    # 2. PE Writer Trap: PE ΔOI < 0 AND CE ΔOI > 0 AND PE LTP > PE 10M VWAP
    if pe_doi < 0 and ce_doi > 0 and pe_vwap_ok and pe_ltp > pe_vwap:
        return {
            "label": "BEARISH UNWINDING",
            "sentiment": "BEARISH",
            "squeeze_active": False,
            "reason": (
                f"PE Writer Trap ({source}): PE ΔOI {pe_doi:+,.0f}, "
                f"CE ΔOI {ce_doi:+,.0f}, PE LTP {pe_ltp:.2f} > 10M VWAP {pe_vwap:.2f}."
            ),
        }

    # 3. Steady Bullish Drift: CE ΔOI >= 0 AND PE ΔOI > CE ΔOI AND CE LTP > CE 10M VWAP
    if ce_doi >= 0 and pe_doi > ce_doi and ce_vwap_ok and ce_ltp > ce_vwap:
        return {
            "label": "PUT SUPPORT",
            "sentiment": "SOFT_BULLISH",
            "squeeze_active": False,
            "reason": (
                f"Steady Bullish Drift ({source}): PE ΔOI {pe_doi:+,.0f} > CE ΔOI {ce_doi:+,.0f}, "
                f"CE LTP {ce_ltp:.2f} > 10M VWAP {ce_vwap:.2f}."
            ),
        }

    # 4. Steady Bearish Drift: PE ΔOI >= 0 AND CE ΔOI > PE ΔOI AND PE LTP > PE 10M VWAP
    if pe_doi >= 0 and ce_doi > pe_doi and pe_vwap_ok and pe_ltp > pe_vwap:
        return {
            "label": "CALL RESISTANCE",
            "sentiment": "SOFT_BEARISH",
            "squeeze_active": False,
            "reason": (
                f"Steady Bearish Drift ({source}): CE ΔOI {ce_doi:+,.0f} > PE ΔOI {pe_doi:+,.0f}, "
                f"PE LTP {pe_ltp:.2f} > 10M VWAP {pe_vwap:.2f}."
            ),
        }

    # 5. Straddle Writing / Chop: CE ΔOI > 0 AND PE ΔOI > 0 AND both LTPs < 10M VWAP
    if (
        ce_doi > 0
        and pe_doi > 0
        and ce_vwap_ok
        and pe_vwap_ok
        and ce_ltp < ce_vwap
        and pe_ltp < pe_vwap
    ):
        return {
            "label": "CHOP / WRITING",
            "sentiment": "CHOP",
            "squeeze_active": False,
            "reason": (
                f"Straddle Writing ({source}): Both CE ΔOI ({ce_doi:+,.0f}) & PE ΔOI ({pe_doi:+,.0f}) "
                "adding below 10M VWAP."
            ),
        }

    # 6. Long Unwinding: CE ΔOI < 0 AND PE ΔOI < 0
    if ce_doi < 0 and pe_doi < 0:
        return {
            "label": "BOTH UNWINDING",
            "sentiment": "UNWINDING",
            "squeeze_active": False,
            "reason": (
                f"Long Unwinding ({source}): CE ΔOI {ce_doi:+,.0f} & "
                f"PE ΔOI {pe_doi:+,.0f} both unwinding."
            ),
        }

    return {
        "label": "NEUTRAL",
        "sentiment": "NEUTRAL",
        "squeeze_active": False,
        "reason": f"Balanced or unconfirmed option flow ({source}).",
    }


def build_ohlc_bars(
    history: Any,
    interval_seconds: int = 60,
    value_attrs: Tuple[str, ...] = ("price", "ltp", "combined_premium", "close"),
) -> List[Dict[str, float]]:
    """
    Aggregate timestamped samples into deterministic OHLC bars.
    """
    samples = []
    for item in list(history or []):
        ts = _safe_float(
            getattr(item, "ts", None)
            if not isinstance(item, dict)
            else item.get("ts", item.get("timestamp"))
        )
        if ts is None:
            ts = _safe_float(getattr(item, "timestamp", None))

        val = None
        if isinstance(item, dict):
            for key in value_attrs:
                val = _safe_float(item.get(key))
                if val is not None:
                    break
        else:
            for key in value_attrs:
                val = _safe_float(getattr(item, key, None))
                if val is not None:
                    break

        if ts is not None and val is not None:
            samples.append((ts, val))

    if not samples:
        return []

    samples.sort(key=lambda x: x[0])
    buckets: Dict[int, List[float]] = {}
    for ts, val in samples:
        bucket = int(ts // interval_seconds) * interval_seconds
        buckets.setdefault(bucket, []).append(val)

    bars: List[Dict[str, float]] = []
    for bucket in sorted(buckets.keys()):
        vals = buckets[bucket]
        bars.append({
            "ts": float(bucket),
            "open": vals[0],
            "high": max(vals),
            "low": min(vals),
            "close": vals[-1],
        })
    return bars


def calculate_ema_series(closes: List[float], period: int = 20) -> List[float]:
    if len(closes) < period or period <= 0:
        return []
    sma = sum(closes[:period]) / float(period)
    emas = [sma]
    k = 2.0 / (period + 1.0)
    for price in closes[period:]:
        emas.append(price * k + emas[-1] * (1.0 - k))
    return emas


def calculate_adx(bars: List[Dict[str, float]], period: int = 14) -> Optional[float]:
    """
    Wilder's 14-period Average Directional Index (ADX).
    Requires at least 2 * period bars for full Wilder smoothing.
    """
    if len(bars) < period * 2 or period <= 0:
        return None

    tr_list: List[float] = []
    plus_dm_list: List[float] = []
    minus_dm_list: List[float] = []

    for i in range(1, len(bars)):
        curr = bars[i]
        prev = bars[i - 1]
        up_move = curr["high"] - prev["high"]
        down_move = prev["low"] - curr["low"]

        plus_dm = up_move if (up_move > down_move and up_move > 0.0) else 0.0
        minus_dm = down_move if (down_move > up_move and down_move > 0.0) else 0.0

        tr = max(
            curr["high"] - curr["low"],
            abs(curr["high"] - prev["close"]),
            abs(curr["low"] - prev["close"]),
        )
        tr_list.append(tr)
        plus_dm_list.append(plus_dm)
        minus_dm_list.append(minus_dm)

    if len(tr_list) < period * 2 - 1:
        return None

    smoothed_tr = sum(tr_list[:period])
    smoothed_plus_dm = sum(plus_dm_list[:period])
    smoothed_minus_dm = sum(minus_dm_list[:period])

    dx_list: List[float] = []

    def _dx(s_tr: float, s_p: float, s_m: float) -> float:
        if s_tr <= 0.0:
            return 0.0
        p_di = 100.0 * (s_p / s_tr)
        m_di = 100.0 * (s_m / s_tr)
        denom = p_di + m_di
        return 100.0 * abs(p_di - m_di) / denom if denom > 0.0 else 0.0

    dx_list.append(_dx(smoothed_tr, smoothed_plus_dm, smoothed_minus_dm))

    for i in range(period, len(tr_list)):
        smoothed_tr = smoothed_tr - (smoothed_tr / period) + tr_list[i]
        smoothed_plus_dm = smoothed_plus_dm - (smoothed_plus_dm / period) + plus_dm_list[i]
        smoothed_minus_dm = smoothed_minus_dm - (smoothed_minus_dm / period) + minus_dm_list[i]
        dx_list.append(_dx(smoothed_tr, smoothed_plus_dm, smoothed_minus_dm))

    if len(dx_list) < period:
        return None

    adx = sum(dx_list[:period]) / float(period)
    for dx in dx_list[period:]:
        adx = ((adx * (period - 1)) + dx) / float(period)

    return round(adx, 2)


def calculate_spot_regime(
    spot_history: Any,
    current_time: Optional[float] = None,
) -> str:
    """
    Determine whether spot is TRENDING, SIDEWAYS, or WARMING_UP over the 15M range.
    """
    snaps = list(spot_history or [])
    if len(snaps) < 2:
        return "WARMING_UP"

    pts: List[Tuple[float, float]] = []
    for s in snaps:
        ts = _safe_float(getattr(s, "ts", getattr(s, "timestamp", None)))
        pr = _safe_float(getattr(s, "price", getattr(s, "ltp", None)))
        if ts is not None and pr is not None:
            pts.append((ts, pr))

    if len(pts) < 2:
        return "WARMING_UP"

    pts.sort(key=lambda x: x[0])
    latest_ts, latest_price = pts[-1]
    now_ts = current_time if current_time is not None else latest_ts
    window_start = now_ts - 900.0

    if pts[0][0] > window_start + 30.0:
        return "WARMING_UP"

    window_pts = [p for p in pts if window_start <= p[0] <= now_ts]
    if len(window_pts) < 2:
        return "WARMING_UP"

    prior_price = window_pts[0][1]
    high_val = max(p[1] for p in window_pts)
    low_val = min(p[1] for p in window_pts)
    range_size = high_val - low_val
    net_move = abs(latest_price - prior_price)
    efficiency = (net_move / range_size) if range_size > 0.0 else 0.0

    raw_chop = range_size < 10.0 or efficiency < 0.30 or (range_size <= 40.0 and efficiency < 0.55)
    if not raw_chop:
        return "TRENDING"

    # Mirror frontend priceActionEngine.ts pullbackProtectedTrend:
    # rangeSize >= 35 && 5M aligned with 15M && |5M| >= 9.0 pts
    fifteen_min_change = latest_price - prior_price
    five_min_start = now_ts - 300.0
    five_min_pts = [p for p in window_pts if p[0] >= five_min_start]
    five_min_change = (latest_price - five_min_pts[0][1]) if len(five_min_pts) >= 2 else 0.0
    momentum_5m_aligned = (
        ((fifteen_min_change > 0.0 and five_min_change > 0.0) or (fifteen_min_change < 0.0 and five_min_change < 0.0))
        and abs(five_min_change) >= 9.0
    )
    pullback_protected_trend = range_size >= 35.0 and momentum_5m_aligned

    # Mirror frontend priceActionEngine.ts Kaufman Efficiency Ratio (KER) over 1-minute bars:
    # rangeSize >= 10.0 && KER >= 0.4
    bars_1m = build_ohlc_bars(
        [{"ts": ts, "price": pr} for ts, pr in window_pts],
        interval_seconds=60,
        value_attrs=("price",),
    )
    sum_1m_abs_changes = sum(
        abs(bars_1m[i]["close"] - bars_1m[i - 1]["close"])
        for i in range(1, len(bars_1m))
    )
    kaufman_efficiency_ratio = (net_move / sum_1m_abs_changes) if sum_1m_abs_changes > 0.0 else 0.0

    if pullback_protected_trend or (range_size >= 10.0 and kaufman_efficiency_ratio >= 0.4):
        return "TRENDING"
    return "SIDEWAYS"


def calculate_spot_15m_range(
    spot_history: Any,
    current_time: Optional[float] = None,
) -> Optional[float]:
    """
    Compute 15-minute high-low point range from spot_history.
    """
    snaps = list(spot_history or [])
    if len(snaps) < 2:
        return None
    pts: List[Tuple[float, float]] = []
    for s in snaps:
        ts = _safe_float(getattr(s, "ts", getattr(s, "timestamp", None)))
        pr = _safe_float(getattr(s, "price", getattr(s, "ltp", None)))
        if ts is not None and pr is not None:
            pts.append((ts, pr))
    if len(pts) < 2:
        return None
    pts.sort(key=lambda x: x[0])
    now_ts = current_time if current_time is not None else pts[-1][0]
    window_pts = [p for p in pts if (now_ts - 900.0) <= p[0] <= now_ts]
    if len(window_pts) < 2:
        return None
    return round(max(p[1] for p in window_pts) - min(p[1] for p in window_pts), 2)


def evaluate_orb_status(
    spot_history: Any,
    spot_price: Optional[float] = None,
    current_time: Optional[float] = None,
    orb_high: Optional[float] = None,
    orb_low: Optional[float] = None,
    market_closed: bool = False,
) -> Dict[str, Any]:
    """
    Compute Opening Range (ORB 09:15-09:30 IST) high/low and breakout status.
    """
    snaps = list(spot_history or [])
    pts: List[Tuple[float, float]] = []
    for s in snaps:
        ts = _safe_float(getattr(s, "ts", getattr(s, "timestamp", None)))
        pr = _safe_float(getattr(s, "price", getattr(s, "ltp", None)))
        if ts is not None and pr is not None and pr > 0.0:
            pts.append((ts, pr))
    pts.sort(key=lambda x: x[0])

    eval_ts = current_time if current_time is not None else (pts[-1][0] if pts else time.time())
    eval_ist = datetime.fromtimestamp(eval_ts, tz=IST_TZ)
    today_date = eval_ist.date()

    hi = round(float(orb_high), 2) if orb_high is not None and math.isfinite(orb_high) else None
    lo = round(float(orb_low), 2) if orb_low is not None and math.isfinite(orb_low) else None

    for ts, pr in pts:
        dt_ist = datetime.fromtimestamp(ts, tz=IST_TZ)
        if dt_ist.date() == today_date and ORB_START_TIME <= dt_ist.time() <= ORB_END_TIME:
            hi = round(pr, 2) if hi is None else round(max(hi, pr), 2)
            lo = round(pr, 2) if lo is None else round(min(lo, pr), 2)

    cur_spot = _safe_float(spot_price)
    if cur_spot is None and pts:
        cur_spot = pts[-1][1]

    if (not market_closed and eval_ist.time() < ORB_END_TIME) or hi is None or lo is None or cur_spot is None:
        orb_status = "FORMING"
    elif cur_spot > hi:
        orb_status = "ABOVE_ORB_HIGH"
    elif cur_spot < lo:
        orb_status = "BELOW_ORB_LOW"
    else:
        orb_status = "INSIDE_ORB"

    return {
        "orbHigh": hi,
        "orbLow": lo,
        "orbStatus": orb_status,
    }


def evaluate_pre_breakout_coil(
    spot_history: Any,
    regime: str,
    option_rows: Optional[List[Dict[str, Any]]] = None,
    atm_strike: Optional[float] = None,
    straddle_monitor: Optional[Dict[str, Any]] = None,
    current_time: Optional[float] = None,
    market_closed: bool = False,
) -> bool:
    """
    Detect Pre-Breakout Coil when:
      - regime == "SIDEWAYS" with tight 15M range < 22 pts
      - At least one ATM / 1-ITM strike has squeeze_active == True or aggressive 15M OI unwinding
      - ATM Straddle has stopped decaying (EXPANDING or NEUTRAL, not DECAYING/WARMING_UP)
    """
    if market_closed or regime != "SIDEWAYS" or not option_rows:
        return False

    range_15m = calculate_spot_15m_range(spot_history, current_time=current_time)
    if range_15m is None or range_15m >= 22.0:
        return False

    sm = straddle_monitor or {}
    straddle_state = sm.get("straddleState")
    if straddle_state not in ("EXPANDING", "NEUTRAL"):
        return False

    for row in option_rows:
        if not isinstance(row, dict):
            continue
        strike = _safe_float(row.get("strike"))
        if atm_strike is not None and strike is not None and abs(strike - float(atm_strike)) > 50.0:
            continue

        kt = row.get("key_takeaway") if isinstance(row.get("key_takeaway"), dict) else {}
        if kt.get("squeeze_active"):
            return True

        delta_15m = _safe_float(row.get("delta_oi_15m"))
        oi = _safe_float(row.get("oi"))
        if delta_15m is not None and delta_15m < 0.0:
            pct_unwind = (abs(delta_15m) / oi) if (oi is not None and oi > 0.0) else 0.0
            if pct_unwind >= 0.02 or abs(delta_15m) >= 25_000.0:
                return True

    return False


def _evaluate_spot_vwap_leg(
    spot_history: Any,
    bias: str,
    config: SignalEngineConfig = DEFAULT_CONFIG,
    market_closed: bool = False,
    current_time: Optional[float] = None,
) -> Dict[str, Any]:
    bars = build_ohlc_bars(spot_history, interval_seconds=60)
    closes = [b["close"] for b in bars]
    ema_series = calculate_ema_series(closes, period=config.SPOT_EMA_PERIOD)

    ema20: Optional[float] = round(ema_series[-1], 2) if ema_series else None
    ema20_slope: Optional[float] = (
        round(ema_series[-1] - ema_series[-2], 3) if len(ema_series) >= 2 else None
    )
    adx = calculate_adx(bars, period=config.SPOT_ADX_PERIOD)
    regime = calculate_spot_regime(spot_history, current_time=current_time)

    s5m = calculate_spot_metric(
        spot_history,
        window_seconds=config.WINDOW_5M_SECONDS,
        min_move=config.MIN_5M_PRICE_MOVE,
        strong_move=config.STRONG_5M_PRICE_MOVE,
        max_weight=config.WEIGHT_5M_STRUCTURE,
        current_time=current_time,
    )
    s15m = calculate_spot_metric(
        spot_history,
        window_seconds=900.0,
        min_move=config.MIN_5M_PRICE_MOVE * 1.5,
        strong_move=config.STRONG_5M_PRICE_MOVE * 1.5,
        max_weight=config.WEIGHT_5M_STRUCTURE,
        current_time=current_time,
    )
    confirmed_5m_15m_trending = (
        regime == "TRENDING"
        and s5m.is_ready
        and s15m.is_ready
        and s5m.direction == s15m.direction
        and s5m.direction in (BIAS_BULLISH, BIAS_BEARISH)
    )
    effective_bias = (
        bias
        if bias in (BIAS_BULLISH, BIAS_BEARISH)
        else (s5m.direction if confirmed_5m_15m_trending else BIAS_NEUTRAL)
    )

    spot_confirmed = False
    if market_closed:
        spot_reason = "Market is closed."
    elif effective_bias not in (BIAS_BULLISH, BIAS_BEARISH):
        spot_reason = "Spot directional bias is NEUTRAL."
    elif regime == "SIDEWAYS":
        spot_reason = "Spot regime is SIDEWAYS (chop filter active)."
    elif (ema20_slope is None or adx is None) and confirmed_5m_15m_trending and s5m.direction == effective_bias:
        spot_confirmed = True
        spot_reason = (
            f"Spot confirmed via {effective_bias} 5M+15M TRENDING alignment "
            f"(20 EMA / 14 ADX warming up: {len(bars)} 1M bars)."
        )
    elif regime == "WARMING_UP":
        spot_reason = "Spot 15M regime is warming up."
    elif ema20_slope is None:
        spot_reason = f"Spot {config.SPOT_EMA_PERIOD} EMA is warming up ({len(bars)}/{config.SPOT_EMA_PERIOD + 1} 1M bars)."
    elif (effective_bias == BIAS_BULLISH and ema20_slope <= 0.0) or (effective_bias == BIAS_BEARISH and ema20_slope >= 0.0):
        spot_reason = f"Spot {config.SPOT_EMA_PERIOD} EMA slope ({ema20_slope:+.2f}) opposes {effective_bias}."
    elif adx is None:
        spot_reason = f"Spot {config.SPOT_ADX_PERIOD} ADX is warming up ({len(bars)}/{config.SPOT_ADX_PERIOD * 2} 1M bars)."
    elif adx <= config.SPOT_ADX_MIN:
        spot_reason = f"Spot ADX ({adx:.1f}) <= {config.SPOT_ADX_MIN:.0f}."
    else:
        spot_confirmed = True
        spot_reason = (
            f"Spot confirmed: {config.SPOT_EMA_PERIOD} EMA slope {ema20_slope:+.2f}, "
            f"ADX {adx:.1f} > {config.SPOT_ADX_MIN:.0f}, regime {regime}."
        )

    return {
        "spotConfirmed": spot_confirmed,
        "spotReason": spot_reason,
        "effectiveBias": effective_bias,
        "ema20": ema20,
        "ema20Slope": ema20_slope,
        "adx": adx,
        "regime": regime,
    }


def evaluate_dual_vwap_confirmation(
    spot_history: Any,
    bias: str,
    option_rows: Optional[List[Dict[str, Any]]] = None,
    atm_strike: Optional[float] = None,
    config: SignalEngineConfig = DEFAULT_CONFIG,
    market_closed: bool = False,
    current_time: Optional[float] = None,
    preferred_strike: Optional[float] = None,
    preferred_option_type: Optional[str] = None,
    orb_status: Optional[str] = None,
    orb_high: Optional[float] = None,
    orb_low: Optional[float] = None,
    spot_price: Optional[float] = None,
    _spot_eval: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Upgrade 3: Dual-VWAP confirmation gating SNIPER READY.
    Requires BOTH:
      1. Spot confirmation: 20 EMA sloped in trade direction, ADX > config.SPOT_ADX_MIN (18.0),
         regime != SIDEWAYS (or confirmed 5M + 15M TRENDING alignment while 20 EMA / ADX warms up).
      2. Option confirmation: Recommended contract (or ATM/1-ITM fallback) has
         LTP > 10M VWAP (Above) AND RVOL >= config.OPTION_MIN_RVOL_RATIO (1.0x).
    """
    spot_eval = _spot_eval if _spot_eval is not None else _evaluate_spot_vwap_leg(
        spot_history=spot_history,
        bias=bias,
        config=config,
        market_closed=market_closed,
        current_time=current_time,
    )
    spot_confirmed = spot_eval["spotConfirmed"]
    spot_reason = spot_eval["spotReason"]
    effective_bias = spot_eval["effectiveBias"]
    ema20 = spot_eval["ema20"]
    ema20_slope = spot_eval["ema20Slope"]
    adx = spot_eval["adx"]
    regime = spot_eval["regime"]

    # 2. Option Confirmation
    option_confirmed = False
    candidate_contract: Optional[str] = None
    candidate_vwap_status = "Unavailable"
    candidate_rvol: Optional[float] = None
    squeeze_active = False
    squeeze_bonus = 0

    if market_closed:
        option_reason = "Market is closed."
    elif effective_bias not in (BIAS_BULLISH, BIAS_BEARISH):
        option_reason = "Waiting for directional bias to evaluate CE/PE 10M VWAP."
    elif (atm_strike is None and preferred_strike is None) or not option_rows:
        option_reason = "Option chain / ATM strike data unavailable."
    else:
        opt_type = preferred_option_type if preferred_option_type in ("CE", "PE") else (
            "CE" if effective_bias == BIAS_BULLISH else "PE"
        )
        candidates: List[Dict[str, Any]] = []
        if preferred_strike is not None:
            exact_match = next(
                (
                    r for r in option_rows
                    if _safe_float(r.get("strike")) == float(preferred_strike)
                    and r.get("optionType") == opt_type
                ),
                None,
            )
            if exact_match is not None:
                candidates.append(exact_match)

        if not candidates and atm_strike is not None:
            itm_strike = (
                atm_strike - config.STRIKE_STEP
                if opt_type == "CE"
                else atm_strike + config.STRIKE_STEP
            )
            for target_strike in (atm_strike, itm_strike):
                match = next(
                    (
                        r for r in option_rows
                        if _safe_float(r.get("strike")) == float(target_strike)
                        and r.get("optionType") == opt_type
                    ),
                    None,
                )
                if match is not None:
                    candidates.append(match)

        if not candidates:
            option_reason = f"Candidate ATM/1-ITM {opt_type} contracts unavailable."
        else:
            def _max_ext_pct(rvol_val: Optional[float], sq_active: bool) -> float:
                if sq_active or (
                    rvol_val is not None
                    and rvol_val >= config.OPTION_VWAP_HIGH_RVOL_THRESHOLD
                ):
                    return float(config.OPTION_VWAP_HIGH_RVOL_MAX_EXTENSION_PCT)
                return float(config.OPTION_VWAP_MAX_EXTENSION_PCT)

            confirmed_row = None
            for cand in candidates:
                ltp = _safe_float(cand.get("ltp"))
                vwap = _safe_float(cand.get("vwap10m"))
                rvol = _safe_float(cand.get("volumeRatio"))
                c_kt = cand.get("key_takeaway") if isinstance(cand.get("key_takeaway"), dict) else {}
                c_sq = bool(
                    c_kt.get("squeeze_active")
                    and (
                        c_kt.get("sentiment") == effective_bias
                        or c_kt.get("squeeze_side") == opt_type
                    )
                )
                ext_mult = 1.0 + (_max_ext_pct(rvol, c_sq) / 100.0)
                if (
                    ltp is not None
                    and ltp > 0.0
                    and vwap is not None
                    and vwap > 0.0
                    and ltp > vwap
                    and ltp <= vwap * ext_mult
                    and rvol is not None
                    and rvol >= config.OPTION_MIN_RVOL_RATIO
                ):
                    confirmed_row = cand
                    break

            chosen = confirmed_row if confirmed_row is not None else candidates[0]
            c_strike = int(round(float(chosen["strike"])))
            candidate_contract = f"NIFTY {c_strike} {opt_type}"
            c_ltp = _safe_float(chosen.get("ltp"))
            c_vwap = _safe_float(chosen.get("vwap10m"))
            c_rvol = _safe_float(chosen.get("volumeRatio"))
            candidate_rvol = c_rvol

            chosen_kt = chosen.get("key_takeaway") if isinstance(chosen.get("key_takeaway"), dict) else {}
            if chosen_kt.get("squeeze_active") and (
                chosen_kt.get("sentiment") == effective_bias
                or chosen_kt.get("squeeze_side") == opt_type
            ):
                squeeze_active = True
                squeeze_bonus = 10

            chosen_max_ext_pct = _max_ext_pct(c_rvol, squeeze_active)
            chosen_ext_mult = 1.0 + (chosen_max_ext_pct / 100.0)

            if c_vwap is None or c_vwap <= 0.0:
                candidate_vwap_status = "Warming"
                option_reason = f"{candidate_contract} 10M VWAP is warming up."
            elif c_ltp is not None and c_ltp > c_vwap:
                candidate_vwap_status = "Above"
                if confirmed_row is not None:
                    option_confirmed = True
                    option_reason = (
                        f"{candidate_contract} LTP {c_ltp:.2f} > 10M VWAP {c_vwap:.2f} "
                        f"(Above) with RVOL {c_rvol:.2f}x >= {config.OPTION_MIN_RVOL_RATIO:.1f}x."
                    )
                elif c_ltp > c_vwap * chosen_ext_mult:
                    stretch_pct = ((c_ltp - c_vwap) / c_vwap) * 100.0
                    option_reason = (
                        f"{candidate_contract} is over-extended (+{stretch_pct:.1f}% above "
                        f"10M VWAP {c_vwap:.2f}; max +{chosen_max_ext_pct:.1f}% allowed)."
                    )
                else:
                    rvol_txt = f"{c_rvol:.2f}x" if c_rvol is not None else "N/A"
                    option_reason = (
                        f"{candidate_contract} is Above 10M VWAP ({c_ltp:.2f} > {c_vwap:.2f}), "
                        f"but RVOL {rvol_txt} < {config.OPTION_MIN_RVOL_RATIO:.1f}x."
                    )
            else:
                candidate_vwap_status = "Below"
                ltp_txt = f"{c_ltp:.2f}" if c_ltp is not None else "N/A"
                option_reason = (
                    f"{candidate_contract} LTP {ltp_txt} <= 10M VWAP {c_vwap:.2f} "
                    "(10M VWAP status Below)."
                )

            if squeeze_active:
                option_reason += " [SQUEEZE IN PROGRESS +10]"

    early_momentum_adx_override = (
        not spot_confirmed
        and not market_closed
        and option_confirmed
        and candidate_rvol is not None
        and candidate_rvol >= config.EARLY_MOMENTUM_ADX_MIN_RVOL
        and effective_bias in (BIAS_BULLISH, BIAS_BEARISH)
        and regime not in ("SIDEWAYS", "WARMING_UP")
        and ema20_slope is not None
        and (
            (effective_bias == BIAS_BULLISH and ema20_slope > 0.0)
            or (effective_bias == BIAS_BEARISH and ema20_slope < 0.0)
        )
        and adx is not None
        and adx >= config.EARLY_MOMENTUM_MIN_ADX
        and adx <= config.SPOT_ADX_MIN
    )
    if early_momentum_adx_override:
        spot_confirmed = True
        spot_reason = (
            f"Spot confirmed via EARLY_MOMENTUM ADX allowance: "
            f"{config.SPOT_EMA_PERIOD} EMA slope {ema20_slope:+.2f}, "
            f"ADX {adx:.1f} >= {config.EARLY_MOMENTUM_MIN_ADX:.1f} "
            f"(option RVOL {candidate_rvol:.2f}x >= {config.EARLY_MOMENTUM_ADX_MIN_RVOL:.1f}x), "
            f"regime {regime}."
        )

    eval_epoch = current_time if current_time is not None else time.time()
    entry_cutoff_blocked = False
    orb_blocked = False
    resolved_orb_status = orb_status
    hi = _safe_float(orb_high)
    lo = _safe_float(orb_low)
    cur_spot = _safe_float(spot_price)
    if cur_spot is None and spot_history:
        last_sample = list(spot_history)[-1]
        cur_spot = _safe_float(
            getattr(last_sample, "price", getattr(last_sample, "ltp", None))
            if not isinstance(last_sample, dict)
            else last_sample.get("price", last_sample.get("ltp"))
        )
    if hi is not None and lo is not None and cur_spot is not None:
        if cur_spot > hi:
            resolved_orb_status = "ABOVE_ORB_HIGH"
        elif cur_spot < lo:
            resolved_orb_status = "BELOW_ORB_LOW"
        else:
            resolved_orb_status = "INSIDE_ORB"

    if not market_closed:
        ist_dt = datetime.fromtimestamp(eval_epoch, tz=IST_TZ)
        orb_momentum_override = (
            config.ORB_EARLY_MOMENTUM_BYPASS_ENABLED
            and option_confirmed
            and effective_bias in (BIAS_BULLISH, BIAS_BEARISH)
            and candidate_rvol is not None
            and candidate_rvol >= config.ORB_EARLY_MOMENTUM_MIN_RVOL
        )
        if ist_dt.time() >= ENTRY_CUTOFF_TIME:
            entry_cutoff_blocked = True
        elif (
            resolved_orb_status == "INSIDE_ORB"
            and ORB_END_TIME <= ist_dt.time() < dt_time(11, 0)
            and not squeeze_active
            and not orb_momentum_override
        ):
            orb_blocked = True

    if entry_cutoff_blocked:
        status = "WAITING"
        missing_leg = "BOTH" if not spot_confirmed and not option_confirmed else (
            "SPOT" if not spot_confirmed else ("OPTION" if not option_confirmed else "NONE")
        )
        reason = "Late-session cutoff (15:10 IST): new SNIPER READY entries blocked after 03:10 PM."
    elif orb_blocked:
        status = "WAITING"
        missing_leg = "ORB"
        reason = "Spot inside 09:15–09:30 ORB range — awaiting breakout or writer squeeze."
    elif spot_confirmed and option_confirmed:
        status = "PASS"
        missing_leg = "NONE"
        reason = f"Dual-VWAP PASS — {spot_reason} {option_reason}"
    else:
        status = "WAITING"
        if not spot_confirmed and not option_confirmed:
            missing_leg = "BOTH"
            reason = f"Missing Spot & Option VWAP legs — Spot: {spot_reason} Option: {option_reason}"
        elif not spot_confirmed:
            missing_leg = "SPOT"
            reason = f"Missing Spot leg — {spot_reason}"
        else:
            missing_leg = "OPTION"
            reason = f"Missing Option VWAP leg — {option_reason}"

    return {
        "status": status,
        "spotConfirmed": spot_confirmed,
        "optionConfirmed": option_confirmed,
        "spotReason": spot_reason,
        "optionReason": option_reason,
        "missingLeg": missing_leg,
        "entryCutoffBlocked": entry_cutoff_blocked,
        "orbBlocked": orb_blocked,
        "squeezeActive": squeeze_active,
        "squeezeBonus": squeeze_bonus,
        "reason": reason,
        "effectiveBias": effective_bias,
        "ema20": ema20,
        "ema20Slope": ema20_slope,
        "adx": adx,
        "regime": regime,
        "candidateContract": candidate_contract,
        "candidateVwapStatus": candidate_vwap_status,
        "candidateVolumeRatio": candidate_rvol,
    }


def _resolve_selected_contract_takeaway(
    selected_contract: Optional[Dict[str, Any]],
    option_rows: Optional[List[Dict[str, Any]]],
) -> Optional[Dict[str, Any]]:
    if not isinstance(selected_contract, dict):
        return None
    kt = selected_contract.get("key_takeaway")
    if isinstance(kt, dict) and kt.get("label"):
        return kt

    sel_strike = _safe_float(selected_contract.get("strike"))
    sel_type = selected_contract.get("option_type")
    if sel_strike is None or not option_rows:
        return None

    for row in option_rows:
        if not isinstance(row, dict):
            continue
        if _safe_float(row.get("strike")) == float(sel_strike) and (
            sel_type is None or row.get("optionType") == sel_type
        ):
            r_kt = row.get("key_takeaway")
            if isinstance(r_kt, dict) and r_kt.get("label"):
                return r_kt
    return None


def _resolve_selected_contract_takeaway_label(
    selected_contract: Optional[Dict[str, Any]],
    option_rows: Optional[List[Dict[str, Any]]],
) -> Optional[str]:
    kt = _resolve_selected_contract_takeaway(selected_contract, option_rows)
    return str(kt["label"]) if isinstance(kt, dict) and kt.get("label") else None


def evaluate_straddle_decay(
    straddle_history: Any,
    atm_strike: Optional[float] = None,
    ce_ltp: Optional[float] = None,
    pe_ltp: Optional[float] = None,
    block_enabled: bool = True,
    market_closed: bool = False,
    selected_contract: Optional[Dict[str, Any]] = None,
    option_rows: Optional[List[Dict[str, Any]]] = None,
    spot_regime: Optional[str] = None,
    spot_bias_5m: Optional[str] = None,
    spot_bias_15m: Optional[str] = None,
    adx: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Upgrade 4: ATM Straddle Decay Check (Chop Filter).
    Computes combined ATM premium (ATM CE LTP + ATM PE LTP) and tracks
    1-minute and 5-minute rolling bars:
      - EXPANDING if combined_atm_premium increased over last completed 5m bar
        OR is above its 5-bar moving average.
      - DECAYING if it decreased.
    """
    filtered: List[Dict[str, float]] = []
    for item in list(straddle_history or []):
        item_strike = (
            item.get("atm_strike", item.get("atmStrike"))
            if isinstance(item, dict)
            else getattr(item, "atm_strike", None)
        )
        if atm_strike is not None and item_strike is not None and float(item_strike) != float(atm_strike):
            continue
        ts = _safe_float(
            item.get("ts", item.get("timestamp"))
            if isinstance(item, dict)
            else getattr(item, "ts", None)
        )
        prem = _safe_float(
            item.get("combined_premium", item.get("combinedAtmPremium"))
            if isinstance(item, dict)
            else getattr(item, "combined_premium", None)
        )
        if ts is not None and prem is not None and prem > 0.0:
            filtered.append({"ts": ts, "combined_premium": prem})

    filtered.sort(key=lambda x: x["ts"])

    current_premium: Optional[float] = None
    if ce_ltp is not None and pe_ltp is not None and ce_ltp > 0.0 and pe_ltp > 0.0:
        current_premium = round(ce_ltp + pe_ltp, 2)
    elif filtered:
        current_premium = round(filtered[-1]["combined_premium"], 2)

    if current_premium is None:
        return {
            "atmStrike": atm_strike,
            "combinedAtmPremium": None,
            "ceLtp": ce_ltp,
            "peLtp": pe_ltp,
            "straddleState": "NEUTRAL" if market_closed else "WARMING_UP",
            "netChange": None,
            "pctChange": None,
            "referencePremium": None,
            "ma5Bar": None,
            "last5mClose": None,
            "blockEnabled": block_enabled,
            "isBlocked": False,
            "writerTrapOverride": False,
            "reason": "Market is closed." if market_closed else "Waiting for ATM CE and PE premiums.",
        }

    bars_1m = build_ohlc_bars(filtered, interval_seconds=60, value_attrs=("combined_premium",))
    bars_5m = build_ohlc_bars(filtered, interval_seconds=300, value_attrs=("combined_premium",))

    latest_ts = filtered[-1]["ts"] if filtered else time.time()
    current_1m_bucket = float(int(latest_ts // 60) * 60)
    current_5m_bucket = float(int(latest_ts // 300) * 300)

    completed_1m = [b for b in bars_1m if b["ts"] < current_1m_bucket]
    completed_5m = [b for b in bars_5m if b["ts"] < current_5m_bucket]

    last_5m_close: Optional[float] = (
        round(completed_5m[-1]["close"], 2) if completed_5m else None
    )

    ma5_source = completed_5m[-5:] if len(completed_5m) >= 5 else (
        completed_1m[-5:] if len(completed_1m) >= 5 else []
    )
    ma5_bar: Optional[float] = (
        round(sum(b["close"] for b in ma5_source) / float(len(ma5_source)), 2)
        if ma5_source
        else None
    )

    if market_closed:
        ref_premium = last_5m_close if last_5m_close is not None else ma5_bar
        net_chg = round(current_premium - ref_premium, 2) if ref_premium is not None else None
        pct_chg = (
            round((net_chg / ref_premium) * 100.0, 2)
            if (net_chg is not None and ref_premium and ref_premium > 0.0)
            else None
        )
        return {
            "atmStrike": atm_strike,
            "combinedAtmPremium": current_premium,
            "ceLtp": ce_ltp,
            "peLtp": pe_ltp,
            "straddleState": "NEUTRAL",
            "netChange": net_chg,
            "pctChange": pct_chg,
            "referencePremium": ref_premium,
            "ma5Bar": ma5_bar,
            "last5mClose": last_5m_close,
            "blockEnabled": block_enabled,
            "isBlocked": False,
            "writerTrapOverride": False,
            "reason": "Market is closed; ATM straddle chop filter paused.",
        }

    if last_5m_close is None and ma5_bar is None:
        return {
            "atmStrike": atm_strike,
            "combinedAtmPremium": current_premium,
            "ceLtp": ce_ltp,
            "peLtp": pe_ltp,
            "straddleState": "WARMING_UP",
            "netChange": None,
            "pctChange": None,
            "referencePremium": None,
            "ma5Bar": None,
            "last5mClose": None,
            "blockEnabled": block_enabled,
            "isBlocked": False,
            "writerTrapOverride": False,
            "reason": (
                f"ATM straddle warming up ({len(completed_1m)}/5 1M bars, "
                f"{len(completed_5m)}/1 5M bars)."
            ),
        }

    above_5m = last_5m_close is not None and current_premium > last_5m_close
    above_ma5 = ma5_bar is not None and current_premium > ma5_bar
    below_5m = last_5m_close is not None and current_premium < last_5m_close
    below_ma5 = ma5_bar is not None and current_premium < ma5_bar

    if above_5m:
        straddle_state = "EXPANDING"
        ref_premium = last_5m_close
        ref_label = "ref"
    elif above_ma5:
        straddle_state = "EXPANDING"
        ref_premium = ma5_bar
        ref_label = "5-bar MA"
    elif below_5m:
        straddle_state = "DECAYING"
        ref_premium = last_5m_close
        ref_label = "ref"
    elif below_ma5:
        straddle_state = "DECAYING"
        ref_premium = ma5_bar
        ref_label = "5-bar MA"
    else:
        straddle_state = "NEUTRAL"
        ref_premium = last_5m_close if last_5m_close is not None else ma5_bar
        ref_label = "ref" if last_5m_close is not None else "5-bar MA"

    net_change = round(current_premium - ref_premium, 2) if ref_premium is not None else 0.0
    pct_change = (
        round((net_change / ref_premium) * 100.0, 2)
        if (ref_premium is not None and ref_premium > 0.0)
        else 0.0
    )

    is_blocked = bool(block_enabled and straddle_state == "DECAYING")
    writer_trap_override = False
    if is_blocked and isinstance(selected_contract, dict) and selected_contract.get("moneyness") == "1-ITM":
        takeaway = _resolve_selected_contract_takeaway(selected_contract, option_rows) or {}
        takeaway_label = takeaway.get("label")
        if takeaway.get("squeeze_active") or takeaway_label in ("BULLISH UNWINDING", "BEARISH UNWINDING"):
            is_blocked = False
            writer_trap_override = True

    trend_override = False
    if is_blocked:
        has_oi_support = False
        takeaway = _resolve_selected_contract_takeaway(selected_contract, option_rows)
        if isinstance(takeaway, dict):
            kt_label = str(takeaway.get("label") or "").strip().upper()
            if kt_label and kt_label != "NEUTRAL":
                has_oi_support = True
        if not has_oi_support and option_rows and spot_bias_15m in (BIAS_BULLISH, BIAS_BEARISH):
            opp_type = "PE" if spot_bias_15m == BIAS_BULLISH else "CE"
            target_strike = (
                _safe_float(selected_contract.get("strike"))
                if isinstance(selected_contract, dict)
                else _safe_float(atm_strike)
            )
            if target_strike is None:
                target_strike = _safe_float(atm_strike)
            if target_strike is not None:
                for row in option_rows:
                    if not isinstance(row, dict):
                        continue
                    if (
                        _safe_float(row.get("strike")) == float(target_strike)
                        and row.get("optionType") == opp_type
                    ):
                        opp_d15 = _safe_float(row.get("delta_oi_15m"))
                        if opp_d15 is not None and opp_d15 < 0.0:
                            has_oi_support = True
                        break

        if (
            spot_regime == "TRENDING"
            and spot_bias_5m in (BIAS_BULLISH, BIAS_BEARISH)
            and spot_bias_5m == spot_bias_15m
            and adx is not None
            and adx > 20.0
            and pct_change > -5.0
            and has_oi_support
        ):
            is_blocked = False
            trend_override = True

    reason = (
        f"ATM Straddle {straddle_state}: {current_premium:.2f} "
        f"({net_change:+.2f} pts / {pct_change:+.2f}% vs {ref_label} {ref_premium:.2f})."
    )
    if writer_trap_override:
        contract_label = selected_contract.get("symbol") or "1-ITM contract"
        takeaway_label = _resolve_selected_contract_takeaway_label(selected_contract, option_rows)
        reason += f" Override active: {contract_label} (1-ITM) writer squeeze ({takeaway_label}) bypasses decay block."
    elif trend_override:
        reason += (
            f" Override active: TRENDING {spot_bias_15m} (5M+15M aligned, "
            f"ADX {adx:.1f} > 20, straddle {pct_change:+.2f}% > -5.0%) bypasses decay block."
        )
    elif is_blocked:
        reason += " Sniper entry blocked due to premium decay/chop."

    return {
        "atmStrike": atm_strike,
        "combinedAtmPremium": current_premium,
        "ceLtp": ce_ltp,
        "peLtp": pe_ltp,
        "straddleState": straddle_state,
        "netChange": net_change,
        "pctChange": pct_change,
        "referencePremium": ref_premium,
        "ma5Bar": ma5_bar,
        "last5mClose": last_5m_close,
        "blockEnabled": block_enabled,
        "isBlocked": is_blocked,
        "writerTrapOverride": writer_trap_override,
        "trendOverride": trend_override,
        "reason": reason,
    }


def select_best_option_contract(
    spot_price: Optional[float],
    bias: str,
    option_rows: Optional[List[Dict[str, Any]]],
    atm_strike: Optional[float] = None,
    straddle_state: str = "WARMING_UP",
    adx: Optional[float] = None,
    config: SignalEngineConfig = DEFAULT_CONFIG,
    market_closed: bool = False,
    current_time: Optional[float] = None,
) -> Optional[Dict[str, Any]]:
    """
    Upgrade 5 + Trend Capture Default + 0DTE Expiry Protection:
    Prefers 1-ITM (ATM - 50 for CE, ATM + 50 for PE) by default all day for
    higher Delta and lower Theta decay, switching to ATM only at/after 13:30 IST
    when ADX > 25, straddle_state == "EXPANDING", and the ATM strike confirms
    key_takeaway.squeeze_active == True. Deprioritizes sub-35 ATM contracts
    whenever 1-ITM is eligible.
    """
    if market_closed or bias not in (BIAS_BULLISH, BIAS_BEARISH) or not option_rows:
        return None

    if spot_price is not None and spot_price > 0:
        resolved_atm = float(round(spot_price / config.STRIKE_STEP) * config.STRIKE_STEP)
    elif atm_strike is not None and atm_strike > 0:
        resolved_atm = float(atm_strike)
    else:
        return None

    opt_type = "CE" if bias == BIAS_BULLISH else "PE"
    itm_strike = (
        resolved_atm - config.STRIKE_STEP
        if opt_type == "CE"
        else resolved_atm + config.STRIKE_STEP
    )

    def _find_candidate(strike_val: float, moneyness: str) -> Optional[Dict[str, Any]]:
        row = next(
            (
                r for r in option_rows
                if _safe_float(r.get("strike")) == float(strike_val)
                and r.get("optionType") == opt_type
            ),
            None,
        )
        if row is None:
            return None
        ltp = _safe_float(row.get("ltp"))
        oi = _safe_float(row.get("oi"))
        vol = _safe_float(row.get("volume"))
        if ltp is None or ltp <= 0.0 or oi is None or oi <= 0.0 or vol is None or vol <= 0.0:
            return None
        vwap = _safe_float(row.get("vwap10m"))
        rvol = _safe_float(row.get("volumeRatio"))
        row_kt = row.get("key_takeaway") if isinstance(row.get("key_takeaway"), dict) else {}
        row_squeeze = bool(row_kt.get("squeeze_active"))
        max_ext_pct = (
            float(config.OPTION_VWAP_HIGH_RVOL_MAX_EXTENSION_PCT)
            if (
                row_squeeze
                or (rvol is not None and rvol >= config.OPTION_VWAP_HIGH_RVOL_THRESHOLD)
            )
            else float(config.OPTION_VWAP_MAX_EXTENSION_PCT)
        )
        ext_mult = 1.0 + (max_ext_pct / 100.0)
        vwap_confirmed = (
            vwap is not None
            and vwap > 0.0
            and ltp > vwap
            and ltp <= vwap * ext_mult
            and rvol is not None
            and rvol >= config.OPTION_MIN_RVOL_RATIO
        )
        return {
            "row": row,
            "strike": float(strike_val),
            "moneyness": moneyness,
            "ltp": ltp,
            "vwap10m": vwap,
            "rvol": rvol,
            "max_ext_pct": max_ext_pct,
            "ext_mult": ext_mult,
            "vwap_confirmed": vwap_confirmed,
        }

    atm_cand = _find_candidate(resolved_atm, "ATM")
    itm_cand = _find_candidate(itm_strike, "1-ITM")
    eligible_candidates = [c for c in (atm_cand, itm_cand) if c is not None]

    if not eligible_candidates:
        return None

    # On 0DTE/expiry sessions, avoid sub-35 ATM noise traps whenever 1-ITM is eligible.
    if itm_cand is not None and atm_cand is not None and atm_cand["ltp"] < 35.0:
        candidates = [itm_cand]
    else:
        candidates = eligible_candidates

    vwap_passing = [c for c in candidates if c["vwap_confirmed"]]
    pool = vwap_passing if vwap_passing else candidates

    eval_epoch = current_time if current_time is not None else time.time()
    ist_dt = datetime.fromtimestamp(eval_epoch, tz=IST_TZ)
    is_after_1330 = ist_dt.time() >= dt_time(13, 30)
    atm_kt = (
        atm_cand["row"].get("key_takeaway")
        if (atm_cand is not None and isinstance(atm_cand["row"].get("key_takeaway"), dict))
        else {}
    )
    atm_squeeze_active = bool(atm_kt.get("squeeze_active"))
    atm_late_momentum = (
        is_after_1330
        and adx is not None
        and adx > 25.0
        and straddle_state == "EXPANDING"
        and atm_squeeze_active
    )

    if len(pool) == 1:
        chosen = pool[0]
        if chosen["vwap_confirmed"]:
            tie_reason = (
                f"Only {chosen['moneyness']} passed Option 10M VWAP + "
                f"RVOL >= {config.OPTION_MIN_RVOL_RATIO:.1f}x confirmation"
            )
        else:
            tie_reason = f"Only {chosen['moneyness']} met eligibility liquidity filters"
    else:
        if atm_late_momentum and atm_cand in pool:
            chosen = atm_cand
            tie_reason = (
                f"ATM selected after 13:30 IST for late-session Gamma expansion "
                f"(ADX {adx:.1f} > 25, Straddle EXPANDING, writer squeeze active)"
            )
        elif itm_cand in pool:
            chosen = itm_cand
            tie_reason = (
                "1-ITM selected as default primary trend strike "
                "(higher Delta, lower Theta decay)"
            )
        else:
            chosen = pool[0]
            tie_reason = f"{chosen['moneyness']} selected by fallback priority"

    if chosen["vwap_confirmed"]:
        vwap_note = (
            f"10M VWAP confirmed (LTP {chosen['ltp']:.2f} > {chosen['vwap10m']:.2f}, "
            f"RVOL {chosen['rvol']:.2f}x)."
        )
    elif (
        chosen["vwap10m"] is not None
        and chosen["vwap10m"] > 0.0
        and chosen["ltp"] > chosen["vwap10m"] * chosen["ext_mult"]
    ):
        stretch_pct = ((chosen["ltp"] - chosen["vwap10m"]) / chosen["vwap10m"]) * 100.0
        vwap_note = (
            f"Over-extended (+{stretch_pct:.1f}% above 10M VWAP {chosen['vwap10m']:.2f}; "
            f"max +{chosen['max_ext_pct']:.1f}% allowed)."
        )
    else:
        vwap_note = "Option 10M VWAP/RVOL confirmation still pending."

    selection_reason = f"{tie_reason}. {vwap_note}"

    entry_price = round(chosen["ltp"], 2)
    max_chase_price = round(entry_price * 1.015, 2)
    effective_sl_pct = min(0.95, max(0.01, float(config.MAX_OPTION_SL_PCT)))
    max_pct_sl = round(entry_price * (1.0 - effective_sl_pct), 2)
    if entry_price > 0.05:
        min_sl_points = max(3.0, round(entry_price * 0.04, 2))
        max_allowed_sl = round(max(0.01, entry_price - min_sl_points), 2)
        max_pct_sl = min(max_pct_sl, max_allowed_sl)
        max_pct_sl = max(0.01, max_pct_sl)
    else:
        min_sl_points = max(0.01, round(entry_price * 0.5, 2))
        max_pct_sl = round(max(0.01, entry_price - min_sl_points), 2)

    vwap_val = chosen["vwap10m"]
    rounded_vwap = round(vwap_val, 2) if vwap_val is not None else None

    if (
        rounded_vwap is not None
        and 0.0 < rounded_vwap < entry_price
        and round(entry_price - rounded_vwap, 2) >= min_sl_points
    ):
        stop_loss = max(rounded_vwap, max_pct_sl)
    else:
        stop_loss = max_pct_sl

    stop_loss = max(0.01, min(stop_loss, round(max(0.01, entry_price - 0.01), 2)))
    sl_points = round(max(0.01, entry_price - stop_loss), 2)
    sl_pct = round((sl_points / entry_price) * 100.0, 1) if entry_price > 0.0 else 0.0
    target_1 = round(entry_price + (sl_points * 1.5), 2)
    target_2 = round(entry_price + (sl_points * 2.5), 2)

    suggested_qty = max(1, int(config.NIFTY_LOT_SIZE) * max(1, int(config.DEFAULT_LOTS)))
    capital_required = round(entry_price * suggested_qty, 2)
    max_risk_inr = round(sl_points * suggested_qty, 2)

    return {
        "strike": chosen["strike"],
        "option_type": opt_type,
        "symbol": f"NIFTY {int(round(chosen['strike']))} {opt_type}",
        "moneyness": chosen["moneyness"],
        "ltp": entry_price,
        "vwap10m": round(vwap_val, 2) if vwap_val is not None else None,
        "rvol": round(chosen["rvol"], 2) if chosen["rvol"] is not None else None,
        "delta_oi_15m": chosen["row"].get("delta_oi_15m"),
        "selection_reason": selection_reason,
        "entry_price": entry_price,
        "max_chase_price": max_chase_price,
        "stop_loss": stop_loss,
        "sl_points": sl_points,
        "sl_pct": sl_pct,
        "target_1": target_1,
        "target_2": target_2,
        "suggested_qty": suggested_qty,
        "capital_required": capital_required,
        "max_risk_inr": max_risk_inr,
        "key_takeaway": chosen["row"].get("key_takeaway"),
    }


# ============================================================
# 8. MAIN SIGNAL ENGINE INTERFACE
# ============================================================

def evaluate_market_signal(
    spot_history: Any,
    token_states: Dict[str, Any],
    atm_strike: Optional[float],
    config: SignalEngineConfig = DEFAULT_CONFIG,
    current_time: Optional[float] = None,
    option_rows: Optional[List[Dict[str, Any]]] = None,
    straddle_history: Any = None,
    ce_ltp: Optional[float] = None,
    pe_ltp: Optional[float] = None,
    market_closed: bool = False,
    spot_price: Optional[float] = None,
    straddle_atm: Optional[float] = None,
    orb_high: Optional[float] = None,
    orb_low: Optional[float] = None,
) -> MarketSignalResult:
    """
    Main evaluation pipeline:
    1. Calculates 5M Structure, 3M Impulse, 1M Execution
    2. Calculates Aggregate Option OI Flow, Acceleration, and Persistence
    3. Calculates Relative Volume (RVOL)
    4. Evaluates Multi-Timeframe Alignment & Early Move Detection
    5. Calculates Transparent Score & Confidence
    6. Formulates Explainable Reason
    """
    s5m = calculate_spot_metric(
        spot_history,
        window_seconds=config.WINDOW_5M_SECONDS,
        min_move=config.MIN_5M_PRICE_MOVE,
        strong_move=config.STRONG_5M_PRICE_MOVE,
        max_weight=config.WEIGHT_5M_STRUCTURE,
        current_time=current_time,
    )

    i3m = calculate_spot_metric(
        spot_history,
        window_seconds=config.WINDOW_3M_SECONDS,
        min_move=config.MIN_3M_PRICE_MOVE,
        strong_move=config.STRONG_3M_PRICE_MOVE,
        max_weight=config.WEIGHT_3M_IMPULSE,
        current_time=current_time,
    )

    e1m = calculate_spot_metric(
        spot_history,
        window_seconds=config.WINDOW_1M_SECONDS,
        min_move=config.MIN_1M_PRICE_MOVE,
        strong_move=config.STRONG_1M_PRICE_MOVE,
        max_weight=config.WEIGHT_1M_EXECUTION,
        current_time=current_time,
    )

    s15m = calculate_spot_metric(
        spot_history,
        window_seconds=900.0,
        min_move=config.MIN_5M_PRICE_MOVE * 1.5,
        strong_move=config.STRONG_5M_PRICE_MOVE * 1.5,
        max_weight=config.WEIGHT_5M_STRUCTURE,
        current_time=current_time,
    )

    oi_flow, rvol = evaluate_aggregate_oi_flow(
        token_states,
        atm_strike,
        config=config,
    )

    direction, bias, alignment = determine_alignment_and_direction(
        structure5m=s5m,
        impulse3m=i3m,
        execution1m=e1m,
        oi_flow=oi_flow,
        rvol=rvol,
        structure15m=s15m,
    )

    score, confidence, reason, breakdown = calculate_signal_score_and_confidence(
        structure5m=s5m,
        impulse3m=i3m,
        execution1m=e1m,
        oi_flow=oi_flow,
        rvol=rvol,
        direction=direction,
        bias=bias,
        alignment=alignment,
        config=config,
    )

    spot_eval = _evaluate_spot_vwap_leg(
        spot_history=spot_history,
        bias=bias,
        config=config,
        market_closed=market_closed,
        current_time=current_time,
    )

    pre_straddle_monitor = evaluate_straddle_decay(
        straddle_history=straddle_history,
        atm_strike=straddle_atm if straddle_atm is not None else atm_strike,
        ce_ltp=ce_ltp,
        pe_ltp=pe_ltp,
        block_enabled=config.STRADDLE_DECAY_BLOCK_ENABLED,
        market_closed=market_closed,
    )

    latest_spot = spot_price
    if latest_spot is None and spot_history:
        last_spot = list(spot_history)[-1]
        latest_spot = _safe_float(
            getattr(last_spot, "price", getattr(last_spot, "ltp", None))
            if not isinstance(last_spot, dict)
            else last_spot.get("price", last_spot.get("ltp"))
        )

    effective_contract_bias = (
        bias
        if bias in (BIAS_BULLISH, BIAS_BEARISH)
        else spot_eval.get("effectiveBias", bias)
    )
    if (
        s15m.is_ready
        and s15m.direction in (BIAS_BULLISH, BIAS_BEARISH)
        and s5m.direction == BIAS_NEUTRAL
        and effective_contract_bias != s15m.direction
    ):
        effective_contract_bias = s15m.direction

    recommended_contract = select_best_option_contract(
        spot_price=latest_spot,
        bias=effective_contract_bias,
        option_rows=option_rows,
        atm_strike=atm_strike,
        straddle_state=pre_straddle_monitor.get("straddleState", "WARMING_UP"),
        adx=spot_eval.get("adx"),
        config=config,
        market_closed=market_closed,
        current_time=current_time,
    )

    straddle_monitor = evaluate_straddle_decay(
        straddle_history=straddle_history,
        atm_strike=straddle_atm if straddle_atm is not None else atm_strike,
        ce_ltp=ce_ltp,
        pe_ltp=pe_ltp,
        block_enabled=config.STRADDLE_DECAY_BLOCK_ENABLED,
        market_closed=market_closed,
        selected_contract=recommended_contract,
        option_rows=option_rows,
        spot_regime=spot_eval.get("regime"),
        spot_bias_5m=s5m.direction,
        spot_bias_15m=s15m.direction,
        adx=spot_eval.get("adx"),
    )

    effective_bias = spot_eval.get("effectiveBias", bias)
    expected_option_type = (
        "CE"
        if effective_bias == BIAS_BULLISH
        else ("PE" if effective_bias == BIAS_BEARISH else None)
    )
    use_recommended_for_vwap = bool(
        recommended_contract is not None
        and expected_option_type is not None
        and recommended_contract.get("option_type") == expected_option_type
    )

    orb_eval = evaluate_orb_status(
        spot_history=spot_history,
        spot_price=latest_spot,
        current_time=current_time,
        orb_high=orb_high,
        orb_low=orb_low,
        market_closed=market_closed,
    )

    dual_vwap = evaluate_dual_vwap_confirmation(
        spot_history=spot_history,
        bias=bias,
        option_rows=option_rows,
        atm_strike=atm_strike,
        config=config,
        market_closed=market_closed,
        current_time=current_time,
        preferred_strike=recommended_contract["strike"] if use_recommended_for_vwap else None,
        preferred_option_type=recommended_contract["option_type"] if use_recommended_for_vwap else None,
        orb_status=orb_eval["orbStatus"],
        orb_high=orb_eval["orbHigh"],
        orb_low=orb_eval["orbLow"],
        spot_price=latest_spot,
        _spot_eval=spot_eval,
    )

    squeeze_bonus = float(dual_vwap.get("squeezeBonus") or 0.0)
    if squeeze_bonus > 0.0:
        score = round(min(100.0, score + squeeze_bonus), 1)
        breakdown = dict(breakdown)
        breakdown["squeezeBonus"] = squeeze_bonus
        breakdown["total"] = score
        reason = f"{reason} [Writer Squeeze Fuel +10]".strip()
    else:
        breakdown = dict(breakdown)
        breakdown["squeezeBonus"] = 0.0

    pre_breakout_coil = evaluate_pre_breakout_coil(
        spot_history=spot_history,
        regime=spot_eval.get("regime", "WARMING_UP"),
        option_rows=option_rows,
        atm_strike=atm_strike,
        straddle_monitor=straddle_monitor,
        current_time=current_time,
        market_closed=market_closed,
    )

    return MarketSignalResult(
        direction=direction,
        bias=bias,
        score=score,
        confidence=confidence,
        structure5m={
            "direction": s5m.direction,
            "change": s5m.change,
            "percent": s5m.change_pct,
            "strength": s5m.strength,
            "score": s5m.score,
            "isReady": s5m.is_ready,
        },
        impulse3m={
            "direction": i3m.direction,
            "change": i3m.change,
            "percent": i3m.change_pct,
            "strength": i3m.strength,
            "score": i3m.score,
            "isReady": i3m.is_ready,
        },
        execution1m={
            "direction": e1m.direction,
            "change": e1m.change,
            "percent": e1m.change_pct,
            "strength": e1m.strength,
            "score": e1m.score,
            "isReady": e1m.is_ready,
        },
        alignment=alignment,
        oiFlow={
            "bias": oi_flow.bias,
            "changePct": oi_flow.change_pct,
            "acceleration": oi_flow.acceleration,
            "accelerationVal": oi_flow.acceleration_val,
            "persistence": oi_flow.persistence,
            "persistenceScore": oi_flow.persistence_score,
            "score": oi_flow.score,
            "reason": oi_flow.reason,
        },
        relativeVolume={
            "ratio": rvol.ratio,
            "level": rvol.level,
            "score": rvol.score,
            "currentVolume": rvol.current_volume,
            "baselineVolume": rvol.baseline_volume,
        },
        reason=reason,
        breakdown=breakdown,
        dualVwapConfirmation=dual_vwap,
        straddleMonitor=straddle_monitor,
        recommendedContract=recommended_contract,
        orbHigh=orb_eval["orbHigh"],
        orbLow=orb_eval["orbLow"],
        orbStatus=orb_eval["orbStatus"],
        preBreakoutCoil=pre_breakout_coil,
    )
