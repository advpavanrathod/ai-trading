from dataclasses import dataclass
from typing import List


from .data_readiness import (
    calculate_data_readiness,
    get_readiness_message,
)


# ============================================================
# FAKE SNAPSHOT
# ============================================================

@dataclass
class FakeSnapshot:
    ts: float


# ============================================================
# FAKE TOKEN STATE
# ============================================================

@dataclass
class FakeTokenState:
    history: List[FakeSnapshot]


# ============================================================
# CREATE SIMULATED STATES
# ============================================================

def create_states(
    history_seconds: float,
    token_count: int = 14,
):
    """
    Create fake 14-contract histories.

    No broker.
    No API.
    No live data.
    """

    states = []

    start = 1_000_000.0
    end = start + history_seconds

    for _ in range(token_count):

        state = FakeTokenState(
            history=[
                FakeSnapshot(ts=start),
                FakeSnapshot(ts=end),
            ]
        )

        states.append(state)

    return states


# ============================================================
# DISPLAY TEST RESULT
# ============================================================

def print_result(
    title: str,
    states,
):
    result = calculate_data_readiness(
        states
    )

    print()
    print("=" * 65)
    print(title)
    print("=" * 65)

    print(
        "1M State       :",
        result.one_minute.state
    )

    print(
        "1M Progress    :",
        f"{result.one_minute.progress_percent:.1f}%"
    )

    print(
        "5M State       :",
        result.five_minute.state
    )

    print(
        "5M Progress    :",
        f"{result.five_minute.progress_percent:.1f}%"
    )

    print(
        "Overall State   :",
        result.overall_state
    )

    print(
        "Fully Ready     :",
        result.fully_ready
    )

    print(
        "Message         :",
        get_readiness_message(result)
    )


# ============================================================
# MAIN OFFLINE TEST
# ============================================================

if __name__ == "__main__":

    print()
    print("=" * 65)
    print("PAVAN AI — DATA READINESS OFFLINE TEST")
    print("=" * 65)

    # --------------------------------------------------------
    # TEST 1 — NO DATA
    # --------------------------------------------------------

    print_result(
        "TEST 1 — NO DATA",
        [],
    )

    # --------------------------------------------------------
    # TEST 2 — 30 SECONDS
    # --------------------------------------------------------

    print_result(
        "TEST 2 — 30 SECONDS HISTORY",
        create_states(30),
    )

    # --------------------------------------------------------
    # TEST 3 — 60 SECONDS
    # --------------------------------------------------------

    print_result(
        "TEST 3 — 60 SECONDS HISTORY",
        create_states(60),
    )

    # --------------------------------------------------------
    # TEST 4 — 180 SECONDS
    # --------------------------------------------------------

    print_result(
        "TEST 4 — 180 SECONDS HISTORY",
        create_states(180),
    )

    # --------------------------------------------------------
    # TEST 5 — 300 SECONDS
    # --------------------------------------------------------

    print_result(
        "TEST 5 — 300 SECONDS HISTORY",
        create_states(300),
    )

    # --------------------------------------------------------
    # TEST 6 — 420 SECONDS
    # --------------------------------------------------------

    print_result(
        "TEST 6 — 420 SECONDS HISTORY",
        create_states(420),
    )

    print()
    print("=" * 65)
    print("ALL OFFLINE READINESS TESTS COMPLETE")
    print("=" * 65)