from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterable


# ============================================================
# DATA READINESS CONFIGURATION
# ============================================================

ONE_MINUTE_SECONDS = 60.0
FIVE_MINUTE_SECONDS = 300.0

# ------------------------------------------------------------
# Dynamic option-chain readiness coverage
#
# The option-chain universe can change when ATM moves.
# A newly introduced contract may have only a few seconds
# of history while the established contracts already have
# sufficient history.
#
# We therefore do NOT allow one new contract to reset the
# entire readiness calculation.
#
# At least 80% of the tracked contracts must support the
# effective history level.
# ------------------------------------------------------------

READINESS_COVERAGE_PERCENT = 80.0


# ============================================================
# READINESS STATES
# ============================================================

@dataclass
class TimeframeReadiness:
    ready: bool
    state: str
    available_seconds: float
    required_seconds: float
    remaining_seconds: float
    progress_percent: float


@dataclass
class DataReadinessResult:
    one_minute: TimeframeReadiness
    five_minute: TimeframeReadiness
    overall_state: str
    fully_ready: bool


# ============================================================
# HISTORY HELPERS
# ============================================================

def _history_times(state: Any) -> list[float]:
    """
    Safely extract timestamps from a TokenState-like object.

    We intentionally use Any here so this module does not need
    to import market_feed.py.

    This keeps the readiness engine completely offline and
    prevents importing broker/feed code during testing.
    """

    history = getattr(state, "history", None)

    if not history:
        return []

    timestamps: list[float] = []

    for snapshot in history:
        ts = getattr(snapshot, "ts", None)

        if ts is None:
            continue

        try:
            timestamps.append(float(ts))
        except (TypeError, ValueError):
            continue

    timestamps.sort()

    return timestamps


# ============================================================
# SINGLE TOKEN DATA AGE
# ============================================================

def get_history_seconds(
    state: Any,
) -> float:
    """
    Return the amount of historical time currently available
    for one token.

    Example:

        first snapshot = 10:00:00
        latest snapshot = 10:03:20

    available history = 200 seconds
    """

    timestamps = _history_times(state)

    if len(timestamps) < 2:
        return 0.0

    return max(
        0.0,
        timestamps[-1] - timestamps[0],
    )


# ============================================================
# TIMEFRAME READINESS
# ============================================================

def _calculate_timeframe_readiness(
    available_seconds: float,
    required_seconds: float,
) -> TimeframeReadiness:

    available_seconds = max(
        0.0,
        float(available_seconds),
    )

    required_seconds = max(
        1.0,
        float(required_seconds),
    )

    progress = (
        available_seconds
        / required_seconds
        * 100.0
    )

    progress = min(
        100.0,
        max(0.0, progress),
    )

    remaining = max(
        0.0,
        required_seconds - available_seconds,
    )

    if available_seconds <= 0:
        state = "NO_DATA"
        ready = False

    elif available_seconds < required_seconds:
        state = "WARMING_UP"
        ready = False

    else:
        state = "READY"
        ready = True

    return TimeframeReadiness(
        ready=ready,
        state=state,
        available_seconds=available_seconds,
        required_seconds=required_seconds,
        remaining_seconds=remaining,
        progress_percent=progress,
    )


# ============================================================
# AGGREGATE HISTORY
# ============================================================

def _minimum_history_seconds(
    states: Iterable[Any],
) -> float:
    """
    Determine the effective historical time available across
    the currently tracked option contracts.

    IMPORTANT:

    The option-chain universe can change when ATM moves.

    Example:

        14 tracked contracts

        12 contracts -> 300 seconds
         2 contracts -> 15 seconds

    A strict min() would produce:

        15 seconds

    That would incorrectly reset the entire dashboard.

    Instead, we use an 80% coverage rule.

    For 14 contracts:

        80% coverage = 12 contracts

    Therefore the effective history is based on the
    12th-most-mature contract.

    This allows newly introduced contracts to warm up without
    resetting the established analysis universe.

    The rule is deliberately conservative: at least 80% of the
    tracked contracts must support the effective history level.
    """

    histories: list[float] = []

    for state in states:
        history_seconds = get_history_seconds(state)

        if history_seconds >= 0:
            histories.append(history_seconds)

    if not histories:
        return 0.0

    # --------------------------------------------------------
    # Sort strongest / most mature histories first.
    # --------------------------------------------------------

    mature_histories = sorted(
        histories,
        reverse=True,
    )

    # --------------------------------------------------------
    # Calculate how many contracts are required to satisfy
    # the coverage threshold.
    #
    # Ceiling behaviour:
    #
    # 14 × 80% = 11.2 -> 12
    # 13 × 80% = 10.4 -> 11
    # 10 × 80% = 8
    # --------------------------------------------------------

    required_count = max(
        1,
        int(
            len(mature_histories)
            * READINESS_COVERAGE_PERCENT
            / 100.0
            + 0.999999
        ),
    )

    effective_index = required_count - 1

    return mature_histories[
        effective_index
    ]


# ============================================================
# MAIN READINESS CALCULATOR
# ============================================================

def calculate_data_readiness(
    states: Iterable[Any],
) -> DataReadinessResult:
    """
    Calculate 1-minute and 5-minute data readiness.

    Required history:

        1 minute  -> 60 seconds
        5 minutes  -> 300 seconds

    This function is completely offline.

    It does NOT:

        - call a broker
        - call an API
        - access NIFTY
        - access the internet

    Dynamic option-chain behaviour:

        Newly introduced contracts are allowed to warm up
        without immediately resetting the established
        readiness of the whole tracked universe.
    """

    states = list(states)

    # --------------------------------------------------------
    # No tracked contracts
    # --------------------------------------------------------

    if not states:
        one_minute = _calculate_timeframe_readiness(
            0.0,
            ONE_MINUTE_SECONDS,
        )

        five_minute = _calculate_timeframe_readiness(
            0.0,
            FIVE_MINUTE_SECONDS,
        )

        return DataReadinessResult(
            one_minute=one_minute,
            five_minute=five_minute,
            overall_state="NO_DATA",
            fully_ready=False,
        )

    # --------------------------------------------------------
    # Effective history across the established contract
    # coverage.
    # --------------------------------------------------------

    available_seconds = _minimum_history_seconds(
        states
    )

    # --------------------------------------------------------
    # Calculate timeframe readiness
    # --------------------------------------------------------

    one_minute = _calculate_timeframe_readiness(
        available_seconds,
        ONE_MINUTE_SECONDS,
    )

    five_minute = _calculate_timeframe_readiness(
        available_seconds,
        FIVE_MINUTE_SECONDS,
    )

    # --------------------------------------------------------
    # Overall readiness state
    # --------------------------------------------------------

    if not one_minute.ready:
        overall_state = "COLLECTING"

    elif not five_minute.ready:
        overall_state = "PARTIAL"

    else:
        overall_state = "FULL"

    fully_ready = (
        one_minute.ready
        and five_minute.ready
        and bool(states)
    )

    return DataReadinessResult(
        one_minute=one_minute,
        five_minute=five_minute,
        overall_state=overall_state,
        fully_ready=fully_ready,
    )


# ============================================================
# UI HELPERS
# ============================================================

def format_remaining_seconds(
    seconds: float,
) -> str:
    """
    Convert remaining seconds into a simple UI string.
    """

    seconds = max(
        0,
        int(round(seconds)),
    )

    minutes = seconds // 60
    remaining_seconds = seconds % 60

    if minutes > 0:
        return (
            f"{minutes}m "
            f"{remaining_seconds:02d}s"
        )

    return f"{remaining_seconds}s"


def get_readiness_message(
    result: DataReadinessResult,
) -> str:
    """
    Return a dashboard-friendly readiness message.
    """

    if result.overall_state == "NO_DATA":
        return "Waiting for market data."

    if result.overall_state == "COLLECTING":
        remaining = format_remaining_seconds(
            result.one_minute.remaining_seconds
        )

        return (
            "Collecting history. "
            f"1M ready in approximately {remaining}."
        )

    if result.overall_state == "PARTIAL":
        remaining = format_remaining_seconds(
            result.five_minute.remaining_seconds
        )

        return (
            "1M data ready. "
            f"5M warming up — approximately {remaining} remaining."
        )

    return (
        "1M and 5M historical data are ready."
    )