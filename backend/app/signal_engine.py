from __future__ import annotations

import logging
import math
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("oi_app.signal_engine")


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
    RVOL_LOOKBACK_SECONDS: float = 300.0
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
    latest_price = getattr(latest, "price", getattr(latest, "ltp", None))
    latest_ts = getattr(latest, "ts", getattr(latest, "timestamp", None))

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

    prior_price = getattr(prior, "price", getattr(prior, "ltp", None))
    prior_ts = getattr(prior, "ts", getattr(prior, "timestamp", None))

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
    lookback_seconds: float = 300.0,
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

    prior_vol = _safe_float(getattr(prior, "volume", None)) or latest_vol
    current_incremental = max(0.0, latest_vol - prior_vol)

    cutoff_ts = latest_ts - lookback_seconds
    historical_windows: List[float] = []

    for i in range(1, len(snaps) - 1):
        s_curr = snaps[i]
        s_curr_ts = _safe_float(getattr(s_curr, "ts", None))
        s_curr_vol = _safe_float(getattr(s_curr, "volume", None))

        if s_curr_ts is None or s_curr_vol is None or s_curr_ts < cutoff_ts:
            continue

        s_prev = _find_snapshot_near_time(snaps[:i], window_seconds, s_curr_ts)
        if s_prev is not None:
            s_prev_vol = _safe_float(getattr(s_prev, "volume", None))
            if s_prev_vol is not None:
                inc = max(0.0, s_curr_vol - s_prev_vol)
                if inc > 0:
                    historical_windows.append(inc)

    if historical_windows:
        baseline = sum(historical_windows) / len(historical_windows)
    else:
        baseline = current_incremental if current_incremental > 0 else 1.0

    ratio = round(current_incremental / baseline, 2) if baseline > 0 else 1.0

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

    for token, state in token_states.items():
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
            price_chg = (snaps[-1].ltp - snaps[0].ltp) if hasattr(snaps[0], "ltp") else 0.0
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

    # 3. Early Breakout: 5M neutral/developing, but 3M impulse and 1M execution active
    elif (s5 in (BIAS_NEUTRAL, BIAS_BULLISH)) and i3 == BIAS_BULLISH and e1 == BIAS_BULLISH:
        alignment = "EARLY_BREAKOUT"
        if oi_flow.acceleration == OI_TREND_ACCELERATING or rvol.level in (RVOL_ELEVATED, RVOL_STRONG, RVOL_EXCEPTIONAL):
            direction = DIRECTION_EARLY_BULLISH
        else:
            direction = DIRECTION_BULLISH
        bias = BIAS_BULLISH

    elif (s5 in (BIAS_NEUTRAL, BIAS_BEARISH)) and i3 == BIAS_BEARISH and e1 == BIAS_BEARISH:
        alignment = "EARLY_BREAKOUT"
        if oi_flow.acceleration == OI_TREND_ACCELERATING or rvol.level in (RVOL_ELEVATED, RVOL_STRONG, RVOL_EXCEPTIONAL):
            direction = DIRECTION_EARLY_BEARISH
        else:
            direction = DIRECTION_BEARISH
        bias = BIAS_BEARISH

    # 4. Developing Setup: 3M Strong Impulse starting while 1M confirms or OI flow confirms (5M neutral)
    elif s5 == BIAS_NEUTRAL and i3 == BIAS_BULLISH and (e1 == BIAS_BULLISH or oi_flow.bias == BIAS_BULLISH):
        alignment = "DEVELOPING_SETUP"
        direction = DIRECTION_EARLY_BULLISH
        bias = BIAS_BULLISH

    elif s5 == BIAS_NEUTRAL and i3 == BIAS_BEARISH and (e1 == BIAS_BEARISH or oi_flow.bias == BIAS_BEARISH):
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
# 7. MAIN SIGNAL ENGINE INTERFACE
# ============================================================

def evaluate_market_signal(
    spot_history: Any,
    token_states: Dict[str, Any],
    atm_strike: Optional[float],
    config: SignalEngineConfig = DEFAULT_CONFIG,
    current_time: Optional[float] = None,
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
    )
