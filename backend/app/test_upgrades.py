from __future__ import annotations

import unittest
from datetime import datetime
from unittest.mock import patch

from .historical import _calculate_writer_oi, _merge_candle_oi
from .market_feed import OiFeedEngine, Snapshot, SpotSnapshot, StraddleSnapshot, TokenState
from .market_session import IST
from .signal_engine import (
    BIAS_BEARISH,
    BIAS_BULLISH,
    BIAS_NEUTRAL,
    SignalEngineConfig,
    build_ohlc_bars,
    calculate_adx,
    calculate_ema_series,
    compute_strike_key_takeaway,
    evaluate_dual_vwap_confirmation,
    evaluate_market_signal,
    evaluate_orb_status,
    evaluate_pre_breakout_coil,
    evaluate_straddle_decay,
    select_best_option_contract,
)


class TestUpgrades(unittest.TestCase):
    # ========================================================
    # UPGRADE 1: Intraday Day Delta OI & 15M Delta OI
    # ========================================================

    def test_day_open_oi_and_15m_delta_oi(self):
        state = TokenState(strike=25650.0, option_type="CE", token="1001")

        # 09:10 IST (before 09:15 IST) must NOT lock day_open_oi
        ts_pre = datetime(2026, 12, 17, 9, 10, 0, tzinfo=IST).timestamp()
        state.add(Snapshot(ts=ts_pre, ltp=120.0, oi=500_000.0, volume=10_000.0), retention_seconds=2400)
        self.assertIsNone(state.day_open_oi)
        self.assertIsNone(state.get_day_delta_oi())
        self.assertIsNone(state.get_delta_oi_15m(900))

        # 09:15 IST locks day_open_oi = 520_000
        ts_open = datetime(2026, 12, 17, 9, 15, 0, tzinfo=IST).timestamp()
        state.add(Snapshot(ts=ts_open, ltp=122.0, oi=520_000.0, volume=15_000.0), retention_seconds=2400)
        self.assertEqual(state.day_open_oi, 520_000.0)
        self.assertEqual(state.get_day_delta_oi(), 0.0)
        self.assertIsNone(state.get_delta_oi_15m(900))  # Only 5m since first snap

        # 09:20 IST (10m from 09:10, 5m from 09:15): 15M delta still None (warming)
        ts_10m = datetime(2026, 12, 17, 9, 20, 0, tzinfo=IST).timestamp()
        state.add(Snapshot(ts=ts_10m, ltp=128.0, oi=540_000.0, volume=30_000.0), retention_seconds=2400)
        self.assertEqual(state.get_day_delta_oi(), 20_000.0)
        self.assertIsNone(state.get_delta_oi_15m(900))

        # 09:30 IST (20m from 09:10, 15m from 09:15): 15M delta uses 09:15 snapshot
        ts_15m = datetime(2026, 12, 17, 9, 30, 0, tzinfo=IST).timestamp()
        state.add(Snapshot(ts=ts_15m, ltp=132.0, oi=560_000.0, volume=45_000.0), retention_seconds=2400)
        self.assertEqual(state.get_day_delta_oi(), 40_000.0)
        self.assertEqual(state.get_delta_oi_15m(900), 40_000.0)

    def test_snapshot_payload_includes_upgrade_fields(self):
        feed = OiFeedEngine()
        feed.current_atm = 25650.0
        feed.current_spot = 25660.0

        ce = TokenState(strike=25650.0, option_type="CE", token="CE_25650")
        pe = TokenState(strike=25650.0, option_type="PE", token="PE_25650")
        feed.token_states["CE_25650"] = ce
        feed.token_states["PE_25650"] = pe

        t0 = datetime(2026, 12, 17, 10, 0, 0, tzinfo=IST).timestamp()
        feed._record_option_snapshot(ce, Snapshot(ts=t0, ltp=100.0, oi=1_000_000.0, volume=10_000.0))
        feed._record_option_snapshot(pe, Snapshot(ts=t0, ltp=110.0, oi=1_000_000.0, volume=10_000.0))

        t_mid = t0 + 700.0
        feed._record_option_snapshot(ce, Snapshot(ts=t_mid, ltp=105.0, oi=980_000.0, volume=25_000.0))
        feed._record_option_snapshot(pe, Snapshot(ts=t_mid, ltp=102.0, oi=1_040_000.0, volume=30_000.0))

        t1 = t0 + 910.0
        feed._record_option_snapshot(ce, Snapshot(ts=t1, ltp=120.0, oi=950_000.0, volume=40_000.0))
        feed._record_option_snapshot(pe, Snapshot(ts=t1, ltp=95.0, oi=1_080_000.0, volume=50_000.0))

        with patch("app.market_feed.is_market_live", return_value=True):
            payload = feed._build_snapshot_payload()

        self.assertIn("dualVwapConfirmation", payload)
        self.assertIn("straddleMonitor", payload)
        rows = {r["optionType"]: r for r in payload["data"]}
        self.assertEqual(rows["CE"]["day_delta_oi"], -50_000.0)
        self.assertEqual(rows["CE"]["delta_oi_15m"], -50_000.0)
        self.assertEqual(rows["PE"]["delta_oi_15m"], 80_000.0)
        self.assertEqual(rows["CE"]["key_takeaway"]["label"], "BULLISH UNWINDING")
        self.assertEqual(rows["PE"]["key_takeaway"]["label"], "BULLISH UNWINDING")

    # ========================================================
    # UPGRADE 2: Automated Key Takeaway Badge
    # ========================================================

    def test_key_takeaway_all_patterns_and_market_closed(self):
        # 1. CE Writer Trap -> BULLISH UNWINDING
        res = compute_strike_key_takeaway(
            {"ltp": 115.0, "vwap10m": 110.0, "delta_oi_15m": -10000, "day_delta_oi": -5000},
            {"ltp": 95.0, "vwap10m": 100.0, "delta_oi_15m": 25000, "day_delta_oi": 15000},
        )
        self.assertEqual(res["label"], "BULLISH UNWINDING")
        self.assertEqual(res["sentiment"], "BULLISH")

        # 2. PE Writer Trap -> BEARISH UNWINDING
        res = compute_strike_key_takeaway(
            {"ltp": 95.0, "vwap10m": 100.0, "delta_oi_15m": 25000, "day_delta_oi": 15000},
            {"ltp": 120.0, "vwap10m": 110.0, "delta_oi_15m": -12000, "day_delta_oi": -6000},
        )
        self.assertEqual(res["label"], "BEARISH UNWINDING")
        self.assertEqual(res["sentiment"], "BEARISH")

        # 3. Steady Bullish Drift -> PUT SUPPORT (also checks fallback to day_delta_oi when 15m is None)
        res = compute_strike_key_takeaway(
            {"ltp": 112.0, "vwap10m": 108.0, "delta_oi_15m": None, "day_delta_oi": 5000},
            {"ltp": 95.0, "vwap10m": 99.0, "delta_oi_15m": None, "day_delta_oi": 20000},
        )
        self.assertEqual(res["label"], "PUT SUPPORT")
        self.assertEqual(res["sentiment"], "SOFT_BULLISH")

        # 4. Steady Bearish Drift -> CALL RESISTANCE
        res = compute_strike_key_takeaway(
            {"ltp": 92.0, "vwap10m": 98.0, "delta_oi_15m": 30000, "day_delta_oi": 30000},
            {"ltp": 115.0, "vwap10m": 109.0, "delta_oi_15m": 5000, "day_delta_oi": 5000},
        )
        self.assertEqual(res["label"], "CALL RESISTANCE")
        self.assertEqual(res["sentiment"], "SOFT_BEARISH")

        # 5. Straddle Writing -> CHOP / WRITING
        res = compute_strike_key_takeaway(
            {"ltp": 95.0, "vwap10m": 100.0, "delta_oi_15m": 15000, "day_delta_oi": 15000},
            {"ltp": 96.0, "vwap10m": 102.0, "delta_oi_15m": 18000, "day_delta_oi": 18000},
        )
        self.assertEqual(res["label"], "CHOP / WRITING")
        self.assertEqual(res["sentiment"], "CHOP")

        # 6. Long Unwinding -> BOTH UNWINDING
        res = compute_strike_key_takeaway(
            {"ltp": 95.0, "vwap10m": 100.0, "delta_oi_15m": -5000, "day_delta_oi": -5000},
            {"ltp": 96.0, "vwap10m": 102.0, "delta_oi_15m": -8000, "day_delta_oi": -8000},
        )
        self.assertEqual(res["label"], "BOTH UNWINDING")
        self.assertEqual(res["sentiment"], "UNWINDING")

        # 7. Market Closed -> NEUTRAL
        res = compute_strike_key_takeaway(
            {"ltp": 115.0, "vwap10m": 110.0, "delta_oi_15m": -10000, "day_delta_oi": -5000},
            {"ltp": 95.0, "vwap10m": 100.0, "delta_oi_15m": 25000, "day_delta_oi": 15000},
            market_closed=True,
        )
        self.assertEqual(res["label"], "NEUTRAL")
        self.assertEqual(res["sentiment"], "NEUTRAL")

    # ========================================================
    # UPGRADE 3: Dual-VWAP Confirmation (Spot EMA/ADX + Option VWAP/RVOL)
    # ========================================================

    def _make_trending_spot_history(self, start_ts: float, minutes: int = 32, step: float = 5.0):
        snaps = []
        price = 25500.0
        for m in range(minutes):
            ts = start_ts + m * 60.0
            # Include intra-minute wiggle so TR > 0 for Wilder ADX
            snaps.append(SpotSnapshot(ts=ts + 5.0, price=price))
            snaps.append(SpotSnapshot(ts=ts + 25.0, price=price + step * 0.6))
            snaps.append(SpotSnapshot(ts=ts + 45.0, price=price + step))
            price += step
        return snaps

    def test_ema_adx_and_dual_vwap_confirmation(self):
        t0 = 1_700_000_040.0
        spot_hist = self._make_trending_spot_history(t0, minutes=32, step=5.0)
        bars = build_ohlc_bars(spot_hist, interval_seconds=60)
        ema_vals = calculate_ema_series([b["close"] for b in bars], period=20)
        self.assertGreater(len(ema_vals), 2)
        self.assertGreater(ema_vals[-1], ema_vals[-2])

        adx_val = calculate_adx(bars, period=14)
        self.assertIsNotNone(adx_val)
        self.assertGreater(adx_val, 20.0)

        # Both Spot & Option (1-strike ITM) confirm -> PASS
        rows = [
            {"strike": 25650.0, "optionType": "CE", "ltp": 110.0, "vwap10m": 115.0, "volumeRatio": 1.0},
            {"strike": 25600.0, "optionType": "CE", "ltp": 152.0, "vwap10m": 145.0, "volumeRatio": 1.45},
        ]
        res_pass = evaluate_dual_vwap_confirmation(
            spot_history=spot_hist,
            bias=BIAS_BULLISH,
            option_rows=rows,
            atm_strike=25650.0,
            config=SignalEngineConfig(),
            market_closed=False,
            current_time=spot_hist[-1].ts,
        )
        self.assertEqual(res_pass["status"], "PASS")
        self.assertTrue(res_pass["spotConfirmed"])
        self.assertTrue(res_pass["optionConfirmed"])
        self.assertEqual(res_pass["candidateContract"], "NIFTY 25600 CE")
        self.assertEqual(res_pass["candidateVwapStatus"], "Above")

        # Option RVOL < 1.0x -> WAITING with missingLeg == OPTION
        rows_low_rvol = [
            {"strike": 25650.0, "optionType": "CE", "ltp": 120.0, "vwap10m": 115.0, "volumeRatio": 0.85},
        ]
        res_opt_wait = evaluate_dual_vwap_confirmation(
            spot_history=spot_hist,
            bias=BIAS_BULLISH,
            option_rows=rows_low_rvol,
            atm_strike=25650.0,
            config=SignalEngineConfig(),
            market_closed=False,
            current_time=spot_hist[-1].ts,
        )
        self.assertEqual(res_opt_wait["status"], "WAITING")
        self.assertTrue(res_opt_wait["spotConfirmed"])
        self.assertFalse(res_opt_wait["optionConfirmed"])
        self.assertEqual(res_opt_wait["missingLeg"], "OPTION")

        # Bearish bias against bullish spot -> missingLeg == SPOT
        rows_pe_ok = [
            {"strike": 25650.0, "optionType": "PE", "ltp": 120.0, "vwap10m": 115.0, "volumeRatio": 1.3},
        ]
        res_spot_wait = evaluate_dual_vwap_confirmation(
            spot_history=spot_hist,
            bias=BIAS_BEARISH,
            option_rows=rows_pe_ok,
            atm_strike=25650.0,
            config=SignalEngineConfig(),
            market_closed=False,
            current_time=spot_hist[-1].ts,
        )
        self.assertEqual(res_spot_wait["status"], "WAITING")
        self.assertFalse(res_spot_wait["spotConfirmed"])
        self.assertEqual(res_spot_wait["missingLeg"], "SPOT")

        # Market closed -> WAITING
        res_closed = evaluate_dual_vwap_confirmation(
            spot_history=spot_hist,
            bias=BIAS_BULLISH,
            option_rows=rows,
            atm_strike=25650.0,
            market_closed=True,
        )
        self.assertEqual(res_closed["status"], "WAITING")

    # ========================================================
    # UPGRADE 4: ATM Straddle Decay Check
    # ========================================================

    def test_straddle_decay_and_expansion(self):
        # Aligned to 5m boundary (multiple of 300s)
        t0 = 1_700_000_100.0  # 1700000100 % 300 == 0
        decaying_hist = [
            StraddleSnapshot(ts=t0 + i * 60.0, atm_strike=25650.0, combined_premium=220.0 - i * 2.0, ce_ltp=110.0, pe_ltp=110.0 - i * 2.0)
            for i in range(6)
        ]
        res_decay = evaluate_straddle_decay(
            decaying_hist,
            atm_strike=25650.0,
            ce_ltp=105.0,
            pe_ltp=103.0,  # 208.0 < completed 5m close (212.0) & MA5
            block_enabled=True,
            market_closed=False,
        )
        self.assertEqual(res_decay["straddleState"], "DECAYING")
        self.assertTrue(res_decay["isBlocked"])
        self.assertLess(res_decay["netChange"], 0.0)

        # Flag disabled -> DECAYING but not blocked
        res_decay_unblocked = evaluate_straddle_decay(
            decaying_hist,
            atm_strike=25650.0,
            ce_ltp=105.0,
            pe_ltp=103.0,
            block_enabled=False,
            market_closed=False,
        )
        self.assertEqual(res_decay_unblocked["straddleState"], "DECAYING")
        self.assertFalse(res_decay_unblocked["isBlocked"])

        # Expanding straddle
        expanding_hist = [
            StraddleSnapshot(ts=t0 + i * 60.0, atm_strike=25650.0, combined_premium=200.0 + i * 3.0, ce_ltp=100.0 + i * 3.0, pe_ltp=100.0)
            for i in range(6)
        ]
        res_expand = evaluate_straddle_decay(
            expanding_hist,
            atm_strike=25650.0,
            ce_ltp=120.0,
            pe_ltp=100.0,  # 220.0 > completed 5m close (212.0)
            block_enabled=True,
            market_closed=False,
        )
        self.assertEqual(res_expand["straddleState"], "EXPANDING")
        self.assertFalse(res_expand["isBlocked"])
        self.assertGreater(res_expand["netChange"], 0.0)

        # Market closed -> NEUTRAL and not blocked
        res_closed = evaluate_straddle_decay(
            decaying_hist,
            atm_strike=25650.0,
            ce_ltp=105.0,
            pe_ltp=103.0,
            block_enabled=True,
            market_closed=True,
        )
        self.assertEqual(res_closed["straddleState"], "NEUTRAL")
        self.assertFalse(res_closed["isBlocked"])

    def test_straddle_expanding_above_ma5_below_last_5m_close(self):
        # Aligned to 5m boundary (multiple of 300s)
        t0 = 1_700_000_100.0  # 1700000100 % 300 == 0
        # Completed 1m bars close at [190, 192, 194, 196, 200]:
        #   last_5m_close = 200.0
        #   ma5_bar = (190 + 192 + 194 + 196 + 200) / 5 = 194.4
        # Current premium = 198.0 satisfies: ma5_bar (194.4) < 198.0 < last_5m_close (200.0)
        premiums = [190.0, 192.0, 194.0, 196.0, 200.0, 198.0]
        hist = [
            StraddleSnapshot(
                ts=t0 + i * 60.0,
                atm_strike=25650.0,
                combined_premium=p,
                ce_ltp=p / 2.0,
                pe_ltp=p / 2.0,
            )
            for i, p in enumerate(premiums)
        ]
        res = evaluate_straddle_decay(
            hist,
            atm_strike=25650.0,
            ce_ltp=99.0,
            pe_ltp=99.0,  # 198.0
            block_enabled=True,
            market_closed=False,
        )
        self.assertEqual(res["straddleState"], "EXPANDING")
        self.assertFalse(res["isBlocked"])
        self.assertEqual(res["last5mClose"], 200.0)
        self.assertEqual(res["ma5Bar"], 194.4)
        self.assertEqual(res["referencePremium"], 194.4)
        self.assertEqual(res["netChange"], 3.6)
        self.assertEqual(res["pctChange"], 1.85)
        self.assertGreater(res["netChange"], 0.0)
        self.assertGreater(res["pctChange"], 0.0)
        self.assertIn("vs 5-bar MA 194.40", res["reason"])

    # ========================================================
    # UPGRADE 5: Automated Strike Selection & Execution Levels
    # ========================================================

    def test_select_best_option_contract_atm_breakout_and_risk_math(self):
        # Default primary strike is 1-ITM all day; ATM is chosen only at/after 13:30 IST
        # when ADX > 25, straddle_state == "EXPANDING", AND ATM key_takeaway.squeeze_active is True.
        from datetime import datetime as _dt

        rows = [
            {
                "strike": 25650.0,
                "optionType": "CE",
                "ltp": 100.0,
                "oi": 500_000.0,
                "volume": 25_000.0,
                "vwap10m": 92.0,
                "volumeRatio": 1.45,
                "delta_oi_15m": -15_000.0,
                "key_takeaway": {
                    "label": "BULLISH UNWINDING",
                    "sentiment": "BULLISH",
                    "reason": "Trap",
                    "squeeze_active": True,
                },
            },
            {
                "strike": 25600.0,
                "optionType": "CE",
                "ltp": 140.0,
                "oi": 450_000.0,
                "volume": 20_000.0,
                "vwap10m": 130.0,
                "volumeRatio": 1.35,
                "delta_oi_15m": 12_000.0,
                "key_takeaway": {"label": "PUT SUPPORT", "sentiment": "SOFT_BULLISH", "reason": "Support"},
            },
        ]
        morning_ts = _dt(2026, 12, 18, 11, 0, 0, tzinfo=IST).timestamp()
        sel_morning = select_best_option_contract(
            spot_price=25660.0,
            bias=BIAS_BULLISH,
            option_rows=rows,
            straddle_state="EXPANDING",
            adx=27.0,
            config=SignalEngineConfig(NIFTY_LOT_SIZE=65, DEFAULT_LOTS=1, MAX_OPTION_SL_PCT=0.15),
            market_closed=False,
            current_time=morning_ts,
        )
        self.assertIsNotNone(sel_morning)
        self.assertEqual(sel_morning["strike"], 25600.0)
        self.assertEqual(sel_morning["moneyness"], "1-ITM")

        afternoon_ts = _dt(2026, 12, 18, 14, 0, 0, tzinfo=IST).timestamp()
        # After 13:30 IST WITHOUT squeeze_active -> stays on 1-ITM
        rows_no_squeeze = [dict(rows[0], key_takeaway={"label": "BULLISH UNWINDING", "sentiment": "BULLISH", "reason": "Trap", "squeeze_active": False}), rows[1]]
        sel_no_squeeze = select_best_option_contract(
            spot_price=25660.0,
            bias=BIAS_BULLISH,
            option_rows=rows_no_squeeze,
            straddle_state="EXPANDING",
            adx=26.5,
            config=SignalEngineConfig(NIFTY_LOT_SIZE=65, DEFAULT_LOTS=1, MAX_OPTION_SL_PCT=0.15),
            market_closed=False,
            current_time=afternoon_ts,
        )
        self.assertIsNotNone(sel_no_squeeze)
        self.assertEqual(sel_no_squeeze["moneyness"], "1-ITM")

        # After 13:30 IST WITH squeeze_active + ADX > 25 + EXPANDING -> selects ATM
        sel = select_best_option_contract(
            spot_price=25660.0,
            bias=BIAS_BULLISH,
            option_rows=rows,
            straddle_state="EXPANDING",
            adx=26.5,
            config=SignalEngineConfig(NIFTY_LOT_SIZE=65, DEFAULT_LOTS=1, MAX_OPTION_SL_PCT=0.15),
            market_closed=False,
            current_time=afternoon_ts,
        )
        self.assertIsNotNone(sel)
        self.assertEqual(sel["strike"], 25650.0)
        self.assertEqual(sel["option_type"], "CE")
        self.assertEqual(sel["symbol"], "NIFTY 25650 CE")
        self.assertEqual(sel["moneyness"], "ATM")
        self.assertEqual(sel["entry_price"], 100.0)
        self.assertEqual(sel["max_chase_price"], 101.5)
        self.assertEqual(sel["stop_loss"], 92.0)
        self.assertEqual(sel["sl_points"], 8.0)
        self.assertEqual(sel["sl_pct"], 8.0)
        self.assertEqual(sel["target_1"], 112.0)
        self.assertEqual(sel["target_2"], 120.0)
        self.assertEqual(sel["suggested_qty"], 65)
        self.assertEqual(sel["capital_required"], 6500.0)
        self.assertEqual(sel["max_risk_inr"], 520.0)

        # Sub-35 ATM deprioritized when 1-ITM is eligible even after 13:30 IST with squeeze
        rows_cheap_atm = [dict(rows[0], ltp=30.0, vwap10m=27.0), rows[1]]
        sel_cheap = select_best_option_contract(
            spot_price=25660.0,
            bias=BIAS_BULLISH,
            option_rows=rows_cheap_atm,
            straddle_state="EXPANDING",
            adx=28.0,
            config=SignalEngineConfig(NIFTY_LOT_SIZE=65, DEFAULT_LOTS=1, MAX_OPTION_SL_PCT=0.15),
            market_closed=False,
            current_time=afternoon_ts,
        )
        self.assertIsNotNone(sel_cheap)
        self.assertEqual(sel_cheap["moneyness"], "1-ITM")

        # After 13:30 IST with ADX <= 25, still defaults to 1-ITM
        sel_low_adx = select_best_option_contract(
            spot_price=25660.0,
            bias=BIAS_BULLISH,
            option_rows=rows,
            straddle_state="EXPANDING",
            adx=22.0,
            config=SignalEngineConfig(NIFTY_LOT_SIZE=65, DEFAULT_LOTS=1, MAX_OPTION_SL_PCT=0.15),
            market_closed=False,
            current_time=afternoon_ts,
        )
        self.assertIsNotNone(sel_low_adx)
        self.assertEqual(sel_low_adx["moneyness"], "1-ITM")

    def test_select_best_option_contract_1_itm_high_adx_and_sl_cap(self):
        # ADX > 25 (before 13:30 IST) -> selects 1-ITM PE (25700 PE for spot=25660 -> ATM 25650)
        # Both rows stretched >15% above VWAP so fallback pool evaluates 1-ITM priority,
        # and Entry=200.0, VWAP=140.0 -> 15% max SL (170.0) is tighter than VWAP (140.0).
        rows = [
            {
                "strike": 25650.0,
                "optionType": "PE",
                "ltp": 120.0,
                "oi": 400_000.0,
                "volume": 20_000.0,
                "vwap10m": 90.0,
                "volumeRatio": 1.30,
                "delta_oi_15m": 10_000.0,
                "key_takeaway": {"label": "CALL RESISTANCE", "sentiment": "SOFT_BEARISH", "reason": "Drift"},
            },
            {
                "strike": 25700.0,
                "optionType": "PE",
                "ltp": 200.0,
                "oi": 350_000.0,
                "volume": 18_000.0,
                "vwap10m": 140.0,
                "volumeRatio": 1.40,
                "delta_oi_15m": 15_000.0,
                "key_takeaway": {"label": "BEARISH UNWINDING", "sentiment": "BEARISH", "reason": "Trap"},
            },
        ]
        sel = select_best_option_contract(
            spot_price=25660.0,
            bias=BIAS_BEARISH,
            option_rows=rows,
            straddle_state="EXPANDING",
            adx=28.5,
            config=SignalEngineConfig(NIFTY_LOT_SIZE=65, DEFAULT_LOTS=1, MAX_OPTION_SL_PCT=0.15),
            market_closed=False,
            current_time=datetime(2026, 12, 21, 10, 30, 0, tzinfo=IST).timestamp(),
        )
        self.assertIsNotNone(sel)
        self.assertEqual(sel["strike"], 25700.0)
        self.assertEqual(sel["option_type"], "PE")
        self.assertEqual(sel["symbol"], "NIFTY 25700 PE")
        self.assertEqual(sel["moneyness"], "1-ITM")
        self.assertEqual(sel["stop_loss"], 170.0)
        self.assertEqual(sel["sl_points"], 30.0)
        self.assertEqual(sel["sl_pct"], 15.0)
        self.assertEqual(sel["target_1"], 245.0)
        self.assertEqual(sel["target_2"], 275.0)
        self.assertEqual(sel["suggested_qty"], 65)
        self.assertEqual(sel["capital_required"], 13000.0)
        self.assertEqual(sel["max_risk_inr"], 1950.0)

    def test_select_best_option_contract_neutral_closed_and_eligibility(self):
        rows = [
            {
                "strike": 25650.0,
                "optionType": "CE",
                "ltp": 100.0,
                "oi": 0.0,  # ineligible (oi <= 0)
                "volume": 10_000.0,
                "vwap10m": 95.0,
                "volumeRatio": 1.3,
            },
            {
                "strike": 25600.0,
                "optionType": "CE",
                "ltp": 140.0,
                "oi": 100_000.0,
                "volume": 0.0,  # ineligible (volume <= 0)
                "vwap10m": 130.0,
                "volumeRatio": 1.3,
            },
        ]
        # No eligible contracts -> None
        self.assertIsNone(
            select_best_option_contract(25660.0, BIAS_BULLISH, rows, market_closed=False)
        )

        valid_rows = [
            {
                "strike": 25650.0,
                "optionType": "CE",
                "ltp": 100.0,
                "oi": 200_000.0,
                "volume": 10_000.0,
                "vwap10m": 95.0,
                "volumeRatio": 1.3,
            }
        ]
        # NEUTRAL bias -> None
        self.assertIsNone(
            select_best_option_contract(25660.0, BIAS_NEUTRAL, valid_rows, market_closed=False)
        )
        # Market closed -> None
        self.assertIsNone(
            select_best_option_contract(25660.0, BIAS_BULLISH, valid_rows, market_closed=True)
        )

    def test_select_best_option_contract_low_ltp_and_tight_vwap_guardrails(self):
        # Low-priced option (LTP=12.50) with vwap10m practically equal to LTP (12.48)
        # and extreme MAX_OPTION_SL_PCT (>=1.0) must never produce negative or zero SL.
        rows = [
            {
                "strike": 25650.0,
                "optionType": "CE",
                "ltp": 12.50,
                "oi": 250_000.0,
                "volume": 15_000.0,
                "vwap10m": 12.48,
                "volumeRatio": 1.35,
            }
        ]
        sel = select_best_option_contract(
            spot_price=25655.0,
            bias=BIAS_BULLISH,
            option_rows=rows,
            straddle_state="EXPANDING",
            adx=22.0,
            config=SignalEngineConfig(MAX_OPTION_SL_PCT=1.2),
            market_closed=False,
        )
        self.assertIsNotNone(sel)
        self.assertGreater(sel["stop_loss"], 0.0)
        self.assertGreater(sel["sl_points"], 0.0)
        self.assertLess(sel["stop_loss"], sel["entry_price"])
        self.assertGreater(sel["target_1"], sel["entry_price"])
        self.assertGreater(sel["max_risk_inr"], 0.0)

    def test_preopen_to_live_transition_keeps_15m_delta_warming(self):
        state = TokenState(strike=25650.0, option_type="CE", token="2001")
        ts_0901 = datetime(2026, 12, 18, 9, 1, 0, tzinfo=IST).timestamp()
        ts_0915 = datetime(2026, 12, 18, 9, 15, 0, tzinfo=IST).timestamp()
        ts_0916 = datetime(2026, 12, 18, 9, 16, 0, tzinfo=IST).timestamp()
        ts_0931 = datetime(2026, 12, 18, 9, 31, 0, tzinfo=IST).timestamp()

        state.add(Snapshot(ts=ts_0901, ltp=100.0, oi=300_000.0, volume=0.0), retention_seconds=2400)
        state.add(Snapshot(ts=ts_0915, ltp=105.0, oi=310_000.0, volume=5_000.0), retention_seconds=2400)
        state.add(Snapshot(ts=ts_0916, ltp=107.0, oi=315_000.0, volume=9_000.0), retention_seconds=2400)

        # At 09:16 IST, 15M lookback points to 09:01 pre-open tick -> must remain None (WARMING)
        self.assertEqual(state.day_open_oi, 310_000.0)
        self.assertIsNone(state.get_delta_oi_15m(900))

        # At 09:31 IST, 15M lookback points to 09:16 live tick -> computes live delta
        state.add(Snapshot(ts=ts_0931, ltp=118.0, oi=350_000.0, volume=45_000.0), retention_seconds=2400)
        self.assertEqual(state.get_delta_oi_15m(900), 35_000.0)

    def test_historical_writer_oi_handles_missing_oi(self):
        candles = [
            {"timestamp": "2026-12-17T09:15:00+05:30", "open": 100, "high": 105, "low": 99, "close": 104, "volume": 1000},
            {"timestamp": "2026-12-17T09:16:00+05:30", "open": 104, "high": 106, "low": 101, "close": 102, "volume": 1200},
        ]
        oi_data = [
            {"timestamp": "2026-12-17T09:15:00+05:30", "oi": 500000},
            # 09:16 OI omitted by API
        ]
        rows = _calculate_writer_oi(_merge_candle_oi(candles, oi_data))
        self.assertEqual(len(rows), 2)
        self.assertIsNone(rows[1]["oi"])
        self.assertEqual(rows[1]["oi_change"], 0)
        self.assertEqual(rows[1]["price_change"], -2)

    def test_dual_vwap_spot_confirmation_trending_during_ema_adx_warmup(self):
        # 16 minutes of trending spot history (< 20 bars for EMA, < 28 for ADX)
        # with TRENDING 5M + 15M bullish alignment even when top-level bias is NEUTRAL.
        t0 = 1_700_000_040.0
        spot_hist = self._make_trending_spot_history(t0, minutes=17, step=5.0)
        rows = [
            {"strike": 25650.0, "optionType": "CE", "ltp": 130.0, "vwap10m": 120.0, "volumeRatio": 1.35},
        ]
        res = evaluate_dual_vwap_confirmation(
            spot_history=spot_hist,
            bias=BIAS_NEUTRAL,
            option_rows=rows,
            atm_strike=25650.0,
            config=SignalEngineConfig(),
            market_closed=False,
            current_time=spot_hist[-1].ts,
        )
        self.assertTrue(res["spotConfirmed"])
        self.assertEqual(res["effectiveBias"], BIAS_BULLISH)
        self.assertTrue(res["optionConfirmed"])
        self.assertEqual(res["status"], "PASS")

    def test_seed_straddle_from_token_history_backfills_bars(self):
        feed = OiFeedEngine()
        ce = TokenState(strike=25650.0, option_type="CE", token="CE_25650")
        pe = TokenState(strike=25650.0, option_type="PE", token="PE_25650")
        t0 = 1_700_000_100.0
        for m in range(7):
            ts = t0 + m * 60.0 + 10.0
            ce.add(Snapshot(ts=ts, ltp=100.0 + m * 2.0, oi=100_000.0, volume=1000.0 * (m + 1)), 2400)
            pe.add(Snapshot(ts=ts, ltp=100.0 + m * 1.0, oi=100_000.0, volume=1000.0 * (m + 1)), 2400)

        feed._seed_straddle_from_token_history(25650.0, ce, pe)
        self.assertGreaterEqual(len(feed.straddle_history), 7)
        res = evaluate_straddle_decay(
            feed.straddle_history,
            atm_strike=25650.0,
            ce_ltp=114.0,
            pe_ltp=107.0,
            block_enabled=True,
            market_closed=False,
        )
        self.assertEqual(res["straddleState"], "EXPANDING")

    def test_dual_vwap_checks_exact_recommended_contract_strike(self):
        # Spot trending up -> ADX > 25, ATM=25700, 1-ITM=25650.
        # 25700 CE passes VWAP (105 > 100, RVOL 1.5x), 25650 CE (1-ITM) fails VWAP (135 <= 140),
        # Wait: when 1-ITM is explicitly selected by select_best_option_contract (e.g. ADX > 25
        # and BOTH pass or only 1-ITM passes, OR preferred_strike=25650 is checked),
        # Dual-VWAP must inspect 25650 CE instead of defaulting to ATM 25700 CE.
        t0 = 1_700_000_040.0
        spot_hist = self._make_trending_spot_history(t0, minutes=32, step=5.0)
        rows = [
            {
                "strike": 25700.0,
                "optionType": "CE",
                "ltp": 110.0,
                "oi": 400_000.0,
                "volume": 20_000.0,
                "vwap10m": 100.0,
                "volumeRatio": 1.35,
                "key_takeaway": {"label": "PUT SUPPORT", "sentiment": "SOFT_BULLISH", "reason": "Drift"},
            },
            {
                "strike": 25650.0,
                "optionType": "CE",
                "ltp": 155.0,
                "oi": 350_000.0,
                "volume": 22_000.0,
                "vwap10m": 145.0,
                "volumeRatio": 1.55,
                "key_takeaway": {"label": "BULLISH UNWINDING", "sentiment": "BULLISH", "reason": "Trap"},
            },
        ]
        # ADX > 25 and straddle warming -> select_best_option_contract chooses 25650 CE (1-ITM)
        # evaluate_market_signal must pass 25650 CE into dualVwapConfirmation.
        sig = evaluate_market_signal(
            spot_history=spot_hist,
            token_states={},
            atm_strike=25700.0,
            config=SignalEngineConfig(),
            current_time=spot_hist[-1].ts,
            option_rows=rows,
            market_closed=False,
            spot_price=25705.0,
        )
        self.assertIsNotNone(sig.recommendedContract)
        self.assertEqual(sig.recommendedContract["strike"], 25650.0)
        self.assertEqual(sig.dualVwapConfirmation["candidateContract"], "NIFTY 25650 CE")
        self.assertEqual(sig.dualVwapConfirmation["status"], "PASS")

    def test_backfill_intraday_history_seeds_all_tokens_day_open_and_15m_oi(self):
        from datetime import datetime as _dt
        from unittest.mock import MagicMock

        feed = OiFeedEngine()
        feed.current_atm = 25650.0
        for strike in (25600.0, 25650.0):
            for opt_type in ("CE", "PE"):
                tok = f"{int(strike)}_{opt_type}"
                feed.token_states[tok] = TokenState(strike=strike, option_type=opt_type, token=tok)

        now_fixed = _dt(2026, 12, 18, 11, 25, 0, tzinfo=IST)
        ts_open = _dt(2026, 12, 18, 9, 15, 0, tzinfo=IST)
        ts_1105 = _dt(2026, 12, 18, 11, 5, 0, tzinfo=IST)
        ts_1124 = _dt(2026, 12, 18, 11, 24, 0, tzinfo=IST)

        def fake_get_candle_data(payload):
            if payload["exchange"] == "NSE":
                return {
                    "data": [
                        [ts_1105.isoformat(), 25640.0, 25655.0, 25635.0, 25650.0, 0],
                        [ts_1124.isoformat(), 25650.0, 25670.0, 25645.0, 25665.0, 0],
                    ]
                }
            return {
                "data": [
                    [ts_open.isoformat(), 100.0, 105.0, 98.0, 102.0, 1000],
                    [ts_1105.isoformat(), 110.0, 115.0, 108.0, 112.0, 2000],
                    [ts_1124.isoformat(), 120.0, 125.0, 118.0, 122.0, 3000],
                ]
            }

        def fake_get_oi_data(payload):
            return {
                "data": [
                    {"time": ts_open.isoformat(), "oi": 500_000},
                    {"time": ts_1105.isoformat(), "oi": 600_000},
                    {"time": ts_1124.isoformat(), "oi": 640_000},
                ]
            }

        mock_api = MagicMock()
        mock_api.getCandleData.side_effect = fake_get_candle_data
        mock_api.getOIData.side_effect = fake_get_oi_data
        feed.smart_api = mock_api

        with patch("app.market_feed.datetime") as mock_dt, patch("app.market_feed.time.sleep"):
            mock_dt.now.return_value = now_fixed
            mock_dt.fromisoformat.side_effect = _dt.fromisoformat
            mock_dt.fromtimestamp.side_effect = _dt.fromtimestamp
            feed._backfill_intraday_history_sync()

        for tok, state in feed.token_states.items():
            self.assertEqual(state.day_open_oi, 500_000.0, tok)
            self.assertEqual(state.get_day_delta_oi(), 140_000.0, tok)
            self.assertEqual(state.get_delta_oi_15m(900), 40_000.0, tok)
            self.assertIn((state.strike, state.option_type), feed.contract_history_map)

        self.assertGreaterEqual(len(feed.spot_history), 8)
        self.assertGreaterEqual(len(feed.straddle_history), 2)

    def test_session_cache_roundtrip_same_date_and_stale_date_skip(self):
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as tmp_dir:
            cache_file = Path(tmp_dir) / "oi_session_cache.json"
            # Anchor test to 10:30:00 IST today so it passes at any hour of the day
            # regardless of the < 09:15:00 IST pre-market cache filter.
            anchor_ts = datetime.now(tz=IST).replace(hour=10, minute=30, second=0, microsecond=0).timestamp()
            t0 = anchor_ts - 900.0   # 10:15:00 IST
            t1 = anchor_ts - 60.0    # 10:29:00 IST

            feed1 = OiFeedEngine()
            ce = TokenState(strike=25650.0, option_type="CE", token="CE_25650")
            today_str = datetime.fromtimestamp(anchor_ts, tz=IST).date().isoformat()
            ce.day_open_date = today_str
            ce.day_open_oi = 420_000.0
            ce.history.append(Snapshot(ts=t0, ltp=100.0, oi=450_000.0, volume=10_000.0))
            ce.history.append(Snapshot(ts=t1, ltp=112.0, oi=490_000.0, volume=25_000.0))
            feed1.token_states["CE_25650"] = ce
            feed1.day_open_oi_map[(25650.0, "CE")] = (today_str, 420_000.0)
            feed1.contract_history_map[(25650.0, "CE")] = ce.history
            feed1.straddle_history.append(
                StraddleSnapshot(ts=t1, atm_strike=25650.0, combined_premium=222.0, ce_ltp=112.0, pe_ltp=110.0)
            )
            with patch("app.market_feed.time.time", return_value=anchor_ts):
                feed1._save_session_cache(cache_file)
            self.assertTrue(cache_file.exists())

            feed2 = OiFeedEngine()
            with patch("app.market_feed.time.time", return_value=anchor_ts):
                loaded = feed2._load_session_cache(cache_file)
            self.assertTrue(loaded)
            self.assertEqual(feed2.day_open_oi_map[(25650.0, "CE")], (today_str, 420_000.0))
            self.assertEqual(len(feed2.contract_history_map[(25650.0, "CE")]), 2)
            self.assertEqual(len(feed2.straddle_history), 1)
            self.assertEqual(feed2.straddle_history[0].combined_premium, 222.0)

            # Yesterday's date must be ignored
            import json
            raw = json.loads(cache_file.read_text(encoding="utf-8"))
            raw["date"] = "2020-01-01"
            cache_file.write_text(json.dumps(raw), encoding="utf-8")
            feed3 = OiFeedEngine()
            with patch("app.market_feed.time.time", return_value=anchor_ts):
                self.assertFalse(feed3._load_session_cache(cache_file))
            self.assertEqual(len(feed3.day_open_oi_map), 0)

    def test_adx_18_threshold_and_15m_rvol_defaults(self):
        from app.config import settings
        cfg = SignalEngineConfig()
        self.assertEqual(cfg.SPOT_ADX_MIN, 18.0)
        self.assertEqual(cfg.RVOL_LOOKBACK_SECONDS, 900.0)
        self.assertEqual(settings.SPOT_ADX_MIN, 18.0)

        # Build 30 1M bars with a moderate sustained trend so ADX > 18 and <= 20
        base_ts = 1_797_650_400.0
        spot_hist = []
        price = 25600.0
        for m in range(32):
            # Moderate upward drift with mild pullbacks
            step = 3.2 if m % 3 != 0 else -1.1
            price += step
            b = base_ts + m * 60.0
            spot_hist.append(SpotSnapshot(ts=b + 10.0, price=price - 1.5))
            spot_hist.append(SpotSnapshot(ts=b + 30.0, price=price + 2.0))
            spot_hist.append(SpotSnapshot(ts=b + 50.0, price=price))

        option_rows = [
            {
                "strike": 25650.0,
                "optionType": "CE",
                "ltp": 150.0,
                "oi": 300_000.0,
                "volume": 20_000.0,
                "vwap10m": 140.0,
                "volumeRatio": 1.35,
            }
        ]
        with patch("app.signal_engine.evaluate_dual_vwap_confirmation", wraps=evaluate_dual_vwap_confirmation):
            res = evaluate_dual_vwap_confirmation(
                spot_history=spot_hist,
                bias=BIAS_BULLISH,
                option_rows=option_rows,
                atm_strike=25650.0,
                config=cfg,
                market_closed=False,
                current_time=base_ts + 31 * 60.0 + 50.0,
            )
            self.assertIsNotNone(res["adx"])
            self.assertTrue(res["spotConfirmed"], res["spotReason"])

    def test_1510_ist_late_session_cutoff_blocks_dual_vwap(self):
        from datetime import datetime as _dt
        base_dt = _dt(2026, 12, 18, 14, 30, 0, tzinfo=IST)
        base_ts = base_dt.timestamp()
        spot_hist = []
        price = 25600.0
        for m in range(42):
            price += 4.0
            b = base_ts + m * 60.0
            spot_hist.append(SpotSnapshot(ts=b + 15.0, price=price - 1.0))
            spot_hist.append(SpotSnapshot(ts=b + 45.0, price=price))

        option_rows = [
            {
                "strike": 25750.0,
                "optionType": "CE",
                "ltp": 150.0,
                "oi": 300_000.0,
                "volume": 20_000.0,
                "vwap10m": 140.0,
                "volumeRatio": 1.35,
            }
        ]
        t_1509 = _dt(2026, 12, 18, 15, 9, 0, tzinfo=IST).timestamp()
        pass_res = evaluate_dual_vwap_confirmation(
            spot_history=spot_hist,
            bias=BIAS_BULLISH,
            option_rows=option_rows,
            atm_strike=25750.0,
            market_closed=False,
            current_time=t_1509,
        )
        self.assertEqual(pass_res["status"], "PASS")
        self.assertFalse(pass_res["entryCutoffBlocked"])

        t_1510 = _dt(2026, 12, 18, 15, 10, 0, tzinfo=IST).timestamp()
        cutoff_res = evaluate_dual_vwap_confirmation(
            spot_history=spot_hist,
            bias=BIAS_BULLISH,
            option_rows=option_rows,
            atm_strike=25750.0,
            market_closed=False,
            current_time=t_1510,
        )
        self.assertEqual(cutoff_res["status"], "WAITING")
        self.assertTrue(cutoff_res["entryCutoffBlocked"])
        self.assertIn("15:10 IST", cutoff_res["reason"])

    def test_1_itm_writer_trap_bypasses_straddle_decay_block(self):
        base_ts = 1_797_650_400.0
        straddle_hist = [
            StraddleSnapshot(ts=base_ts + m * 60.0 + 30.0, atm_strike=25650.0, combined_premium=220.0, ce_ltp=110.0, pe_ltp=110.0)
            for m in range(6)
        ]
        # Decay below 220 -> 212
        atm_contract = {"strike": 25650.0, "option_type": "CE", "symbol": "NIFTY 25650 CE", "moneyness": "ATM", "key_takeaway": {"label": "BULLISH UNWINDING"}}
        blocked = evaluate_straddle_decay(
            straddle_history=straddle_hist,
            atm_strike=25650.0,
            ce_ltp=106.0,
            pe_ltp=106.0,
            block_enabled=True,
            market_closed=False,
            selected_contract=atm_contract,
        )
        self.assertEqual(blocked["straddleState"], "DECAYING")
        self.assertTrue(blocked["isBlocked"])
        self.assertFalse(blocked["writerTrapOverride"])

        itm_contract = {"strike": 25600.0, "option_type": "CE", "symbol": "NIFTY 25600 CE", "moneyness": "1-ITM", "key_takeaway": {"label": "BULLISH UNWINDING"}}
        bypassed = evaluate_straddle_decay(
            straddle_history=straddle_hist,
            atm_strike=25650.0,
            ce_ltp=106.0,
            pe_ltp=106.0,
            block_enabled=True,
            market_closed=False,
            selected_contract=itm_contract,
        )
        self.assertEqual(bypassed["straddleState"], "DECAYING")
        self.assertFalse(bypassed["isBlocked"])
        self.assertTrue(bypassed["writerTrapOverride"])
        self.assertIn("writer squeeze", bypassed["reason"])

    def test_backfill_aborts_early_on_consecutive_timeouts(self):
        import time as _time
        from datetime import datetime as _dt
        from unittest.mock import MagicMock, patch

        feed = OiFeedEngine()
        feed.current_atm = 25650.0
        for idx in range(4):
            tok = f"TOK_{idx}"
            feed.token_states[tok] = TokenState(strike=25650.0 + idx * 50.0, option_type="CE", token=tok)

        def slow_candle(payload):
            _time.sleep(0.3)
            return {"data": []}

        mock_api = MagicMock()
        mock_api.getCandleData.side_effect = slow_candle
        feed.smart_api = mock_api
        now_fixed = _dt(2026, 12, 18, 11, 25, 0, tzinfo=IST)

        with patch("app.market_feed.BACKFILL_CALL_TIMEOUT_SECONDS", 0.05), \
             patch("app.market_feed.datetime") as mock_dt:
            mock_dt.now.return_value = now_fixed
            mock_dt.fromisoformat.side_effect = _dt.fromisoformat
            mock_dt.fromtimestamp.side_effect = _dt.fromtimestamp
            feed._backfill_intraday_history_sync()

        # 1 dedicated 6.0s primary spot call + 2 consecutive option timeouts -> remaining 2 tokens skipped
        self.assertEqual(mock_api.getCandleData.call_count, 3)

    def test_schedule_broadcast_exits_silently_on_closed_loop_or_runtime_error(self):
        from unittest.mock import MagicMock, patch

        feed = OiFeedEngine()
        # 1. None loop -> returns without building payload
        with patch.object(feed, "_build_snapshot_payload") as mock_build:
            feed._schedule_broadcast()
            mock_build.assert_not_called()

        # 2. Closed loop -> returns without building payload
        closed_loop = MagicMock()
        closed_loop.is_closed.return_value = True
        feed.websocket_loop = closed_loop
        with patch.object(feed, "_build_snapshot_payload") as mock_build:
            feed._schedule_broadcast()
            mock_build.assert_not_called()

        # 3. Open loop raising RuntimeError during run_coroutine_threadsafe -> silent return (no logger.exception)
        open_loop = MagicMock()
        open_loop.is_closed.return_value = False
        feed.websocket_loop = open_loop

        def _close_and_raise(coro, loop):
            coro.close()
            raise RuntimeError("Event loop is closed")

        with patch.object(feed, "_build_snapshot_payload", return_value={"type": "snapshot"}), \
             patch("app.market_feed.asyncio.run_coroutine_threadsafe", side_effect=_close_and_raise), \
             patch("app.market_feed.logger.exception") as mock_log_exc:
            feed._schedule_broadcast()
            mock_log_exc.assert_not_called()

    def test_evaluate_market_signal_ignores_mismatched_recommended_contract_for_dual_vwap(self):
        t0 = 1_797_650_400.0
        spot_hist = self._make_trending_spot_history(t0, minutes=32, step=5.0)
        rows = [
            {"strike": 25700.0, "optionType": "CE", "ltp": 130.0, "oi": 300_000.0, "volume": 20_000.0, "vwap10m": 120.0, "volumeRatio": 1.4},
            {"strike": 25700.0, "optionType": "PE", "ltp": 130.0, "oi": 300_000.0, "volume": 20_000.0, "vwap10m": 120.0, "volumeRatio": 1.4},
        ]
        stale_pe = {
            "strike": 25750.0,
            "option_type": "PE",
            "symbol": "NIFTY 25750 PE",
            "moneyness": "1-ITM",
        }
        with patch("app.signal_engine.select_best_option_contract", return_value=stale_pe):
            sig = evaluate_market_signal(
                spot_history=spot_hist,
                token_states={},
                atm_strike=25700.0,
                config=SignalEngineConfig(),
                current_time=spot_hist[-1].ts,
                option_rows=rows,
                market_closed=False,
                spot_price=25705.0,
            )

        self.assertEqual(sig.dualVwapConfirmation["effectiveBias"], BIAS_BULLISH)
        self.assertEqual(sig.dualVwapConfirmation["candidateContract"], "NIFTY 25700 CE")

    def test_writer_squeeze_fuel_tracker_cache_and_bonus(self):
        import tempfile
        from pathlib import Path
        from datetime import datetime as _dt

        from unittest.mock import patch

        t_open = _dt.now(tz=IST).replace(hour=9, minute=16, second=0, microsecond=0).timestamp()
        t_live = _dt.now(tz=IST).replace(hour=10, minute=0, second=0, microsecond=0).timestamp()
        # Use wall-aligned timestamps when running outside market hours? Note record_day_open_oi checks time >= 09:15 IST
        ts_open = t_open
        ts_peak = t_open + 1200.0
        ts_unwind = t_open + 2100.0

        ce = TokenState(strike=25650.0, option_type="CE", token="CE_25650")
        ce.add(Snapshot(ts=ts_open, ltp=100.0, oi=1_000_000.0, volume=10_000.0), 3600)
        ce.add(Snapshot(ts=ts_peak, ltp=108.0, oi=1_150_000.0, volume=25_000.0), 3600)  # +15% peak above open
        ce.add(Snapshot(ts=ts_unwind, ltp=130.0, oi=1_100_000.0, volume=45_000.0), 3600)  # -4.35% from peak

        self.assertEqual(ce.day_open_oi, 1_000_000.0)
        self.assertEqual(ce.peak_day_oi, 1_150_000.0)
        self.assertLess(ce.get_delta_oi_15m(900), 0.0)

        with tempfile.TemporaryDirectory() as tmp_dir:
            cache_file = Path(tmp_dir) / "oi_session_cache.json"
            feed1 = OiFeedEngine()
            feed1.token_states["CE_25650"] = ce
            feed1.contract_history_map[(25650.0, "CE")] = ce.history
            with patch("app.market_feed.time.time", return_value=t_live):
                feed1._save_session_cache(cache_file)

                feed2 = OiFeedEngine()
                loaded = feed2._load_session_cache(cache_file)
            self.assertTrue(loaded)
            self.assertEqual(
                feed2.peak_day_oi_map[(25650.0, "CE")][1],
                1_150_000.0,
            )

        # Key Takeaway & +10 Scoring Bonus verification
        ce_row = {
            "strike": 25650.0,
            "optionType": "CE",
            "ltp": 130.0,
            "vwap10m": 118.0,
            "oi": 1_100_000.0,
            "day_open_oi": 1_000_000.0,
            "peak_day_oi": 1_150_000.0,
            "delta_oi_15m": -50_000.0,
            "volume": 45_000.0,
            "volumeRatio": 1.5,
        }
        pe_row = {
            "strike": 25650.0,
            "optionType": "PE",
            "ltp": 90.0,
            "vwap10m": 102.0,
            "oi": 950_000.0,
            "day_open_oi": 900_000.0,
            "peak_day_oi": 960_000.0,
            "delta_oi_15m": 40_000.0,
            "volume": 35_000.0,
            "volumeRatio": 1.1,
        }
        kt = compute_strike_key_takeaway(ce_row, pe_row, market_closed=False)
        self.assertEqual(kt["label"], "SQUEEZE IN PROGRESS")
        self.assertEqual(kt["sentiment"], "BULLISH")
        self.assertTrue(kt["squeeze_active"])

        ce_row["key_takeaway"] = kt
        pe_row["key_takeaway"] = kt

        t0 = 1_797_650_400.0
        spot_hist = self._make_trending_spot_history(t0, minutes=32, step=5.0)
        sig_squeeze = evaluate_market_signal(
            spot_history=spot_hist,
            token_states={},
            atm_strike=25700.0,
            config=SignalEngineConfig(),
            current_time=spot_hist[-1].ts,
            option_rows=[ce_row, pe_row],
            market_closed=False,
            spot_price=25705.0,
        )
        self.assertTrue(sig_squeeze.dualVwapConfirmation["squeezeActive"])
        self.assertEqual(sig_squeeze.dualVwapConfirmation["squeezeBonus"], 10)
        self.assertEqual(sig_squeeze.breakdown["squeezeBonus"], 10.0)

    def test_trade_journal_logging_and_today_filter(self):
        import tempfile
        from pathlib import Path
        from datetime import datetime as _dt
        from app.market_feed import read_today_trade_journal
        from app.signal_engine import MarketSignalResult

        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = Path(tmp_dir) / "trade_journal.csv"
            feed = OiFeedEngine()
            today_dt = _dt.now(tz=IST).replace(hour=11, minute=15, second=0, microsecond=0)
            yesterday_dt = today_dt - __import__("datetime").timedelta(days=1)

            sig = MarketSignalResult(
                direction="BULLISH",
                bias="BULLISH",
                score=85.0,
                confidence=85.0,
                structure5m={},
                impulse3m={},
                execution1m={},
                alignment="STRONG_ALIGNMENT",
                oiFlow={},
                relativeVolume={"ratio": 1.45},
                reason="Test squeeze setup",
                breakdown={},
                dualVwapConfirmation={"status": "PASS", "adx": 24.2, "effectiveBias": "BULLISH"},
                straddleMonitor={"straddleState": "EXPANDING", "isBlocked": False},
                recommendedContract={
                    "strike": 25650.0,
                    "option_type": "CE",
                    "symbol": "NIFTY 25650 CE",
                    "moneyness": "1-ITM",
                    "entry_price": 152.5,
                    "stop_loss": 136.0,
                    "target_1": 177.25,
                    "target_2": 193.75,
                    "rvol": 1.62,
                    "key_takeaway": {"label": "SQUEEZE IN PROGRESS"},
                },
            )

            self.assertTrue(feed._log_trade_journal_row(yesterday_dt.timestamp(), 25680.0, sig, journal_path=csv_path))
            self.assertTrue(feed._log_trade_journal_row(today_dt.timestamp(), 25710.0, sig, journal_path=csv_path))

            journal = read_today_trade_journal(journal_path=csv_path, target_date=today_dt.date().isoformat())
            self.assertEqual(journal["date"], today_dt.date().isoformat())
            self.assertEqual(journal["count"], 1)
            entry = journal["entries"][0]
            self.assertEqual(entry["symbol"], "NIFTY 25650 CE")
            self.assertEqual(entry["moneyness"], "1-ITM")
            self.assertEqual(entry["spot_price"], 25710.0)
            self.assertEqual(entry["adx"], 24.2)
            self.assertEqual(entry["rvol"], 1.62)
            self.assertEqual(entry["straddle_state"], "EXPANDING")
            self.assertEqual(entry["key_takeaway"], "SQUEEZE IN PROGRESS")

    def test_snapshot_journal_requires_score_at_least_75(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import MagicMock
        from app.signal_engine import MarketSignalResult

        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = Path(tmp_dir) / "trade_journal.csv"
            feed = OiFeedEngine()
            feed.current_atm = 25650.0
            feed.current_spot = 25660.0
            ts = datetime(2026, 12, 18, 11, 25, 0, tzinfo=IST).timestamp()
            ce = TokenState(strike=25650.0, option_type="CE", token="CE_1")
            ce.add(Snapshot(ts=ts - 10, ltp=100.0, oi=200_000.0, volume=1000.0), 2400)
            ce.add(Snapshot(ts=ts, ltp=105.0, oi=210_000.0, volume=2000.0), 2400)
            feed.token_states["CE_1"] = ce

            low_score_sig = MarketSignalResult(
                direction="BULLISH",
                bias="BULLISH",
                score=70.0,  # < 75 -> must NOT log
                confidence=70.0,
                structure5m={},
                impulse3m={},
                execution1m={},
                alignment="DEVELOPING_SETUP",
                oiFlow={},
                relativeVolume={"ratio": 1.3},
                reason="Low score",
                breakdown={},
                dualVwapConfirmation={"status": "PASS", "entryCutoffBlocked": False, "adx": 21.0},
                straddleMonitor={"straddleState": "EXPANDING", "isBlocked": False},
                recommendedContract={"strike": 25650.0, "option_type": "CE", "symbol": "NIFTY 25650 CE", "moneyness": "1-ITM", "entry_price": 105.0, "stop_loss": 95.0, "target_1": 120.0, "target_2": 130.0},
            )

            with patch("app.market_feed.TRADE_JOURNAL_PATH", csv_path), \
                 patch("app.market_feed.is_market_live", return_value=True), \
                 patch("app.market_feed.evaluate_market_signal", return_value=low_score_sig):
                feed._build_snapshot_payload()

            self.assertFalse(feed._prev_sniper_ready)
            self.assertFalse(csv_path.exists())

    def test_trade_journal_deduplicates_within_300s(self):
        import tempfile
        from pathlib import Path
        from datetime import datetime as _dt, timedelta as _td
        from app.market_feed import read_today_trade_journal
        from app.signal_engine import MarketSignalResult

        def _make_sig(symbol: str, strike: float, opt_type: str, direction: str) -> MarketSignalResult:
            return MarketSignalResult(
                direction=direction,
                bias=direction,
                score=85.0,
                confidence=85.0,
                structure5m={},
                impulse3m={},
                execution1m={},
                alignment="STRONG_ALIGNMENT",
                oiFlow={},
                relativeVolume={"ratio": 1.4},
                reason="Dedup test",
                breakdown={},
                dualVwapConfirmation={"status": "PASS", "adx": 25.0, "effectiveBias": direction},
                straddleMonitor={"straddleState": "EXPANDING", "isBlocked": False},
                recommendedContract={
                    "strike": strike,
                    "option_type": opt_type,
                    "symbol": symbol,
                    "moneyness": "1-ITM",
                    "entry_price": 150.0,
                    "stop_loss": 135.0,
                    "target_1": 175.0,
                    "target_2": 190.0,
                },
            )

        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = Path(tmp_dir) / "trade_journal.csv"
            feed = OiFeedEngine()
            base_dt = _dt.now(tz=IST).replace(hour=11, minute=0, second=0, microsecond=0)
            sig_a = _make_sig("NIFTY 25650 CE", 25650.0, "CE", "BULLISH")
            sig_strike = _make_sig("NIFTY 25700 CE", 25700.0, "CE", "BULLISH")
            sig_dir = _make_sig("NIFTY 25700 PE", 25700.0, "PE", "BEARISH")

            # Initial log succeeds
            self.assertTrue(feed._log_trade_journal_row(base_dt.timestamp(), 25680.0, sig_a, journal_path=csv_path))
            # Duplicate within 300s is skipped
            self.assertFalse(feed._log_trade_journal_row((base_dt + _td(seconds=120)).timestamp(), 25685.0, sig_a, journal_path=csv_path))
            # Same (symbol, direction) after 300s is logged again
            self.assertTrue(feed._log_trade_journal_row((base_dt + _td(seconds=301)).timestamp(), 25690.0, sig_a, journal_path=csv_path))
            # Strike change within 300s logs immediately
            self.assertTrue(feed._log_trade_journal_row((base_dt + _td(seconds=320)).timestamp(), 25710.0, sig_strike, journal_path=csv_path))
            # Direction change within 300s logs immediately
            self.assertTrue(feed._log_trade_journal_row((base_dt + _td(seconds=340)).timestamp(), 25695.0, sig_dir, journal_path=csv_path))

            journal = read_today_trade_journal(journal_path=csv_path, target_date=base_dt.date().isoformat())
            self.assertEqual(journal["count"], 4)

    def test_trade_journal_persists_quality_score_and_agreement_count(self):
        import csv
        import tempfile
        from pathlib import Path
        from datetime import datetime as _dt
        from app.market_feed import read_today_trade_journal, TRADE_JOURNAL_COLUMNS

        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = Path(tmp_dir) / "trade_journal.csv"
            feed = OiFeedEngine()
            ts = _dt.now(tz=IST).replace(hour=12, minute=20, second=56, microsecond=0).timestamp()

            self.assertIn("quality_score", TRADE_JOURNAL_COLUMNS)
            self.assertIn("agreement_count", TRADE_JOURNAL_COLUMNS)

            logged = feed.record_verified_journal_entry(
                timestamp=ts,
                symbol="NIFTY 25250 CE",
                direction="LONG",
                strike_type="1-ITM",
                entry=140.0,
                sl=125.0,
                t1=165.0,
                t2=185.0,
                adx=22.5,
                rvol=1.4,
                quality_score=87.5,
                agreement_count=7,
                spot_price=25280.0,
                straddle_state="EXPANDING",
                key_takeaway="SQUEEZE IN PROGRESS",
                journal_path=csv_path,
            )
            self.assertTrue(logged)

            with csv_path.open("r", encoding="utf-8", newline="") as handle:
                rows = list(csv.DictReader(handle))
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["quality_score"], "87.5")
            self.assertEqual(rows[0]["agreement_count"], "7")

            journal = read_today_trade_journal(journal_path=csv_path)
            self.assertEqual(journal["count"], 1)
            self.assertEqual(journal["entries"][0]["quality_score"], 87.5)
            self.assertEqual(journal["entries"][0]["agreement_count"], 7)

            # Backward compatibility: legacy CSV without quality_score/agreement_count
            legacy_csv = Path(tmp_dir) / "legacy_journal.csv"
            today_str = _dt.now(tz=IST).date().isoformat()
            legacy_csv.write_text(
                "timestamp_ist,date_ist,spot_price,direction,symbol,moneyness,entry_price,stop_loss,target_1,target_2,adx,rvol,straddle_state,key_takeaway\n"
                f"{today_str}T10:00:00+05:30,{today_str},25100.0,BULLISH,NIFTY 25100 CE,ATM,120.0,105.0,145.0,165.0,20.0,1.2,NEUTRAL,\n",
                encoding="utf-8",
            )
            legacy_journal = read_today_trade_journal(journal_path=legacy_csv, target_date=today_str)
            self.assertEqual(legacy_journal["count"], 1)
            self.assertIsNone(legacy_journal["entries"][0]["quality_score"])
            self.assertIsNone(legacy_journal["entries"][0]["agreement_count"])

    def test_record_verified_journal_entry_same_direction_cooldown(self):
        import tempfile
        from pathlib import Path
        from datetime import datetime as _dt
        from app.market_feed import read_today_trade_journal

        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = Path(tmp_dir) / "trade_journal.csv"
            feed = OiFeedEngine()
            base_ts = _dt.now(tz=IST).replace(hour=12, minute=20, second=56, microsecond=0).timestamp()

            # 1. First CE entry logs
            self.assertTrue(
                feed.record_verified_journal_entry(
                    timestamp=base_ts,
                    symbol="NIFTY 25250 CE",
                    direction="LONG",
                    entry=140.0,
                    quality_score=85.0,
                    agreement_count=7,
                    journal_path=csv_path,
                    direction_cooldown_seconds=90.0,
                )
            )
            self.assertIsNone(feed.last_journal_skip_reason)

            # 2. Adjacent strike same-direction CE 7s later is suppressed with a clear reason
            self.assertFalse(
                feed.record_verified_journal_entry(
                    timestamp=base_ts + 7.0,
                    symbol="NIFTY 25300 CE",
                    direction="CE",
                    entry=118.0,
                    quality_score=86.0,
                    agreement_count=7,
                    journal_path=csv_path,
                    direction_cooldown_seconds=90.0,
                )
            )
            self.assertIsNotNone(feed.last_journal_skip_reason)
            self.assertIn("cooldown", feed.last_journal_skip_reason.lower())
            self.assertIn("BULLISH", feed.last_journal_skip_reason)

            # 3. Opposite-direction PE within the window IS allowed
            self.assertTrue(
                feed.record_verified_journal_entry(
                    timestamp=base_ts + 15.0,
                    symbol="NIFTY 25250 PE",
                    direction="SHORT",
                    entry=130.0,
                    quality_score=88.0,
                    agreement_count=8,
                    journal_path=csv_path,
                    direction_cooldown_seconds=90.0,
                )
            )

            # 4. Same-direction CE AFTER the 90s cooldown window IS allowed
            self.assertTrue(
                feed.record_verified_journal_entry(
                    timestamp=base_ts + 95.0,
                    symbol="NIFTY 25300 CE",
                    direction="LONG",
                    entry=122.0,
                    quality_score=86.0,
                    agreement_count=7,
                    journal_path=csv_path,
                    direction_cooldown_seconds=90.0,
                )
            )

            journal = read_today_trade_journal(journal_path=csv_path)
            self.assertEqual(journal["count"], 3)
            self.assertEqual(
                [e["symbol"] for e in journal["entries"]],
                ["NIFTY 25250 CE", "NIFTY 25250 PE", "NIFTY 25300 CE"],
            )

    def test_trade_journal_migrates_legacy_14_column_header(self):
        import csv
        import tempfile
        from pathlib import Path
        from datetime import datetime as _dt
        from .market_feed import OiFeedEngine, TRADE_JOURNAL_COLUMNS, read_today_trade_journal

        legacy_header = [
            "timestamp_ist",
            "date_ist",
            "spot_price",
            "direction",
            "symbol",
            "moneyness",
            "entry_price",
            "stop_loss",
            "target_1",
            "target_2",
            "adx",
            "rvol",
            "straddle_state",
            "key_takeaway",
        ]
        today_ist = _dt.now(tz=IST).date().isoformat()
        now_dt = _dt.now(tz=IST).replace(microsecond=0)
        legacy_ts = now_dt.isoformat(timespec="seconds")

        with tempfile.TemporaryDirectory() as tmp:
            csv_path = Path(tmp) / "trade_journal.csv"
            with csv_path.open("w", encoding="utf-8", newline="") as fh:
                writer = csv.writer(fh)
                writer.writerow(legacy_header)
                writer.writerow([
                    legacy_ts,
                    today_ist,
                    25300.0,
                    "BULLISH",
                    "NIFTY 25250 CE",
                    "1-ITM",
                    150.0,
                    140.0,
                    165.0,
                    175.0,
                    22.5,
                    1.8,
                    "EXPANDING",
                    "SQUEEZE IN PROGRESS",
                ])

            feed = OiFeedEngine()
            logged, skip_reason = feed.record_verified_journal_entry_with_reason(
                timestamp=now_dt.timestamp() + 120.0,
                symbol="NIFTY 25300 CE",
                direction="BULLISH",
                strike_type="ATM",
                entry=135.0,
                sl=125.0,
                t1=150.0,
                t2=160.0,
                adx=25.0,
                rvol=2.1,
                quality_score=84.5,
                agreement_count=7,
                spot_price=25325.0,
                straddle_state="EXPANDING",
                key_takeaway="PUT SUPPORT",
                journal_path=csv_path,
            )
            self.assertTrue(logged)
            self.assertIsNone(skip_reason)

            with csv_path.open("r", encoding="utf-8", newline="") as fh:
                header = next(csv.reader(fh))
            self.assertEqual(header, TRADE_JOURNAL_COLUMNS)

            journal = read_today_trade_journal(journal_path=csv_path, target_date=today_ist)
            self.assertEqual(journal["count"], 2)

            legacy_entry, new_entry = journal["entries"]
            self.assertIsNone(legacy_entry["quality_score"])
            self.assertIsNone(legacy_entry["agreement_count"])
            self.assertEqual(legacy_entry["straddle_state"], "EXPANDING")
            self.assertEqual(legacy_entry["key_takeaway"], "SQUEEZE IN PROGRESS")

            self.assertEqual(new_entry["quality_score"], 84.5)
            self.assertEqual(new_entry["agreement_count"], 7)
            self.assertEqual(new_entry["straddle_state"], "EXPANDING")
            self.assertEqual(new_entry["key_takeaway"], "PUT SUPPORT")

    def test_hydrate_journal_cooldowns_suppresses_post_restart_duplicate(self):
        import tempfile
        from pathlib import Path
        from datetime import datetime as _dt
        from .market_feed import OiFeedEngine, read_today_trade_journal

        base_dt = _dt.now(tz=IST).replace(microsecond=0)
        base_ts = base_dt.timestamp()
        today_ist = base_dt.date().isoformat()

        with tempfile.TemporaryDirectory() as tmp:
            csv_path = Path(tmp) / "trade_journal.csv"

            # Before restart: log initial BULLISH entry
            feed_before = OiFeedEngine()
            self.assertTrue(
                feed_before.record_verified_journal_entry(
                    timestamp=base_ts,
                    symbol="NIFTY 25250 CE",
                    direction="BULLISH",
                    entry=150.0,
                    quality_score=85.0,
                    agreement_count=7,
                    journal_path=csv_path,
                    direction_cooldown_seconds=90.0,
                )
            )

            # Simulate restart with a brand new engine instance
            feed_after = OiFeedEngine()
            hydrated = feed_after._hydrate_journal_cooldowns(
                journal_path=csv_path,
                target_date=today_ist,
            )
            self.assertEqual(hydrated, 1)

            # Same-direction adjacent strike 20s later must be suppressed
            logged, skip_reason = feed_after.record_verified_journal_entry_with_reason(
                timestamp=base_ts + 20.0,
                symbol="NIFTY 25300 CE",
                direction="BULLISH",
                entry=120.0,
                quality_score=88.0,
                agreement_count=8,
                journal_path=csv_path,
                direction_cooldown_seconds=90.0,
            )
            self.assertFalse(logged)
            self.assertIsNotNone(skip_reason)
            self.assertIn("cooldown", skip_reason.lower())

            journal = read_today_trade_journal(journal_path=csv_path, target_date=today_ist)
            self.assertEqual(journal["count"], 1)

    def test_orb_status_and_pre_breakout_coil(self):
        from datetime import datetime as _dt

        # Build 09:15 - 09:30 IST ORB spots (High=25690, Low=25620)
        d_open = _dt(2026, 12, 19, 9, 15, 0, tzinfo=IST)
        orb_spots = [
            SpotSnapshot(ts=d_open.timestamp() + 60.0, price=25650.0),
            SpotSnapshot(ts=d_open.timestamp() + 300.0, price=25690.0),
            SpotSnapshot(ts=d_open.timestamp() + 600.0, price=25620.0),
            SpotSnapshot(ts=d_open.timestamp() + 900.0, price=25660.0),  # 09:30:00
        ]
        # During 09:25 IST -> FORMING
        forming = evaluate_orb_status(
            orb_spots[:3],
            spot_price=25670.0,
            current_time=_dt(2026, 12, 19, 9, 25, 0, tzinfo=IST).timestamp(),
            market_closed=False,
        )
        self.assertEqual(forming["orbStatus"], "FORMING")
        self.assertEqual(forming["orbHigh"], 25690.0)
        self.assertEqual(forming["orbLow"], 25620.0)

        # At 10:15 IST -> INSIDE_ORB, ABOVE_ORB_HIGH, BELOW_ORB_LOW
        t_1015 = _dt(2026, 12, 19, 10, 15, 0, tzinfo=IST).timestamp()
        inside = evaluate_orb_status(orb_spots, spot_price=25665.0, current_time=t_1015, market_closed=False)
        self.assertEqual(inside["orbStatus"], "INSIDE_ORB")

        above = evaluate_orb_status(orb_spots, spot_price=25695.0, current_time=t_1015, market_closed=False)
        self.assertEqual(above["orbStatus"], "ABOVE_ORB_HIGH")

        below = evaluate_orb_status(orb_spots, spot_price=25615.0, current_time=t_1015, market_closed=False)
        self.assertEqual(below["orbStatus"], "BELOW_ORB_LOW")

        # Tight 15M sideways spot range (< 22 pts) + squeeze_active + non-decaying straddle -> preBreakoutCoil True
        tight_spots = [
            SpotSnapshot(ts=t_1015 - 600.0, price=25660.0),
            SpotSnapshot(ts=t_1015 - 300.0, price=25676.0),
            SpotSnapshot(ts=t_1015, price=25664.0),  # 16 pt range < 22
        ]
        coil_rows = [
            {
                "strike": 25650.0,
                "optionType": "CE",
                "oi": 500_000.0,
                "delta_oi_15m": -40_000.0,
                "key_takeaway": {"label": "SQUEEZE IN PROGRESS", "squeeze_active": True},
            }
        ]
        self.assertTrue(
            evaluate_pre_breakout_coil(
                tight_spots,
                regime="SIDEWAYS",
                option_rows=coil_rows,
                atm_strike=25650.0,
                straddle_monitor={"straddleState": "NEUTRAL", "isBlocked": False},
                current_time=t_1015,
                market_closed=False,
            )
        )
        # Straddle DECAYING -> False
        self.assertFalse(
            evaluate_pre_breakout_coil(
                tight_spots,
                regime="SIDEWAYS",
                option_rows=coil_rows,
                atm_strike=25650.0,
                straddle_monitor={"straddleState": "DECAYING", "isBlocked": True},
                current_time=t_1015,
                market_closed=False,
            )
        )

    def test_backfill_skips_weekends_and_before_0916_ist(self):
        from datetime import datetime as _dt
        from unittest.mock import MagicMock

        feed = OiFeedEngine()
        feed.token_states["T1"] = TokenState(strike=25650.0, option_type="CE", token="T1")
        mock_api = MagicMock()
        feed.smart_api = mock_api

        # Weekend (Saturday 2026-12-19 11:00 IST)
        sat_ist = _dt(2026, 12, 19, 11, 0, 0, tzinfo=IST)
        with patch("app.market_feed.datetime") as mock_dt, \
             patch("app.market_feed.logger.info") as mock_info:
            mock_dt.now.return_value = sat_ist
            feed._backfill_intraday_history_sync()
            mock_api.getCandleData.assert_not_called()
            mock_info.assert_any_call("Skipping intraday backfill: market not yet open today.")

        # Weekday before 09:16 IST (Friday 2026-12-18 09:15:30 IST)
        pre_0916 = _dt(2026, 12, 18, 9, 15, 30, tzinfo=IST)
        with patch("app.market_feed.datetime") as mock_dt, \
             patch("app.market_feed.logger.info") as mock_info:
            mock_dt.now.return_value = pre_0916
            feed._backfill_intraday_history_sync()
            mock_api.getCandleData.assert_not_called()
            mock_info.assert_any_call("Skipping intraday backfill: market not yet open today.")

    def test_p0_rejects_backward_volume_and_out_of_order_ts(self):
        feed = OiFeedEngine()
        state = TokenState(strike=25600.0, option_type="PE", token="T_PE")
        ts = datetime(2026, 12, 21, 11, 20, 0, tzinfo=IST).timestamp()

        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=ts, ltp=75.0, oi=22_000_000.0, volume=350_000_000.0)))
        # Out-of-order timestamp rejected
        self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=ts - 2.0, ltp=74.0, oi=22_000_000.0, volume=350_100_000.0)))
        # Backward volume (< 0.99 * latest) on same IST date rejected
        self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=ts + 1.0, ltp=87.5, oi=17_600_000.0, volume=282_000_000.0)))
        # Valid monotonic tick accepted
        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=ts + 2.0, ltp=76.0, oi=22_050_000.0, volume=350_500_000.0)))
        self.assertEqual(len(state.history), 2)

        # Out-of-order straddle snapshot rejected
        feed._record_straddle_snapshot(ts, 25600.0, 88.0, 78.0)
        feed._record_straddle_snapshot(ts - 1.0, 25600.0, 95.0, 75.0)
        self.assertEqual(len(feed.straddle_history), 1)

    def test_p2_straddle_decay_trend_override(self):
        base_ts = datetime(2026, 12, 21, 11, 15, 0, tzinfo=IST).timestamp()
        # 5 completed 1m bars at 166.5 -> current 164.0 (-1.5% mild decay)
        history = [{"ts": base_ts + i * 60, "atm_strike": 25600.0, "combined_premium": 166.5} for i in range(6)]
        history[-1]["combined_premium"] = 164.0

        # Without trend confirmation -> blocked
        blocked = evaluate_straddle_decay(
            straddle_history=history,
            atm_strike=25600.0,
            ce_ltp=84.0,
            pe_ltp=80.0,
            block_enabled=True,
            market_closed=False,
        )
        self.assertEqual(blocked["straddleState"], "DECAYING")
        self.assertTrue(blocked["isBlocked"])
        self.assertFalse(blocked["trendOverride"])

        # With TRENDING + 5M/15M aligned + ADX > 20 + decay > -5% WITHOUT OI support -> still blocked
        still_blocked = evaluate_straddle_decay(
            straddle_history=history,
            atm_strike=25600.0,
            ce_ltp=84.0,
            pe_ltp=80.0,
            block_enabled=True,
            market_closed=False,
            spot_regime="TRENDING",
            spot_bias_5m="BEARISH",
            spot_bias_15m="BEARISH",
            adx=24.5,
        )
        self.assertEqual(still_blocked["straddleState"], "DECAYING")
        self.assertTrue(still_blocked["isBlocked"])
        self.assertFalse(still_blocked["trendOverride"])

        # With TRENDING + 5M/15M aligned + ADX > 20 + decay > -5% + non-NEUTRAL takeaway -> bypassed
        overridden = evaluate_straddle_decay(
            straddle_history=history,
            atm_strike=25600.0,
            ce_ltp=84.0,
            pe_ltp=80.0,
            block_enabled=True,
            market_closed=False,
            selected_contract={"strike": 25600.0, "option_type": "PE", "key_takeaway": {"label": "CALL RESISTANCE"}},
            spot_regime="TRENDING",
            spot_bias_5m="BEARISH",
            spot_bias_15m="BEARISH",
            adx=24.5,
        )
        self.assertEqual(overridden["straddleState"], "DECAYING")
        self.assertFalse(overridden["isBlocked"])
        self.assertTrue(overridden["trendOverride"])

        # With opposing-side delta_oi_15m < 0 (CE unwinding on BEARISH) -> also bypassed
        overridden_oi = evaluate_straddle_decay(
            straddle_history=history,
            atm_strike=25600.0,
            ce_ltp=84.0,
            pe_ltp=80.0,
            block_enabled=True,
            market_closed=False,
            option_rows=[
                {"strike": 25600.0, "optionType": "CE", "delta_oi_15m": -15000.0, "key_takeaway": {"label": "NEUTRAL"}}
            ],
            spot_regime="TRENDING",
            spot_bias_5m="BEARISH",
            spot_bias_15m="BEARISH",
            adx=24.5,
        )
        self.assertFalse(overridden_oi["isBlocked"])
        self.assertTrue(overridden_oi["trendOverride"])

    def test_dual_vwap_morning_orb_inside_filter(self):
        # 10:15 IST, spot confirmed, option confirmed, INSIDE_ORB without squeeze -> WAITING
        ts_morning = datetime(2026, 12, 22, 10, 15, 0, tzinfo=IST).timestamp()
        opt_rows = [
            {
                "strike": 25600.0,
                "optionType": "CE",
                "ltp": 110.0,
                "vwap10m": 100.0,
                "volumeRatio": 1.35,
                "key_takeaway": {"label": "PUT SUPPORT", "sentiment": "SOFT_BULLISH", "squeeze_active": False},
            }
        ]
        spot_eval_ok = {
            "spotConfirmed": True,
            "spotReason": "Spot ok",
            "effectiveBias": BIAS_BULLISH,
            "ema20": 25600.0,
            "ema20Slope": 1.2,
            "adx": 24.0,
            "regime": "TRENDING",
        }
        blocked = evaluate_dual_vwap_confirmation(
            spot_history=[],
            bias=BIAS_BULLISH,
            option_rows=opt_rows,
            atm_strike=25600.0,
            market_closed=False,
            current_time=ts_morning,
            orb_status="INSIDE_ORB",
            _spot_eval=spot_eval_ok,
        )
        self.assertEqual(blocked["status"], "WAITING")
        self.assertTrue(blocked["orbBlocked"])
        self.assertEqual(blocked["missingLeg"], "ORB")
        self.assertIn("ORB range", blocked["reason"])

        # With squeeze_active == True -> bypasses morning INSIDE_ORB block
        opt_rows_sq = [
            dict(opt_rows[0], key_takeaway={"label": "SQUEEZE IN PROGRESS", "sentiment": "BULLISH", "squeeze_active": True})
        ]
        passed = evaluate_dual_vwap_confirmation(
            spot_history=[],
            bias=BIAS_BULLISH,
            option_rows=opt_rows_sq,
            atm_strike=25600.0,
            market_closed=False,
            current_time=ts_morning,
            orb_status="INSIDE_ORB",
            _spot_eval=spot_eval_ok,
        )
        self.assertEqual(passed["status"], "PASS")
        self.assertFalse(passed["orbBlocked"])

    def test_p3_early_breakout_blocked_against_15m_trend(self):
        from app.signal_engine import (
            SpotTimeframeMetric,
            OiFlowMetric,
            RelativeVolumeMetric,
            determine_alignment_and_direction,
        )
        s15m = SpotTimeframeMetric("BEARISH", -45.0, -0.18, "STRONG", 25.0, 25.0, True)
        s5m = SpotTimeframeMetric("NEUTRAL", 2.0, 0.01, "WEAK", 5.0, 25.0, True)
        i3m = SpotTimeframeMetric("BULLISH", 12.0, 0.05, "STRONG", 20.0, 25.0, True)
        e1m = SpotTimeframeMetric("BULLISH", 6.0, 0.02, "MODERATE", 15.0, 20.0, True)
        oi = OiFlowMetric("NEUTRAL", 0.0, "FLAT", 0.0, "NONE", 0.0, 5.0, 15.0, "flat")
        rv = RelativeVolumeMetric(1.1, "NORMAL", 10.0, 15.0, 100.0, 90.0)

        direction, bias, alignment = determine_alignment_and_direction(
            structure5m=s5m,
            impulse3m=i3m,
            execution1m=e1m,
            oi_flow=oi,
            rvol=rv,
            structure15m=s15m,
        )
        self.assertNotEqual(bias, "BULLISH")
        self.assertEqual(alignment, "NEUTRAL_CHOP")

    def test_step1_early_breakout_label_not_inverted(self):
        from app.signal_engine import (
            SpotTimeframeMetric,
            OiFlowMetric,
            RelativeVolumeMetric,
            determine_alignment_and_direction,
            DIRECTION_BULLISH,
            DIRECTION_EARLY_BULLISH,
            DIRECTION_BEARISH,
            DIRECTION_EARLY_BEARISH,
        )
        s5m = SpotTimeframeMetric("NEUTRAL", 2.0, 0.01, "WEAK", 5.0, 25.0, True)
        s15m_bull = SpotTimeframeMetric("BULLISH", 30.0, 0.12, "STRONG", 25.0, 25.0, True)
        i3m_bull = SpotTimeframeMetric("BULLISH", 12.0, 0.05, "STRONG", 20.0, 25.0, True)
        e1m_bull = SpotTimeframeMetric("BULLISH", 6.0, 0.02, "MODERATE", 15.0, 20.0, True)
        oi_quiet = OiFlowMetric("NEUTRAL", 0.0, "FLAT", 0.0, "NONE", 0.0, 5.0, 15.0, "flat")
        oi_accel = OiFlowMetric("BULLISH", 1.2, "ACCELERATING", 80.0, "HIGH", 0.8, 12.0, 15.0, "accel")
        rv_quiet = RelativeVolumeMetric(1.0, "NORMAL", 9.0, 15.0, 100.0, 100.0)
        rv_active = RelativeVolumeMetric(1.8, "STRONG", 14.2, 15.0, 180.0, 100.0)

        d_active, b_active, a_active = determine_alignment_and_direction(
            structure5m=s5m, impulse3m=i3m_bull, execution1m=e1m_bull,
            oi_flow=oi_accel, rvol=rv_active, structure15m=s15m_bull,
        )
        self.assertEqual((d_active, b_active, a_active), (DIRECTION_BULLISH, "BULLISH", "EARLY_BREAKOUT"))

        d_quiet, b_quiet, a_quiet = determine_alignment_and_direction(
            structure5m=s5m, impulse3m=i3m_bull, execution1m=e1m_bull,
            oi_flow=oi_quiet, rvol=rv_quiet, structure15m=s15m_bull,
        )
        self.assertEqual((d_quiet, b_quiet, a_quiet), (DIRECTION_EARLY_BULLISH, "BULLISH", "EARLY_BREAKOUT"))

        s15m_bear = SpotTimeframeMetric("BEARISH", -30.0, -0.12, "STRONG", 25.0, 25.0, True)
        i3m_bear = SpotTimeframeMetric("BEARISH", -12.0, -0.05, "STRONG", 20.0, 25.0, True)
        e1m_bear = SpotTimeframeMetric("BEARISH", -6.0, -0.02, "MODERATE", 15.0, 20.0, True)

        db_active, _, ab_active = determine_alignment_and_direction(
            structure5m=s5m, impulse3m=i3m_bear, execution1m=e1m_bear,
            oi_flow=oi_quiet, rvol=rv_active, structure15m=s15m_bear,
        )
        self.assertEqual((db_active, ab_active), (DIRECTION_BEARISH, "EARLY_BREAKOUT"))

        db_quiet, _, ab_quiet = determine_alignment_and_direction(
            structure5m=s5m, impulse3m=i3m_bear, execution1m=e1m_bear,
            oi_flow=oi_quiet, rvol=rv_quiet, structure15m=s15m_bear,
        )
        self.assertEqual((db_quiet, ab_quiet), (DIRECTION_EARLY_BEARISH, "EARLY_BREAKOUT"))

    def test_step1_persistent_backward_volume_clamps_without_wiping_history(self):
        feed = OiFeedEngine()
        state = TokenState(strike=25600.0, option_type="CE", token="T_CE")
        base_ts = datetime(2026, 12, 21, 11, 0, 0, tzinfo=IST).timestamp()

        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts, ltp=100.0, oi=1_000_000.0, volume=500_000.0), source="ws"))
        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 1.0, ltp=101.0, oi=1_001_000.0, volume=501_000.0), source="ws"))
        # First backward tick starts drop timer and is ignored
        self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 2.0, ltp=102.0, oi=1_002_000.0, volume=400_000.0), source="ws"))
        self.assertEqual(len(state.history), 2)
        # Simulate >=30s of persistent backward volume: clamps volume, keeps history intact
        state.first_drop_ts -= 31.0
        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 35.0, ltp=103.0, oi=1_003_000.0, volume=400_000.0), source="ws"))
        self.assertEqual(len(state.history), 3)
        self.assertEqual(state.history[-1].volume, 501_000.0)
        self.assertEqual(state.history[-1].ltp, 103.0)

        # New trading day clears prior-day history
        next_day_ts = datetime(2026, 12, 22, 9, 15, 5, tzinfo=IST).timestamp()
        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=next_day_ts, ltp=110.0, oi=900_000.0, volume=10_000.0), source="ws"))
        self.assertEqual(len(state.history), 1)
        self.assertEqual(state.history[-1].volume, 10_000.0)

    def test_step1_rest_backward_volume_reanchors_after_three_polls(self):
        feed = OiFeedEngine()
        state = TokenState(strike=25600.0, option_type="CE", token="T_CE")
        base_ts = datetime(2026, 12, 21, 11, 0, 0, tzinfo=IST).timestamp()

        # Seed inflated latest volume (e.g., from stale oi_session_cache.json) via REST
        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts, ltp=100.0, oi=1_000_000.0, volume=500_000.0), source="rest"))

        with self.assertLogs("oi_app.feed", level="WARNING") as cm:
            # First two backward REST polls are dropped without WARNING
            self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 5.0, ltp=101.0, oi=1_005_000.0, volume=100_000.0), source="rest"))
            self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 10.0, ltp=102.0, oi=1_010_000.0, volume=101_000.0), source="rest"))
            # Non-monotonic drop resets consecutive counter
            self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 15.0, ltp=102.5, oi=1_012_000.0, volume=99_000.0), source="rest"))
            self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 20.0, ltp=103.0, oi=1_015_000.0, volume=99_000.0), source="rest"))
            # Third consecutive non-decreasing REST poll re-anchors latest volume and logs one WARNING
            self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 25.0, ltp=104.0, oi=1_020_000.0, volume=100_000.0), source="rest"))

        reanchor_warnings = [msg for msg in cm.output if "Re-anchoring backward REST volume" in msg]
        self.assertEqual(len(reanchor_warnings), 1)
        self.assertEqual(len(cm.output), 1)
        self.assertEqual(state.history[-1].volume, 100_000.0)
        self.assertEqual(state.history[-1].ltp, 104.0)
        self.assertEqual(state.rest_backward_vol_count, 0)
        self.assertIsNone(state.rest_backward_last_vol)

        # Subsequent REST snapshot is accepted normally
        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 30.0, ltp=105.0, oi=1_025_000.0, volume=102_000.0), source="rest"))
        self.assertEqual(state.history[-1].volume, 102_000.0)

    def test_step1_ws_backward_volume_still_clamps_against_rest_and_preserves_rest_counter(self):
        feed = OiFeedEngine()
        state = TokenState(strike=25600.0, option_type="CE", token="T_CE")
        base_ts = datetime(2026, 12, 21, 11, 0, 0, tzinfo=IST).timestamp()

        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts, ltp=100.0, oi=1_000_000.0, volume=500_000.0), source="rest"))
        self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 5.0, ltp=101.0, oi=1_001_000.0, volume=120_000.0), source="rest"))
        self.assertEqual(state.rest_backward_vol_count, 1)

        # Interleaved stale WS tick clamps to REST latest and keeps REST counter intact
        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 6.0, ltp=101.5, oi=1_002_000.0, volume=110_000.0), source="ws"))
        self.assertEqual(state.history[-1].volume, 500_000.0)
        self.assertEqual(state.last_volume_source, "rest")
        self.assertEqual(state.rest_backward_vol_count, 1)

        # Next two REST polls complete the 3-poll re-anchor
        self.assertFalse(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 10.0, ltp=102.0, oi=1_003_000.0, volume=121_000.0), source="rest"))
        self.assertTrue(feed._record_option_snapshot(state, Snapshot(ts=base_ts + 15.0, ltp=103.0, oi=1_004_000.0, volume=122_000.0), source="rest"))
        self.assertEqual(state.history[-1].volume, 122_000.0)

    def test_step1_parse_iso_ts_ist_attaches_ist_to_naive(self):
        from app.market_feed import _parse_iso_ts_ist
        expected = datetime(2026, 12, 21, 9, 15, 0, tzinfo=IST).timestamp()
        self.assertEqual(_parse_iso_ts_ist("2026-12-21T09:15:00"), expected)
        self.assertEqual(_parse_iso_ts_ist("2026-12-21T09:15:00+05:30"), expected)
        self.assertEqual(_parse_iso_ts_ist("2026-12-21T03:45:00+00:00"), expected)

    def test_step1_market_session_weekend_guard(self):
        from app.market_session import MarketSession, get_market_session
        # Saturday & Sunday during normal market windows -> CLOSED
        self.assertEqual(get_market_session(datetime(2026, 12, 19, 9, 5, 0, tzinfo=IST)), MarketSession.CLOSED)
        self.assertEqual(get_market_session(datetime(2026, 12, 19, 11, 0, 0, tzinfo=IST)), MarketSession.CLOSED)
        self.assertEqual(get_market_session(datetime(2026, 12, 20, 15, 45, 0, tzinfo=IST)), MarketSession.CLOSED)
        # Monday during market hours -> LIVE
        self.assertEqual(get_market_session(datetime(2026, 12, 21, 10, 30, 0, tzinfo=IST)), MarketSession.LIVE)

    def test_writer_squeeze_leg_respects_new_floors(self):
        from app.signal_engine import (
            SQUEEZE_MIN_15M_UNWIND_PCT,
            SQUEEZE_MIN_VWAP_BUFFER_PCT,
            _check_writer_squeeze_leg,
        )

        # Base valid row: +20% peak build above day open, 10% unwound from peak
        base_row = {
            "day_open_oi": 100_000.0,
            "peak_day_oi": 120_000.0,
            "oi": 108_000.0,
            "delta_oi_15m": -600.0,  # > 0.5% of 108_000 (= 540)
            "ltp": 100.50,           # >= 100.0 * (1 + 0.005)
            "vwap10m": 100.0,
        }
        self.assertEqual(SQUEEZE_MIN_15M_UNWIND_PCT, 0.005)
        self.assertEqual(SQUEEZE_MIN_VWAP_BUFFER_PCT, 0.005)
        active, added, unwound = _check_writer_squeeze_leg(base_row)
        self.assertTrue(active)
        self.assertAlmostEqual(added, 0.20, places=4)
        self.assertAlmostEqual(unwound, 0.10, places=4)

        # 15M unwind right at -0.5% floor is suppressed (strict < required)
        at_unwind_floor = dict(base_row, delta_oi_15m=-540.0)
        self.assertFalse(_check_writer_squeeze_leg(at_unwind_floor)[0])

        # LTP just below VWAP * (1 + 0.5%) is suppressed
        below_vwap_buffer = dict(base_row, ltp=100.49)
        self.assertFalse(_check_writer_squeeze_leg(below_vwap_buffer)[0])

        # None / NaN / zero VWAP / negative OI are safely rejected
        for bad in (
            dict(base_row, day_open_oi=0.0),
            dict(base_row, peak_day_oi=0.0),
            dict(base_row, oi=-1.0),
            dict(base_row, vwap10m=0.0),
            dict(base_row, ltp=float("nan")),
            dict(base_row, delta_oi_15m=None),
        ):
            self.assertFalse(_check_writer_squeeze_leg(bad)[0])

    def test_parse_iso_ts_ist_handles_malformed_values(self):
        from app.market_feed import _parse_iso_ts_ist
        self.assertEqual(_parse_iso_ts_ist(None), 0.0)
        self.assertEqual(_parse_iso_ts_ist(""), 0.0)
        self.assertEqual(_parse_iso_ts_ist("   "), 0.0)
        self.assertEqual(_parse_iso_ts_ist("corrupt-timestamp"), 0.0)

    def test_trade_journal_disk_seed_dedup_and_corrupt_trailing_row(self):
        import csv
        import tempfile
        from datetime import datetime as _dt, timedelta as _td
        from pathlib import Path
        from app.market_feed import TRADE_JOURNAL_COLUMNS, read_today_trade_journal
        from app.signal_engine import MarketSignalResult

        def _make_sig(symbol: str = "NIFTY 25650 CE", direction: str = "BULLISH") -> MarketSignalResult:
            return MarketSignalResult(
                direction=direction,
                bias=direction,
                score=85.0,
                confidence=90.0,
                structure5m={},
                impulse3m={},
                execution1m={},
                alignment="STRONG_ALIGNMENT",
                oiFlow={},
                relativeVolume={"ratio": 1.4},
                reason="Test",
                breakdown={},
                dualVwapConfirmation={"status": "PASS", "adx": 25.0, "effectiveBias": direction},
                straddleMonitor={"straddleState": "EXPANDING", "isBlocked": False},
                recommendedContract={
                    "strike": 25650.0,
                    "option_type": "CE",
                    "symbol": symbol,
                    "moneyness": "1-ITM",
                    "entry_price": 150.0,
                    "stop_loss": 135.0,
                    "target_1": 175.0,
                    "target_2": 190.0,
                },
            )

        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = Path(tmp_dir) / "trade_journal.csv"
            base_dt = _dt.now(tz=IST).replace(hour=11, minute=0, second=0, microsecond=0)
            sig = _make_sig()

            # Write initial entry with engine instance 1
            feed1 = OiFeedEngine()
            logged1, _ = feed1._log_trade_journal_row_with_reason(
                base_dt.timestamp(), 25680.0, sig, journal_path=csv_path
            )
            self.assertTrue(logged1)

            # Simulate restart with fresh engine (empty _last_logged_signal_key)
            feed2 = OiFeedEngine()
            logged2, reason2 = feed2._log_trade_journal_row_with_reason(
                (base_dt + _td(seconds=120)).timestamp(), 25685.0, sig, journal_path=csv_path
            )
            self.assertFalse(logged2)
            self.assertIn("seeded from disk", reason2 or "")

            # Append a corrupt trailing row with invalid timestamp_ist
            with csv_path.open("a", encoding="utf-8", newline="") as handle:
                writer = csv.DictWriter(handle, fieldnames=TRADE_JOURNAL_COLUMNS)
                writer.writerow(
                    {
                        "timestamp_ist": "corrupt-ts",
                        "date_ist": base_dt.date().isoformat(),
                        "symbol": "NIFTY 25650 CE",
                        "direction": "BULLISH",
                    }
                )

            # Fresh engine must survive the corrupt row and still append cleanly
            feed3 = OiFeedEngine()
            logged3, _ = feed3._log_trade_journal_row_with_reason(
                (base_dt + _td(seconds=180)).timestamp(), 25690.0, sig, journal_path=csv_path
            )
            self.assertTrue(logged3)
            journal = read_today_trade_journal(journal_path=csv_path, target_date=base_dt.date().isoformat())
            self.assertEqual(journal["count"], 3)

    def test_daily_ist_file_handler_rollover_preserves_stream_on_permission_error(self):
        import logging
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        from app.main import _DailyIstFileHandler

        with tempfile.TemporaryDirectory() as tmp_dir:
            logs_root = Path(tmp_dir)
            day1_dt = datetime(2026, 12, 31, 23, 59, 55, tzinfo=IST)
            day2_dt = datetime(2027, 1, 1, 0, 0, 5, tzinfo=IST)

            with patch("app.main.datetime") as mock_dt:
                mock_dt.now.return_value = day1_dt
                handler = _DailyIstFileHandler(logs_root, "app.log", encoding="utf-8")
                try:
                    handler.setFormatter(logging.Formatter("%(message)s"))
                    old_stream = handler.stream
                    old_filename = handler.baseFilename

                    # Roll over to day 2 but fail _open() with PermissionError
                    mock_dt.now.return_value = day2_dt
                    record = logging.LogRecord(
                        name="oi_app.test",
                        level=logging.WARNING,
                        pathname=__file__,
                        lineno=1,
                        msg="rollover test",
                        args=(),
                        exc_info=None,
                    )
                    with patch.object(handler, "_open", side_effect=PermissionError("locked")), \
                         patch.object(handler, "handleError") as mock_handle_error:
                        handler.emit(record)
                        mock_handle_error.assert_called_once_with(record)

                    # Old stream, filename, and date remain intact for retry
                    self.assertIs(handler.stream, old_stream)
                    self.assertFalse(handler.stream.closed)
                    self.assertEqual(handler.baseFilename, old_filename)
                    self.assertEqual(handler._current_date, "2026-12-31")

                    # Subsequent rollover once PermissionError clears succeeds
                    handler.emit(record)
                    self.assertEqual(handler._current_date, "2027-01-01")
                    self.assertTrue(old_stream.closed)
                    self.assertIn("2027-01-01", handler.baseFilename)
                finally:
                    handler.close()

    def test_mid_session_backfill_replaces_provisional_day_open_oi(self):
        import asyncio
        from types import SimpleNamespace

        feed = OiFeedEngine()
        feed.current_atm = 25300.0
        feed.current_spot = 25275.5

        # Pre-existing strike already has a valid 09:15 IST baseline
        existing = TokenState(strike=25300.0, option_type="CE", token="25300_CE")
        ts_open = datetime(2026, 12, 17, 9, 15, 50, tzinfo=IST).timestamp()
        feed._record_option_snapshot(
            existing,
            Snapshot(ts=ts_open, ltp=140.0, oi=6_459_050.0, volume=10_000.0),
        )
        feed.token_states["25300_CE"] = existing

        # New strike enters mid-session without day_open_oi_map entry
        new_state = TokenState(strike=25400.0, option_type="CE", token="25400_CE")
        feed.token_states["25400_CE"] = new_state

        # Live mid-session tick arrives first and locks a provisional baseline
        ts_mid = datetime(2026, 12, 17, 11, 30, 10, tzinfo=IST).timestamp()
        feed._record_option_snapshot(
            new_state,
            Snapshot(ts=ts_mid, ltp=82.0, oi=10_023_065.0, volume=200_000.0),
        )
        # Subsequent unwind drops below provisional open OI (sign flip)
        ts_now = datetime(2026, 12, 17, 13, 0, 10, tzinfo=IST).timestamp()
        feed._record_option_snapshot(
            new_state,
            Snapshot(ts=ts_now, ltp=75.0, oi=8_540_000.0, volume=320_000.0),
        )
        self.assertEqual(new_state.day_open_oi, 10_023_065.0)
        self.assertEqual(new_state.get_day_delta_oi(), -1_483_065.0)

        called_tokens = []

        def fake_get_candle_data(params):
            called_tokens.append((params.get("exchange"), str(params.get("symboltoken"))))
            return {
                "data": [
                    ["2026-12-17T09:15:00+05:30", 90.0, 92.0, 88.0, 91.0, 100],
                    ["2026-12-17T10:00:00+05:30", 95.0, 97.0, 94.0, 96.0, 120],
                    ["2026-12-17T12:55:00+05:30", 76.0, 77.0, 74.0, 75.0, 80],
                ]
            }

        def fake_get_oi_data(params):
            return {
                "data": [
                    {"time": "2026-12-17T09:15:00+05:30", "oi": 6_920_000},
                    {"time": "2026-12-17T10:00:00+05:30", "oi": 13_604_305},
                    {"time": "2026-12-17T12:55:00+05:30", "oi": 8_540_000},
                ]
            }

        feed.smart_api = SimpleNamespace(
            getCandleData=fake_get_candle_data,
            getOIData=fake_get_oi_data,
        )

        mock_now = datetime(2026, 12, 17, 13, 1, 0, tzinfo=IST)
        with patch("app.market_feed.datetime") as mock_dt, \
             patch("app.market_feed.BACKFILL_CALL_DELAY_SECONDS", 0.0):
            mock_dt.now.return_value = mock_now
            mock_dt.fromtimestamp.side_effect = datetime.fromtimestamp
            mock_dt.fromisoformat.side_effect = datetime.fromisoformat
            mock_dt.strptime.side_effect = datetime.strptime
            feed._backfill_intraday_history_sync(target_tokens={"25400_CE"})

        # Only the targeted option token was queried (no spot, no already-tracked strike)
        self.assertEqual(called_tokens, [("NFO", "25400_CE")])
        # True 09:15 IST baseline replaced the mid-session provisional value
        self.assertEqual(new_state.day_open_oi, 6_920_000.0)
        self.assertEqual(new_state.peak_day_oi, 13_604_305.0)
        self.assertEqual(
            feed.day_open_oi_map[(25400.0, "CE")],
            ("2026-12-17", 6_920_000.0),
        )
        # Day ΔOI sign flipped from -1,483,065 to +1,620,000
        self.assertEqual(new_state.get_day_delta_oi(), 1_620_000.0)

        # Verify _recompute_strikes mid-session queues only new tokens missing day_open_oi
        # and deduplicates in-flight tokens
        feed2 = OiFeedEngine()
        feed2.current_atm = 25200.0
        feed2.current_spot = 25275.5
        feed2.smart_api = SimpleNamespace(getCandleData=fake_get_candle_data, getOIData=fake_get_oi_data)
        feed2.strikes_map = {
            25250.0: {"CE": {"token": "CE_25250"}, "PE": {"token": "PE_25250"}},
            25300.0: {"CE": {"token": "CE_25300"}, "PE": {"token": "PE_25300"}},
            25350.0: {"CE": {"token": "CE_25350"}, "PE": {"token": "PE_25350"}},
            25400.0: {"CE": {"token": "CE_25400"}, "PE": {"token": "PE_25400"}},
        }
        # Mark 25300 CE as already having a cached day_open_oi
        feed2.day_open_oi_map[(25300.0, "CE")] = ("2026-12-17", 6_459_050.0)
        scheduled = []

        def fake_schedule(tokens, loop=None):
            scheduled.append(list(tokens))
            return None

        async def run_recompute():
            with patch.object(feed2, "_schedule_token_backfill", side_effect=fake_schedule):
                await feed2._recompute_strikes(force=True)

        asyncio.run(run_recompute())
        self.assertEqual(len(scheduled), 1)
        self.assertNotIn("CE_25300", scheduled[0])
        self.assertIn("CE_25400", scheduled[0])
        self.assertIn("PE_25400", scheduled[0])

        # Verify in-flight guard blocks duplicate task scheduling for same token
        async def run_dedup():
            feed2._backfill_in_flight_tokens.add("CE_25400")
            with patch.object(feed2, "_backfill_intraday_history_sync") as mock_bf, \
                 patch.object(feed2, "_save_session_cache"):
                t = feed2._schedule_token_backfill(["CE_25400"])
                self.assertIsNone(t)
                mock_bf.assert_not_called()

        asyncio.run(run_dedup())

    def test_startup_backfill_preserves_cache_restored_day_open_oi(self):
        from types import SimpleNamespace

        feed = OiFeedEngine()
        feed.current_atm = 25200.0
        feed.current_spot = 25210.0

        # Simulate a cache-restored strike: day_open_oi is set, day_open_oi_ts is None, history is empty
        cached_state = TokenState(
            strike=25200.0,
            option_type="CE",
            token="25200_CE",
            day_open_date="2026-12-17",
            day_open_oi=6_281_600.0,
            day_open_oi_ts=None,
            peak_day_oi=6_281_600.0,
        )
        feed.token_states["25200_CE"] = cached_state
        feed.day_open_oi_map[(25200.0, "CE")] = ("2026-12-17", 6_281_600.0)

        feed.smart_api = SimpleNamespace(
            getCandleData=lambda params: {
                "data": [
                    ["2026-12-17T09:15:00+05:30", 120.0, 125.0, 118.0, 122.0, 50],
                ]
            },
            getOIData=lambda params: {
                "data": [
                    {"time": "2026-12-17T09:15:00+05:30", "oi": 7_513_935},
                ]
            },
        )

        mock_now = datetime(2026, 12, 17, 13, 1, 0, tzinfo=IST)
        with patch("app.market_feed.datetime") as mock_dt, \
             patch("app.market_feed.BACKFILL_CALL_DELAY_SECONDS", 0.0):
            mock_dt.now.return_value = mock_now
            mock_dt.fromtimestamp.side_effect = datetime.fromtimestamp
            mock_dt.fromisoformat.side_effect = datetime.fromisoformat
            mock_dt.strptime.side_effect = datetime.strptime
            # Startup backfill (targeted_only=False)
            feed._backfill_intraday_history_sync(target_tokens=None)

        # Cache-restored baseline must remain untouched
        self.assertEqual(cached_state.day_open_oi, 6_281_600.0)
        self.assertIsNone(cached_state.day_open_oi_ts)
        self.assertEqual(
            feed.day_open_oi_map[(25200.0, "CE")],
            ("2026-12-17", 6_281_600.0),
        )
        # Even targeted backfill must not overwrite a baseline with day_open_oi_ts=None
        ts_open = datetime(2026, 12, 17, 9, 15, 50, tzinfo=IST).timestamp()
        self.assertFalse(
            cached_state.record_day_open_oi(
                Snapshot(ts=ts_open, ltp=122.0, oi=7_513_935.0, volume=1000.0),
                allow_earlier_overwrite=True,
            )
        )
        self.assertEqual(cached_state.day_open_oi, 6_281_600.0)


if __name__ == "__main__":
    unittest.main()
