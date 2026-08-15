from collections import deque
from dataclasses import dataclass

from app.data_readiness import (
    calculate_data_readiness,
    get_readiness_message,
)


@dataclass
class Snapshot:
    ts: float


@dataclass
class FakeTokenState:
    history: deque


def make_state(
    history_seconds: float,
    snapshot_count: int = 7,
) -> FakeTokenState:
    """
    Create offline history for one token.

    No broker.
    No API.
    No internet.
    """

    if history_seconds <= 0:
        return FakeTokenState(
            history=deque()
        )

    start = 1000.0

    snapshots = []

    for i in range(snapshot_count):
        ts = (
            start
            + history_seconds
            * i
            / (snapshot_count - 1)
        )

        snapshots.append(
            Snapshot(ts=ts)
        )

    return FakeTokenState(
        history=deque(snapshots)
    )


def run_test(
    history_seconds: float,
):
    states = [
        make_state(history_seconds),
        make_state(history_seconds),
        make_state(history_seconds),
    ]

    result = calculate_data_readiness(
        states
    )

    print("=" * 70)

    print(
        f"HISTORY: {history_seconds:.0f} SECONDS"
    )

    print(
        "1M:",
        result.one_minute.state,
        f"{result.one_minute.progress_percent:.1f}%"
    )

    print(
        "5M:",
        result.five_minute.state,
        f"{result.five_minute.progress_percent:.1f}%"
    )

    print(
        "OVERALL:",
        result.overall_state
    )

    print(
        "FULLY READY:",
        result.fully_ready
    )

    print(
        "MESSAGE:",
        get_readiness_message(result)
    )


def main():

    print()
    print("=" * 70)
    print("PAVAN AI — OFFLINE READINESS ENGINE TEST")
    print("=" * 70)

    for seconds in [
        0,
        30,
        60,
        180,
        300,
        420,
    ]:
        run_test(seconds)

    print("=" * 70)
    print("OFFLINE READINESS TEST COMPLETE")
    print("=" * 70)


if __name__ == "__main__":
    main()