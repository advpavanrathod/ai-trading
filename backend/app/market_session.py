from __future__ import annotations

from datetime import datetime, time, timezone, timedelta
from enum import Enum


# ============================================================
# INDIA MARKET TIMEZONE
# ============================================================
# Fixed UTC+05:30 offset.
#
# We intentionally do NOT use:
#     ZoneInfo("Asia/Kolkata")
#
# This avoids Windows timezone-database problems.
# ============================================================

IST = timezone(timedelta(hours=5, minutes=30))


# ============================================================
# MARKET SESSION STATUS
# ============================================================

class MarketSession(str, Enum):
    CLOSED = "CLOSED"
    PRE_OPEN = "PRE_OPEN"
    LIVE = "LIVE"
    POST_MARKET = "POST_MARKET"


# ============================================================
# NSE MARKET WINDOWS
# ============================================================

PRE_OPEN_START = time(9, 0)
PRE_OPEN_END = time(9, 15)

LIVE_START = time(9, 15)
LIVE_END = time(15, 30)

POST_MARKET_START = time(15, 30)
POST_MARKET_END = time(16, 0)


# ============================================================
# MARKET SESSION DETECTOR
# ============================================================

def get_market_session(
    dt: datetime | None = None,
) -> MarketSession:
    """
    Determine the Indian market session.

    This function is completely offline.

    It does NOT:
        - call broker APIs
        - call NIFTY APIs
        - access live market data
        - access the internet

    If dt is not supplied, the current IST time is used.
    """

    # --------------------------------------------------------
    # Use current Indian time when no datetime is supplied
    # --------------------------------------------------------

    if dt is None:
        dt = datetime.now(IST)

    # --------------------------------------------------------
    # Convert datetime to IST
    # --------------------------------------------------------

    if dt.tzinfo is None:
        # Treat naive datetime as IST.
        dt = dt.replace(tzinfo=IST)
    else:
        # Convert timezone-aware datetime to IST.
        dt = dt.astimezone(IST)

    # --------------------------------------------------------
    # WEEKENDS (Saturday=5, Sunday=6)
    # --------------------------------------------------------

    if dt.weekday() >= 5:
        return MarketSession.CLOSED

    current_time = dt.time()

    # --------------------------------------------------------
    # PRE-OPEN
    # 09:00:00 - 09:14:59
    # --------------------------------------------------------

    if PRE_OPEN_START <= current_time < PRE_OPEN_END:
        return MarketSession.PRE_OPEN

    # --------------------------------------------------------
    # LIVE MARKET
    # 09:15:00 - 15:29:59
    # --------------------------------------------------------

    if LIVE_START <= current_time < LIVE_END:
        return MarketSession.LIVE

    # --------------------------------------------------------
    # POST-MARKET
    # 15:30:00 - 15:59:59
    # --------------------------------------------------------

    if POST_MARKET_START <= current_time < POST_MARKET_END:
        return MarketSession.POST_MARKET

    # --------------------------------------------------------
    # CLOSED
    # --------------------------------------------------------

    return MarketSession.CLOSED


# ============================================================
# HELPER — IS MARKET LIVE?
# ============================================================

def is_market_live(
    dt: datetime | None = None,
) -> bool:
    """
    Return True only during the normal live market session.
    """

    return (
        get_market_session(dt)
        == MarketSession.LIVE
    )


# ============================================================
# HELPER — IS MARKET CLOSED?
# ============================================================

def is_market_closed(
    dt: datetime | None = None,
) -> bool:
    """
    Return True when the market is completely closed.

    PRE_OPEN and POST_MARKET are therefore not considered
    fully closed by this helper.
    """

    return (
        get_market_session(dt)
        == MarketSession.CLOSED
    )


# ============================================================
# HELPER — SESSION LABEL
# ============================================================

def get_market_session_label(
    dt: datetime | None = None,
) -> str:
    """
    Return a UI-friendly market session label.
    """

    session = get_market_session(dt)

    labels = {
        MarketSession.CLOSED: "MARKET CLOSED",
        MarketSession.PRE_OPEN: "PRE-OPEN",
        MarketSession.LIVE: "LIVE",
        MarketSession.POST_MARKET: "POST-MARKET",
    }

    return labels[session]


# ============================================================
# HELPER — SESSION DESCRIPTION
# ============================================================

def get_market_session_description(
    dt: datetime | None = None,
) -> str:
    """
    Return a human-readable description useful for the
    dashboard/API.
    """

    session = get_market_session(dt)

    descriptions = {
        MarketSession.CLOSED:
            "Market is closed. No new live signals should be generated.",

        MarketSession.PRE_OPEN:
            "Pre-open session. Waiting for the normal live market.",

        MarketSession.LIVE:
            "Market is live. Live OI and price signals may be calculated.",

        MarketSession.POST_MARKET:
            "Post-market session. Preserve the last valid live state.",
    }

    return descriptions[session]


# ============================================================
# DEBUG / MANUAL TEST
# ============================================================

if __name__ == "__main__":

    print()
    print("=" * 60)
    print("NIFTY MARKET SESSION CHECK")
    print("=" * 60)

    now = datetime.now(IST)

    print(
        f"Current IST time : "
        f"{now.strftime('%Y-%m-%d %H:%M:%S')}"
    )

    print(
        f"Session           : "
        f"{get_market_session(now).value}"
    )

    print(
        f"Label             : "
        f"{get_market_session_label(now)}"
    )

    print(
        f"Description       : "
        f"{get_market_session_description(now)}"
    )

    print(
        f"Market live?      : "
        f"{is_market_live(now)}"
    )

    print(
        f"Market closed?    : "
        f"{is_market_closed(now)}"
    )

    print("=" * 60)