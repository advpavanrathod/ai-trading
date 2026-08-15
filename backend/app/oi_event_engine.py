from __future__ import annotations

from dataclasses import dataclass
from typing import Optional


# ============================================================
# PAVAN AI SMART OPTION CHAIN
# STEP 33 — ADVANCED OI EVENT ENGINE
#
# Purpose:
# Detect abnormal:
#
#   PRICE + OI + VOLUME
#
# behaviour for an individual option contract.
#
# IMPORTANT:
#   - Angel One independent
#   - No broker API calls
#   - No order placement
#   - No BUY / SELL decision
#   - Does not override Overall NIFTY Bias
#   - Does not modify TradeReadiness
#
# Output:
#
#   LONG_BUILDUP
#   SHORT_BUILDUP
#   SHORT_COVERING
#   LONG_UNWINDING
#   NONE
#
# with:
#
#   NORMAL
#   STRONG
#   EXPLOSIVE
#
# ============================================================


# ============================================================
# EVENT TYPES
# ============================================================

EVENT_NONE = "NONE"

EVENT_LONG_BUILDUP = "LONG_BUILDUP"
EVENT_SHORT_BUILDUP = "SHORT_BUILDUP"

EVENT_SHORT_COVERING = "SHORT_COVERING"
EVENT_LONG_UNWINDING = "LONG_UNWINDING"


# ============================================================
# EVENT STRENGTH
# ============================================================

STRENGTH_NORMAL = "NORMAL"
STRENGTH_STRONG = "STRONG"
STRENGTH_EXPLOSIVE = "EXPLOSIVE"


# ============================================================
# EVENT METRICS
# ============================================================

@dataclass
class EventMetrics:
    """
    Calculated 60-second event metrics.
    """

    price_change: float
    price_change_pct: float

    oi_change: float
    oi_change_pct: float

    volume_change: float

    average_volume_change: float

    volume_ratio: float


# ============================================================
# EVENT RESULT
# ============================================================

@dataclass
class OiEventResult:
    """
    Final result returned by the OI Event Engine.
    """

    event: str

    strength: str

    confidence: float

    price_change: Optional[float]
    price_change_pct: Optional[float]

    oi_change: Optional[float]
    oi_change_pct: Optional[float]

    volume_change: Optional[float]
    volume_ratio: Optional[float]

    reason: str


# ============================================================
# CONFIGURATION
# ============================================================

@dataclass(frozen=True)
class OiEventConfig:

    # --------------------------------------------------------
    # Main event comparison window
    # --------------------------------------------------------

    EVENT_WINDOW_SECONDS: float = 60.0

    # --------------------------------------------------------
    # Historical volume lookback
    # --------------------------------------------------------

    VOLUME_LOOKBACK_SECONDS: float = 300.0

    # --------------------------------------------------------
    # Minimum movement required before calling an event
    # --------------------------------------------------------

    MIN_PRICE_CHANGE: float = 0.50

    MIN_OI_CHANGE_PCT: float = 0.10

    # --------------------------------------------------------
    # Volume thresholds
    #
    # Current 60-second volume /
    # average historical 60-second volume
    # --------------------------------------------------------

    STRONG_VOLUME_RATIO: float = 1.50

    EXPLOSIVE_VOLUME_RATIO: float = 2.50

    # --------------------------------------------------------
    # Price thresholds
    # --------------------------------------------------------

    STRONG_PRICE_CHANGE: float = 1.50

    EXPLOSIVE_PRICE_CHANGE: float = 3.00

    # --------------------------------------------------------
    # OI percentage thresholds
    # --------------------------------------------------------

    STRONG_OI_CHANGE_PCT: float = 0.50

    EXPLOSIVE_OI_CHANGE_PCT: float = 1.00


# ============================================================
# DEFAULT CONFIGURATION
# ============================================================

CONFIG = OiEventConfig()


# ============================================================
# SAFE CONVERSION
# ============================================================

def _safe_float(value) -> Optional[float]:

    try:

        if value is None:
            return None

        return float(value)

    except (TypeError, ValueError):

        return None


# ============================================================
# SNAPSHOT ACCESSORS
#
# We deliberately do NOT import Snapshot from market_feed.py.
#
# This avoids circular imports.
#
# Any object containing:
#
#   ts
#   ltp
#   oi
#   volume
#
# can be used.
# ============================================================

def _snapshot_timestamp(
    snapshot,
) -> Optional[float]:

    return _safe_float(
        getattr(
            snapshot,
            "ts",
            None,
        )
    )


def _snapshot_ltp(
    snapshot,
) -> Optional[float]:

    return _safe_float(
        getattr(
            snapshot,
            "ltp",
            None,
        )
    )


def _snapshot_oi(
    snapshot,
) -> Optional[float]:

    return _safe_float(
        getattr(
            snapshot,
            "oi",
            None,
        )
    )


def _snapshot_volume(
    snapshot,
) -> Optional[float]:

    return _safe_float(
        getattr(
            snapshot,
            "volume",
            None,
        )
    )


# ============================================================
# FIND SNAPSHOT AT / BEFORE TARGET TIME
# ============================================================

def _snapshot_before(
    history,
    seconds_ago: float,
):

    snapshots = list(history)

    if not snapshots:

        return None

    latest_ts = _snapshot_timestamp(
        snapshots[-1]
    )

    if latest_ts is None:

        return None

    target_ts = (
        latest_ts
        - seconds_ago
    )

    selected = None

    for snapshot in snapshots:

        ts = _snapshot_timestamp(
            snapshot
        )

        if ts is None:

            continue

        if ts <= target_ts:

            selected = snapshot

        else:

            break

    return selected


# ============================================================
# INTERVAL VOLUME
#
# IMPORTANT:
#
# Angel One tradeVolume is cumulative.
#
# Example:
#
#   previous cumulative volume = 100000
#   current cumulative volume  = 108000
#
# actual interval volume:
#
#   108000 - 100000 = 8000
#
# ============================================================

def _interval_volume(
    current,
    previous,
) -> Optional[float]:

    current_volume = _snapshot_volume(
        current
    )

    previous_volume = _snapshot_volume(
        previous
    )

    if (
        current_volume is None
        or previous_volume is None
    ):

        return None

    difference = (
        current_volume
        - previous_volume
    )

    # --------------------------------------------------------
    # Feed reset protection
    #
    # If cumulative volume suddenly goes backwards,
    # don't create a false negative volume event.
    # --------------------------------------------------------

    if difference < 0:

        return 0.0

    return difference


# ============================================================
# CALCULATE 60-SECOND VOLUME
# ============================================================

def _calculate_window_volume(
    snapshots,
    window_seconds: float,
) -> Optional[float]:

    if not snapshots:

        return None

    latest = snapshots[-1]

    latest_ts = _snapshot_timestamp(
        latest
    )

    if latest_ts is None:

        return None

    previous = _snapshot_before(
        snapshots,
        window_seconds,
    )

    if previous is None:

        return None

    return _interval_volume(
        latest,
        previous,
    )


# ============================================================
# CALCULATE HISTORICAL 60-SECOND VOLUME
#
# This is important.
#
# We compare:
#
# CURRENT 60-second volume
#
# against:
#
# HISTORICAL 60-second volumes
#
# rather than comparing different time intervals.
# ============================================================

def _historical_window_volumes(
    snapshots,
    window_seconds: float,
    lookback_seconds: float,
) -> list[float]:
    """
    Calculate historical non-overlapping volume windows.

    IMPORTANT:
    The current/latest interval is deliberately excluded
    from the baseline.

    This prevents:

        current volume
        /
        average INCLUDING current volume

    which can artificially force the ratio toward 1.0.

    The baseline therefore represents PREVIOUS market activity.
    """

    if len(snapshots) < 2:
        return []

    latest_ts = _snapshot_timestamp(
        snapshots[-1]
    )

    if latest_ts is None:
        return []

    cutoff = (
        latest_ts
        - lookback_seconds
    )

    result: list[float] = []

    # --------------------------------------------------------
    # IMPORTANT:
    #
    # Exclude the latest snapshot.
    #
    # The latest interval is the CURRENT event interval and
    # must not contaminate the historical baseline.
    # --------------------------------------------------------

    for current_index in range(
        1,
        len(snapshots) - 1,
    ):

        current = snapshots[
            current_index
        ]

        current_ts = _snapshot_timestamp(
            current
        )

        if current_ts is None:
            continue

        if current_ts < cutoff:
            continue

        target_ts = (
            current_ts
            - window_seconds
        )

        previous = None

        for previous_index in range(
            current_index - 1,
            -1,
            -1,
        ):

            candidate = snapshots[
                previous_index
            ]

            candidate_ts = _snapshot_timestamp(
                candidate
            )

            if candidate_ts is None:
                continue

            if candidate_ts <= target_ts:

                previous = candidate

                break

        if previous is None:
            continue

        volume = _interval_volume(
            current,
            previous,
        )

        if volume is not None:
            result.append(
                volume
            )

    return result


# ============================================================
# CALCULATE EVENT METRICS
# ============================================================

def calculate_event_metrics(
    history,
    config: OiEventConfig = CONFIG,
) -> Optional[EventMetrics]:

    snapshots = list(history)

    if len(snapshots) < 2:

        return None

    latest = snapshots[-1]

    previous = _snapshot_before(
        snapshots,
        config.EVENT_WINDOW_SECONDS,
    )

    if previous is None:

        return None

    # --------------------------------------------------------
    # PRICE
    # --------------------------------------------------------

    current_price = _snapshot_ltp(
        latest
    )

    previous_price = _snapshot_ltp(
        previous
    )

    # --------------------------------------------------------
    # OI
    # --------------------------------------------------------

    current_oi = _snapshot_oi(
        latest
    )

    previous_oi = _snapshot_oi(
        previous
    )

    if (
        current_price is None
        or previous_price is None
        or current_oi is None
        or previous_oi is None
    ):

        return None

    # --------------------------------------------------------
    # PRICE CHANGE
    # --------------------------------------------------------

    price_change = (
        current_price
        - previous_price
    )

    price_change_pct = (
        (
            price_change
            / previous_price
        )
        * 100
        if previous_price != 0
        else 0.0
    )

    # --------------------------------------------------------
    # OI CHANGE
    # --------------------------------------------------------

    oi_change = (
        current_oi
        - previous_oi
    )

    oi_change_pct = (
        (
            oi_change
            / previous_oi
        )
        * 100
        if previous_oi != 0
        else 0.0
    )

    # --------------------------------------------------------
    # CURRENT 60-SECOND VOLUME
    # --------------------------------------------------------

    volume_change = (
        _calculate_window_volume(
            snapshots,
            config.EVENT_WINDOW_SECONDS,
        )
    )

    if volume_change is None:

        return None

    # --------------------------------------------------------
    # HISTORICAL 60-SECOND VOLUMES
    # --------------------------------------------------------

    historical_volumes = (
        _historical_window_volumes(
            snapshots,
            config.EVENT_WINDOW_SECONDS,
            config.VOLUME_LOOKBACK_SECONDS,
        )
    )

    # --------------------------------------------------------
    # Remove the latest current interval from the baseline
    # where possible.
    # --------------------------------------------------------

    if historical_volumes:

        average_volume_change = (
            sum(historical_volumes)
            / len(historical_volumes)
        )

    else:

        average_volume_change = 0.0

    # --------------------------------------------------------
    # VOLUME RATIO
    # --------------------------------------------------------

    if average_volume_change > 0:

        volume_ratio = (
            volume_change
            / average_volume_change
        )

    else:

        volume_ratio = 0.0

    return EventMetrics(

        price_change=round(
            price_change,
            2,
        ),

        price_change_pct=round(
            price_change_pct,
            3,
        ),

        oi_change=round(
            oi_change,
            2,
        ),

        oi_change_pct=round(
            oi_change_pct,
            3,
        ),

        volume_change=round(
            volume_change,
            2,
        ),

        average_volume_change=round(
            average_volume_change,
            2,
        ),

        volume_ratio=round(
            volume_ratio,
            2,
        ),
    )


# ============================================================
# BASIC OI EVENT CLASSIFICATION
# ============================================================

def _classify_event(
    price_change: float,
    oi_change: float,
) -> str:

    # --------------------------------------------------------
    # PRICE UP + OI UP
    # --------------------------------------------------------

    if (
        price_change > 0
        and oi_change > 0
    ):

        return EVENT_LONG_BUILDUP

    # --------------------------------------------------------
    # PRICE DOWN + OI UP
    # --------------------------------------------------------

    if (
        price_change < 0
        and oi_change > 0
    ):

        return EVENT_SHORT_BUILDUP

    # --------------------------------------------------------
    # PRICE UP + OI DOWN
    # --------------------------------------------------------

    if (
        price_change > 0
        and oi_change < 0
    ):

        return EVENT_SHORT_COVERING

    # --------------------------------------------------------
    # PRICE DOWN + OI DOWN
    # --------------------------------------------------------

    if (
        price_change < 0
        and oi_change < 0
    ):

        return EVENT_LONG_UNWINDING

    return EVENT_NONE


# ============================================================
# EVENT STRENGTH
# ============================================================

def _classify_strength(
    metrics: EventMetrics,
    config: OiEventConfig = CONFIG,
) -> str:

    price_abs = abs(
        metrics.price_change
    )

    oi_abs_pct = abs(
        metrics.oi_change_pct
    )

    volume_ratio = (
        metrics.volume_ratio
    )

    # ========================================================
    # EXPLOSIVE
    #
    # At least two of the three dimensions should be strong,
    # while volume must also be meaningfully elevated.
    # ========================================================

    strong_dimensions = 0

    if (
        price_abs
        >= config.EXPLOSIVE_PRICE_CHANGE
    ):

        strong_dimensions += 1

    if (
        oi_abs_pct
        >= config.EXPLOSIVE_OI_CHANGE_PCT
    ):

        strong_dimensions += 1

    if (
        volume_ratio
        >= config.EXPLOSIVE_VOLUME_RATIO
    ):

        strong_dimensions += 1

    if (
        strong_dimensions >= 2
        and volume_ratio
        >= config.STRONG_VOLUME_RATIO
    ):

        return STRENGTH_EXPLOSIVE

    # ========================================================
    # STRONG
    # ========================================================

    strong = (

        price_abs
        >= config.STRONG_PRICE_CHANGE

        or

        oi_abs_pct
        >= config.STRONG_OI_CHANGE_PCT

        or

        volume_ratio
        >= config.STRONG_VOLUME_RATIO
    )

    if strong:

        return STRENGTH_STRONG

    return STRENGTH_NORMAL


# ============================================================
# CONFIDENCE
# ============================================================

def _calculate_confidence(
    metrics: EventMetrics,
    config: OiEventConfig = CONFIG,
) -> float:

    score = 0.0

    # ========================================================
    # PRICE
    # ========================================================

    price_abs = abs(
        metrics.price_change
    )

    if (
        price_abs
        >= config.EXPLOSIVE_PRICE_CHANGE
    ):

        score += 35

    elif (
        price_abs
        >= config.STRONG_PRICE_CHANGE
    ):

        score += 25

    elif (
        price_abs
        >= config.MIN_PRICE_CHANGE
    ):

        score += 15

    # ========================================================
    # OI
    # ========================================================

    oi_abs_pct = abs(
        metrics.oi_change_pct
    )

    if (
        oi_abs_pct
        >= config.EXPLOSIVE_OI_CHANGE_PCT
    ):

        score += 35

    elif (
        oi_abs_pct
        >= config.STRONG_OI_CHANGE_PCT
    ):

        score += 25

    elif (
        oi_abs_pct
        >= config.MIN_OI_CHANGE_PCT
    ):

        score += 15

    # ========================================================
    # VOLUME
    # ========================================================

    if (
        metrics.volume_ratio
        >= config.EXPLOSIVE_VOLUME_RATIO
    ):

        score += 30

    elif (
        metrics.volume_ratio
        >= config.STRONG_VOLUME_RATIO
    ):

        score += 20

    elif (
        metrics.volume_ratio
        >= 1.0
    ):

        score += 10

    return min(
        round(score, 1),
        100.0,
    )


# ============================================================
# MAIN EVENT DETECTOR
# ============================================================

def detect_oi_event(
    history,
    config: OiEventConfig = CONFIG,
) -> OiEventResult:

    metrics = calculate_event_metrics(
        history,
        config,
    )

    # ========================================================
    # DATA NOT READY
    # ========================================================

    if metrics is None:

        return OiEventResult(

            event=EVENT_NONE,

            strength=STRENGTH_NORMAL,

            confidence=0.0,

            price_change=None,
            price_change_pct=None,

            oi_change=None,
            oi_change_pct=None,

            volume_change=None,
            volume_ratio=None,

            reason=(
                "WAIT — insufficient historical "
                "OI/price/volume data."
            ),
        )

    # ========================================================
    # BASIC EVENT
    # ========================================================

    event = _classify_event(
        metrics.price_change,
        metrics.oi_change,
    )

    # ========================================================
    # IGNORE VERY SMALL MOVEMENTS
    # ========================================================

    if (
        abs(metrics.price_change)
        < config.MIN_PRICE_CHANGE

        and

        abs(metrics.oi_change_pct)
        < config.MIN_OI_CHANGE_PCT
    ):

        return OiEventResult(

            event=EVENT_NONE,

            strength=STRENGTH_NORMAL,

            confidence=0.0,

            price_change=metrics.price_change,
            price_change_pct=metrics.price_change_pct,

            oi_change=metrics.oi_change,
            oi_change_pct=metrics.oi_change_pct,

            volume_change=metrics.volume_change,
            volume_ratio=metrics.volume_ratio,

            reason=(
                "NORMAL — no significant "
                "OI/price event detected."
            ),
        )

    # ========================================================
    # STRENGTH
    # ========================================================

    strength = _classify_strength(
        metrics,
        config,
    )

    # ========================================================
    # CONFIDENCE
    # ========================================================

    confidence = _calculate_confidence(
        metrics,
        config,
    )

    # ========================================================
    # REASON
    # ========================================================

    if event == EVENT_LONG_BUILDUP:

        reason = (
            "LONG BUILDUP — price rising while "
            "OI is increasing."
        )

    elif event == EVENT_SHORT_BUILDUP:

        reason = (
            "SHORT BUILDUP — price falling while "
            "OI is increasing."
        )

    elif event == EVENT_SHORT_COVERING:

        reason = (
            "SHORT COVERING — price rising while "
            "OI is falling."
        )

    elif event == EVENT_LONG_UNWINDING:

        reason = (
            "LONG UNWINDING — price falling while "
            "OI is falling."
        )

    else:

        reason = (
            "NEUTRAL — price/OI relationship "
            "does not form a directional event."
        )

    # ========================================================
    # ADD STRENGTH INFORMATION
    # ========================================================

    if strength == STRENGTH_EXPLOSIVE:

        reason += (
            " EXPLOSIVE activity detected from "
            "price + OI + volume."
        )

    elif strength == STRENGTH_STRONG:

        reason += (
            " Strong activity detected."
        )

    return OiEventResult(

        event=event,

        strength=strength,

        confidence=confidence,

        price_change=metrics.price_change,
        price_change_pct=metrics.price_change_pct,

        oi_change=metrics.oi_change,
        oi_change_pct=metrics.oi_change_pct,

        volume_change=metrics.volume_change,
        volume_ratio=metrics.volume_ratio,

        reason=reason,
    )