from dataclasses import dataclass

from .oi_event_engine import detect_oi_event


@dataclass
class TestSnapshot:
    ts: float
    ltp: float
    oi: float
    volume: float


def build_test_history():
    """
    Build approximately 5 minutes of normal activity,
    followed by one explosive 60-second event.

    Expected final event:

        Price DOWN
        OI UP
        Volume SPIKE

        => SHORT_BUILDUP
        => EXPLOSIVE
    """

    history = []

    base_ts = 100000.0

    cumulative_volume = 1_000_000.0

    # ========================================================
    # NORMAL HISTORY
    # ========================================================

    # 5 minutes of normal activity.
    #
    # Each second adds approximately 10,000 volume.
    # Therefore each historical 60-sec window contains
    # approximately 600,000 volume.
    # ========================================================

    for i in range(300):

        cumulative_volume += 10_000

        history.append(
            TestSnapshot(
                ts=base_ts + i,
                ltp=75.0,
                oi=12_000_000 + (i * 1_000),
                volume=cumulative_volume,
            )
        )

    # ========================================================
    # EXPLOSIVE FINAL EVENT
    # ========================================================

    # Normal 60-sec volume would be approximately:
    #
    #     600,000
    #
    # We deliberately create approximately:
    #
    #     2,000,000
    #
    # which gives a volume ratio > 3x.
    #
    # At the same time:
    #
    # Price falls sharply
    # OI rises sharply
    # ========================================================

    cumulative_volume += 2_000_000

    history.append(
        TestSnapshot(
            ts=base_ts + 300,
            ltp=65.0,
            oi=12_500_000,
            volume=cumulative_volume,
        )
    )

    return history


def main():

    history = build_test_history()

    result = detect_oi_event(history)

    print()
    print("=" * 70)
    print("STEP 33 — ADVANCED OI EVENT ENGINE TEST")
    print("=" * 70)

    print(
        f"History Samples  : {len(history)}"
    )

    print(
        f"Event            : {result.event}"
    )

    print(
        f"Strength         : {result.strength}"
    )

    print(
        f"Confidence       : {result.confidence}"
    )

    print(
        f"Price Change     : {result.price_change}"
    )

    print(
        f"Price Change %   : {result.price_change_pct}"
    )

    print(
        f"OI Change        : {result.oi_change}"
    )

    print(
        f"OI Change %      : {result.oi_change_pct}"
    )

    print(
        f"Volume Change    : {result.volume_change}"
    )

    print(
        f"Volume Ratio     : {result.volume_ratio}"
    )

    print(
        f"Reason           : {result.reason}"
    )

    print("=" * 70)


if __name__ == "__main__":
    main()