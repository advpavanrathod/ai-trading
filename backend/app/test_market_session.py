from datetime import datetime

from .market_session import (
    MarketSession,
    get_market_session,
)


def test_session(
    hour: int,
    minute: int,
    second: int = 0,
):
    dt = datetime(
        2026,
        8,
        10,
        hour,
        minute,
        second,
    )

    result = get_market_session(dt)

    print(
        f"{hour:02d}:{minute:02d}:{second:02d}"
        f" -> {result.value}"
    )


if __name__ == "__main__":

    print()
    print("=" * 60)
    print("NIFTY MARKET SESSION OFFLINE TEST")
    print("=" * 60)

    test_session(8, 59)

    test_session(9, 0)
    test_session(9, 10)
    test_session(9, 14, 59)

    test_session(9, 15)
    test_session(10, 30)
    test_session(12, 0)
    test_session(15, 29, 59)

    test_session(15, 30)
    test_session(15, 45)
    test_session(15, 59, 59)

    test_session(16, 0)
    test_session(20, 0)

    print("=" * 60)
    print("TEST COMPLETE")
    print("=" * 60)