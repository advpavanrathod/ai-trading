import asyncio
import time
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from .market_feed import OiFeedEngine, Snapshot, TokenState


class PollOnceWsSeedTests(unittest.TestCase):
    def test_global_ws_fresh_seeds_empty_and_refreshes_non_ws_tokens_only(self):
        now = time.time()
        engine = OiFeedEngine()

        # Global WS feed is fresh (< 10s) and spot is fresh (< 5s).
        engine.last_ws_option_tick_ts = now - 0.5
        engine.last_spot_tick_ts = now - 0.5
        engine.current_spot = 25450.0

        # 1) Empty newly-added strike token (e.g. 25600 CE) -> must be seeded
        empty_state = TokenState(strike=25600.0, option_type="CE", token="TOK_EMPTY")

        # 2) Token with prior REST history but NO WS tick yet -> must keep refreshing
        no_ws_state = TokenState(strike=25600.0, option_type="PE", token="TOK_NO_WS")
        no_ws_state.history.append(Snapshot(ts=now - 5.0, ltp=100.0, oi=1000.0, volume=500.0))

        # 3) Token that HAS received its own WS tick (even > 2.5s ago) -> must be skipped when global WS is fresh
        ws_state = TokenState(strike=25450.0, option_type="CE", token="TOK_WS")
        ws_state.history.append(Snapshot(ts=now - 4.0, ltp=200.0, oi=2000.0, volume=1000.0))
        ws_state.last_ws_tick_ts = now - 4.0

        engine.token_states = {
            "TOK_EMPTY": empty_state,
            "TOK_NO_WS": no_ws_state,
            "TOK_WS": ws_state,
        }

        smart_api = MagicMock()
        smart_api.getMarketData.return_value = {
            "status": True,
            "data": {
                "fetched": [
                    {
                        "symbolToken": "TOK_EMPTY",
                        "ltp": 55.25,
                        "opnInterest": 12345.0,
                        "tradeVolume": 678.0,
                    },
                    {
                        "symbolToken": "TOK_NO_WS",
                        "ltp": 105.50,
                        "opnInterest": 1100.0,
                        "tradeVolume": 600.0,
                    },
                    {
                        "symbolToken": "TOK_WS",
                        "ltp": 190.00,
                        "opnInterest": 2200.0,
                        "tradeVolume": 1200.0,
                    },
                ]
            },
        }
        engine.smart_api = smart_api

        with patch("app.market_feed.manager.broadcast", new_callable=AsyncMock) as mock_broadcast:
            asyncio.run(engine._poll_once())

        # Empty token was seeded from REST
        self.assertEqual(len(empty_state.history), 1)
        self.assertEqual(empty_state.history[-1].ltp, 55.25)
        self.assertEqual(empty_state.history[-1].oi, 12345.0)
        self.assertEqual(empty_state.history[-1].volume, 678.0)

        # Token with no WS tick was refreshed from REST
        self.assertEqual(len(no_ws_state.history), 2)
        self.assertEqual(no_ws_state.history[-1].ltp, 105.50)

        # Token with its own WS tick was skipped
        self.assertEqual(len(ws_state.history), 1)
        self.assertEqual(ws_state.history[-1].ltp, 200.0)

        mock_broadcast.assert_awaited_once()

    def test_silent_ws_token_over_10s_refreshes_from_rest(self):
        now = time.time()
        engine = OiFeedEngine()

        # Global WS feed is fresh (< 10s) and spot is fresh (< 5s).
        engine.last_ws_option_tick_ts = now - 0.5
        engine.last_spot_tick_ts = now - 0.5
        engine.current_spot = 25450.0

        # Token whose own WS tick went silent (> 10s ago) -> must refresh from REST
        silent_state = TokenState(strike=25450.0, option_type="CE", token="TOK_SILENT")
        silent_state.history.append(Snapshot(ts=now - 12.0, ltp=150.0, oi=1500.0, volume=800.0))
        silent_state.last_ws_tick_ts = now - 12.0

        # Token whose own WS tick is recent (< 10s ago) -> must stay skipped
        active_state = TokenState(strike=25450.0, option_type="PE", token="TOK_ACTIVE")
        active_state.history.append(Snapshot(ts=now - 4.0, ltp=180.0, oi=1800.0, volume=900.0))
        active_state.last_ws_tick_ts = now - 4.0

        engine.token_states = {
            "TOK_SILENT": silent_state,
            "TOK_ACTIVE": active_state,
        }

        smart_api = MagicMock()
        smart_api.getMarketData.return_value = {
            "status": True,
            "data": {
                "fetched": [
                    {
                        "symbolToken": "TOK_SILENT",
                        "ltp": 162.50,
                        "opnInterest": 1600.0,
                        "tradeVolume": 850.0,
                    },
                    {
                        "symbolToken": "TOK_ACTIVE",
                        "ltp": 170.00,
                        "opnInterest": 1850.0,
                        "tradeVolume": 950.0,
                    },
                ]
            },
        }
        engine.smart_api = smart_api

        with patch("app.market_feed.manager.broadcast", new_callable=AsyncMock):
            asyncio.run(engine._poll_once())

        self.assertEqual(len(silent_state.history), 2)
        self.assertEqual(silent_state.history[-1].ltp, 162.50)

        self.assertEqual(len(active_state.history), 1)
        self.assertEqual(active_state.history[-1].ltp, 180.0)


if __name__ == "__main__":
    unittest.main()
