from __future__ import annotations

import unittest
from dataclasses import dataclass
from typing import List

from .signal_engine import (
    DEFAULT_CONFIG,
    BIAS_BEARISH,
    BIAS_BULLISH,
    BIAS_NEUTRAL,
    DIRECTION_BULLISH,
    DIRECTION_CONFLICT,
    DIRECTION_EARLY_BULLISH,
    DIRECTION_STRONG_BEARISH,
    DIRECTION_STRONG_BULLISH,
    OI_PERSISTENCE_HIGH,
    OI_TREND_ACCELERATING,
    OI_TREND_DECELERATING,
    RVOL_ELEVATED,
    RVOL_EXCEPTIONAL,
    RVOL_LOW,
    RVOL_NORMAL,
    RVOL_STRONG,
    SignalEngineConfig,
    calculate_contract_oi_metrics,
    calculate_relative_volume,
    calculate_spot_metric,
    evaluate_aggregate_oi_flow,
    evaluate_market_signal,
)


@dataclass
class DummySnapshot:
    ts: float
    ltp: float
    oi: float
    volume: float


@dataclass
class DummySpotSnapshot:
    ts: float
    price: float


@dataclass
class DummyTokenState:
    strike: float
    option_type: str
    token: str
    history: List[DummySnapshot]


class TestSignalEngine(unittest.TestCase):

    def setUp(self):
        self.config = DEFAULT_CONFIG

    # ========================================================
    # 1. OI METRICS TESTS (PHASE 1 & 2)
    # ========================================================

    def test_oi_zero_and_insufficient_history(self):
        # Empty history
        res_empty = calculate_contract_oi_metrics([], self.config)
        self.assertEqual(res_empty["oiChange"], 0.0)
        self.assertEqual(res_empty["oiPersistenceScore"], 0.0)

        # Single snapshot
        res_single = calculate_contract_oi_metrics(
            [DummySnapshot(ts=1000.0, ltp=50.0, oi=100000.0, volume=50000.0)],
            self.config,
        )
        self.assertEqual(res_single["oiChange"], 0.0)

        # Zero previous OI protection
        res_zero_prev = calculate_contract_oi_metrics(
            [
                DummySnapshot(ts=1000.0, ltp=50.0, oi=0.0, volume=50000.0),
                DummySnapshot(ts=1060.0, ltp=55.0, oi=100000.0, volume=60000.0),
            ],
            self.config,
        )
        self.assertEqual(res_zero_prev["oiChange"], 100000.0)
        self.assertEqual(res_zero_prev["oiChangePct"], 0.0)

    def test_oi_acceleration_and_deceleration(self):
        # Accelerating OI (e.g. 100k -> 101k -> 103.5k -> 107.5k)
        base_ts = 10000.0
        history_accel = [
            DummySnapshot(ts=base_ts, ltp=50.0, oi=100000.0, volume=10000.0),
            DummySnapshot(ts=base_ts + 20, ltp=51.0, oi=101000.0, volume=12000.0),
            DummySnapshot(ts=base_ts + 40, ltp=52.0, oi=103500.0, volume=15000.0),
            DummySnapshot(ts=base_ts + 60, ltp=54.0, oi=107500.0, volume=20000.0),
        ]
        res_accel = calculate_contract_oi_metrics(history_accel, self.config)
        self.assertEqual(res_accel["oiTrend"], OI_TREND_ACCELERATING)
        self.assertGreater(res_accel["oiAcceleration"], 0.0)

        # Decelerating OI
        history_decel = [
            DummySnapshot(ts=base_ts, ltp=50.0, oi=100000.0, volume=10000.0),
            DummySnapshot(ts=base_ts + 20, ltp=51.0, oi=104000.0, volume=12000.0),
            DummySnapshot(ts=base_ts + 40, ltp=52.0, oi=105500.0, volume=15000.0),
            DummySnapshot(ts=base_ts + 60, ltp=54.0, oi=106000.0, volume=20000.0),
        ]
        res_decel = calculate_contract_oi_metrics(history_decel, self.config)
        self.assertEqual(res_decel["oiTrend"], OI_TREND_DECELERATING)
        self.assertLess(res_decel["oiAcceleration"], 0.0)

    def test_oi_persistence_vs_single_tick_spike(self):
        base_ts = 10000.0
        # Sustained accumulation: 4 consecutive ticks increasing OI
        sustained = [
            DummySnapshot(ts=base_ts, ltp=50.0, oi=100000.0, volume=10000.0),
            DummySnapshot(ts=base_ts + 15, ltp=51.0, oi=100500.0, volume=11000.0),
            DummySnapshot(ts=base_ts + 30, ltp=52.0, oi=101200.0, volume=12000.0),
            DummySnapshot(ts=base_ts + 45, ltp=53.0, oi=102000.0, volume=13000.0),
            DummySnapshot(ts=base_ts + 60, ltp=54.0, oi=103000.0, volume=14000.0),
        ]
        res_sustained = calculate_contract_oi_metrics(sustained, self.config)
        self.assertEqual(res_sustained["oiPersistence"], OI_PERSISTENCE_HIGH)
        self.assertEqual(res_sustained["oiPersistenceScore"], 1.0)

        # Single tick spike then reversal: not persistent
        spike = [
            DummySnapshot(ts=base_ts, ltp=50.0, oi=100000.0, volume=10000.0),
            DummySnapshot(ts=base_ts + 15, ltp=55.0, oi=105000.0, volume=11000.0),
            DummySnapshot(ts=base_ts + 30, ltp=54.0, oi=104500.0, volume=12000.0),
            DummySnapshot(ts=base_ts + 45, ltp=53.0, oi=104000.0, volume=13000.0),
            DummySnapshot(ts=base_ts + 60, ltp=52.0, oi=103500.0, volume=14000.0),
        ]
        res_spike = calculate_contract_oi_metrics(spike, self.config)
        self.assertNotEqual(res_spike["oiPersistence"], OI_PERSISTENCE_HIGH)

    # ========================================================
    # 2. RELATIVE VOLUME (RVOL) TESTS (PHASE 3)
    # ========================================================

    def test_relative_volume_levels_and_cumulative_handling(self):
        base_ts = 10000.0
        # Build 5 minutes of normal history (10k vol per 60s window)
        history = []
        cum_vol = 1_000_000.0
        for i in range(0, 360, 60):
            history.append(
                DummySnapshot(
                    ts=base_ts + i,
                    ltp=100.0,
                    oi=500000.0,
                    volume=cum_vol,
                )
            )
            cum_vol += 10_000.0

        # Normal volume
        rvol_normal = calculate_relative_volume(history, window_seconds=60.0, lookback_seconds=300.0, config=self.config)
        self.assertIn(rvol_normal.level, (RVOL_NORMAL, RVOL_ELEVATED))

        # Exceptional volume surge: add 40,000 volume in the latest 60s (4x baseline)
        history_surge = list(history)
        history_surge.append(
            DummySnapshot(
                ts=base_ts + 360,
                ltp=105.0,
                oi=550000.0,
                volume=history[-1].volume + 40_000.0,
            )
        )
        rvol_surge = calculate_relative_volume(history_surge, window_seconds=60.0, lookback_seconds=300.0, config=self.config)
        self.assertEqual(rvol_surge.level, RVOL_EXCEPTIONAL)
        self.assertGreaterEqual(rvol_surge.ratio, 2.0)

        # Low volume: only 2,000 volume in the latest 60s (0.2x baseline)
        history_low = list(history)
        history_low.append(
            DummySnapshot(
                ts=base_ts + 360,
                ltp=100.0,
                oi=500000.0,
                volume=history[-1].volume + 2_000.0,
            )
        )
        rvol_low = calculate_relative_volume(history_low, window_seconds=60.0, lookback_seconds=300.0, config=self.config)
        self.assertEqual(rvol_low.level, RVOL_LOW)
        self.assertLess(rvol_low.ratio, 0.70)

    # ========================================================
    # 3. 3-MINUTE IMPULSE TESTS (PHASE 4)
    # ========================================================

    def test_3m_impulse_bullish_bearish_and_resilience(self):
        base_ts = 20000.0
        # Bullish 3M move (+15 pts)
        spot_history_bull = [
            DummySpotSnapshot(ts=base_ts, price=24500.0),
            DummySpotSnapshot(ts=base_ts + 60, price=24504.0),
            DummySpotSnapshot(ts=base_ts + 120, price=24508.0),
            DummySpotSnapshot(ts=base_ts + 180, price=24515.0),
        ]
        m3_bull = calculate_spot_metric(
            spot_history_bull,
            window_seconds=180.0,
            min_move=5.0,
            strong_move=12.0,
            max_weight=25.0,
        )
        self.assertEqual(m3_bull.direction, BIAS_BULLISH)
        self.assertEqual(m3_bull.change, 15.0)
        self.assertEqual(m3_bull.strength, "STRONG")
        self.assertTrue(m3_bull.is_ready)

        # Bearish 3M move (-14 pts)
        spot_history_bear = [
            DummySpotSnapshot(ts=base_ts, price=24500.0),
            DummySpotSnapshot(ts=base_ts + 180, price=24486.0),
        ]
        m3_bear = calculate_spot_metric(
            spot_history_bear,
            window_seconds=180.0,
            min_move=5.0,
            strong_move=12.0,
            max_weight=25.0,
        )
        self.assertEqual(m3_bear.direction, BIAS_BEARISH)
        self.assertEqual(m3_bear.change, -14.0)

        # Insufficient history
        m3_empty = calculate_spot_metric([], 180.0, 5.0, 12.0, 25.0)
        self.assertEqual(m3_empty.direction, BIAS_NEUTRAL)
        self.assertFalse(m3_empty.is_ready)

    # ========================================================
    # 4. 5M / 3M / 1M ALIGNMENT & EARLY MOVE DETECTION (PHASE 5 & 6)
    # ========================================================

    def test_alignment_and_early_move_scenarios(self):
        base_ts = 30000.0
        # Case A: Strong Alignment Bullish (5M ↑, 3M ↑↑, 1M ↑)
        spot_aligned_bull = [
            DummySpotSnapshot(ts=base_ts, price=24500.0),
            DummySpotSnapshot(ts=base_ts + 120, price=24508.0),
            DummySpotSnapshot(ts=base_ts + 180, price=24514.0),
            DummySpotSnapshot(ts=base_ts + 240, price=24520.0),
            DummySpotSnapshot(ts=base_ts + 300, price=24525.0),
        ]
        res_aligned_bull = evaluate_market_signal(
            spot_history=spot_aligned_bull,
            token_states={},
            atm_strike=24500.0,
            config=self.config,
            current_time=base_ts + 300,
        )
        self.assertIn(res_aligned_bull.direction, (DIRECTION_BULLISH, DIRECTION_STRONG_BULLISH))
        self.assertEqual(res_aligned_bull.bias, BIAS_BULLISH)
        self.assertEqual(res_aligned_bull.alignment, "STRONG_ALIGNMENT")

        # Case B: Early Breakout (5M flat/developing + 3M strong + 1M strong)
        spot_early_bull = [
            DummySpotSnapshot(ts=base_ts, price=24500.0),
            DummySpotSnapshot(ts=base_ts + 120, price=24501.0),  # 5M was flat until recently
            DummySpotSnapshot(ts=base_ts + 180, price=24502.0),
            DummySpotSnapshot(ts=base_ts + 240, price=24510.0),
            DummySpotSnapshot(ts=base_ts + 300, price=24518.0),  # Sudden 3M impulse +16pts!
        ]
        res_early_bull = evaluate_market_signal(
            spot_history=spot_early_bull,
            token_states={},
            atm_strike=24500.0,
            config=self.config,
            current_time=base_ts + 300,
        )
        self.assertIn(res_early_bull.direction, (DIRECTION_EARLY_BULLISH, DIRECTION_BULLISH))
        self.assertEqual(res_early_bull.bias, BIAS_BULLISH)

        # Case C: Conflict / Reversal (5M Bullish +25 pts, but 3M & 1M crashing -15 pts)
        spot_conflict = [
            DummySpotSnapshot(ts=base_ts, price=24500.0),
            DummySpotSnapshot(ts=base_ts + 120, price=24535.0),
            DummySpotSnapshot(ts=base_ts + 180, price=24530.0),
            DummySpotSnapshot(ts=base_ts + 240, price=24520.0),
            DummySpotSnapshot(ts=base_ts + 300, price=24515.0),
        ]
        res_conflict = evaluate_market_signal(
            spot_history=spot_conflict,
            token_states={},
            atm_strike=24500.0,
            config=self.config,
            current_time=base_ts + 300,
        )
        self.assertEqual(res_conflict.direction, DIRECTION_CONFLICT)
        self.assertEqual(res_conflict.alignment, "REVERSAL_CONFLICT")
        # Conflict must penalize confidence
        self.assertLess(res_conflict.confidence, 60.0)

    # ========================================================
    # 5. OPTION-SIDE CONTEXT & HIGH VOLUME NOISE FILTER (PHASE 9 & 10)
    # ========================================================

    def test_option_side_context_put_writing_bullish(self):
        base_ts = 40000.0
        # ATM PE price falling while PE OI is surging => Put writing (Bullish for index!)
        pe_snaps = [
            DummySnapshot(ts=base_ts, ltp=80.0, oi=1_000_000.0, volume=100_000.0),
            DummySnapshot(ts=base_ts + 60, ltp=65.0, oi=1_200_000.0, volume=200_000.0),
        ]
        token_states = {
            "24500_PE": DummyTokenState(
                strike=24500.0,
                option_type="PE",
                token="12345",
                history=pe_snaps,
            )
        }
        oi_flow, rvol = evaluate_aggregate_oi_flow(token_states, atm_strike=24500.0, config=self.config)
        self.assertEqual(oi_flow.bias, BIAS_BULLISH)
        self.assertGreater(oi_flow.score, 0.0)

    def test_high_volume_alone_must_not_create_strong_directional_signal(self):
        base_ts = 50000.0
        # Spot price completely flat
        flat_spot = [
            DummySpotSnapshot(ts=base_ts, price=24500.0),
            DummySpotSnapshot(ts=base_ts + 180, price=24500.5),
            DummySpotSnapshot(ts=base_ts + 300, price=24500.2),
        ]
        # Option volume surging but no directional price move
        high_vol_snaps = [
            DummySnapshot(ts=base_ts, ltp=50.0, oi=1_000_000.0, volume=100_000.0),
            DummySnapshot(ts=base_ts + 60, ltp=50.0, oi=1_000_100.0, volume=800_000.0),
        ]
        token_states = {
            "24500_CE": DummyTokenState(
                strike=24500.0,
                option_type="CE",
                token="9999",
                history=high_vol_snaps,
            )
        }
        res = evaluate_market_signal(
            spot_history=flat_spot,
            token_states=token_states,
            atm_strike=24500.0,
            config=self.config,
            current_time=base_ts + 300,
        )
        # Direction MUST remain NEUTRAL and confidence must be low
        self.assertEqual(res.direction, BIAS_NEUTRAL)
        self.assertLess(res.confidence, 50.0)


if __name__ == "__main__":
    unittest.main()
