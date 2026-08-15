from dataclasses import dataclass

from .oi_event_engine import detect_oi_event


# ============================================================
# STEP 33.6
# REAL MARKET EVENT VALIDATION
#
# Instrument:
#   NIFTY 24350 PE
#
# Expiry:
#   18AUG2026
#
# Source:
#   14-AUG-2026 market observations
#
# Purpose:
#   Validate whether the Advanced OI Event Engine
#   recognizes the 13:40 -> 13:45 move correctly.
#
# Expected structural event:
#
#   PRICE DOWN
#   OI UP
#   VOLUME INCREASE
#
#   => SHORT_BUILDUP
#
# ============================================================


@dataclass
class RealSnapshot:
    ts: float
    ltp: float
    oi: float
    volume: float


def build_real_history():

    history = []

    # ========================================================
    # BASE TIMESTAMP
    #
    # We only need relative timestamps.
    #
    # 13:40 -> 13:45 = 300 seconds
    # ========================================================

    base_ts = 100000.0

    # ========================================================
    # 13:40
    # ========================================================

    history.append(
        RealSnapshot(
            ts=base_ts,
            ltp=68.85,
            oi=12_106_315,
            volume=1_000_000,
        )
    )

    # ========================================================
    # 13:41
    # ========================================================

    history.append(
        RealSnapshot(
            ts=base_ts + 60,
            ltp=67.20,
            oi=12_221_560,
            volume=1_050_000,
        )
    )

    # ========================================================
    # 13:42
    # ========================================================

    history.append(
        RealSnapshot(
            ts=base_ts + 120,
            ltp=65.95,
            oi=12_418_965,
            volume=1_100_000,
        )
    )

    # ========================================================
    # 13:43
    # ========================================================

    history.append(
        RealSnapshot(
            ts=base_ts + 180,
            ltp=64.95,
            oi=12_472_720,
            volume=1_150_000,
        )
    )

    # ========================================================
    # 13:44
    # ========================================================

    history.append(
        RealSnapshot(
            ts=base_ts + 240,
            ltp=64.25,
            oi=12_507_625,
            volume=1_200_000,
        )
    )

    # ========================================================
    # 13:45
    #
    # Major move:
    #
    # Price:
    #   64.25 -> 51.20
    #
    # OI:
    #   12,507,625 -> 12,590,825
    #
    # This represents:
    #
    #   PRICE DOWN
    #   OI UP
    #
    # => SHORT BUILDUP
    # ========================================================

    history.append(
        RealSnapshot(
            ts=base_ts + 300,
            ltp=51.20,
            oi=12_590_825,
            volume=1_800_000,
        )
    )

    return history


def main():

    history = build_real_history()

    result = detect_oi_event(history)

    print()
    print("=" * 70)
    print("STEP 33.6 — REAL 24350 PE EVENT VALIDATION")
    print("=" * 70)

    print(
        "Instrument        : NIFTY 24350 PE"
    )

    print(
        "Expiry            : 18AUG2026"
    )

    print(
        "Observation       : 13:40 -> 13:45"
    )

    print(
        f"History Samples   : {len(history)}"
    )

    print(
        f"Event             : {result.event}"
    )

    print(
        f"Strength          : {result.strength}"
    )

    print(
        f"Confidence        : {result.confidence}"
    )

    print(
        f"Price Change      : {result.price_change}"
    )

    print(
        f"Price Change %    : {result.price_change_pct}"
    )

    print(
        f"OI Change         : {result.oi_change}"
    )

    print(
        f"OI Change %       : {result.oi_change_pct}"
    )

    print(
        f"Volume Change     : {result.volume_change}"
    )

    print(
        f"Volume Ratio      : {result.volume_ratio}"
    )

    print(
        f"Reason            : {result.reason}"
    )

    print("=" * 70)


if __name__ == "__main__":
    main()