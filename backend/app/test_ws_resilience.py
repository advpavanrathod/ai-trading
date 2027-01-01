import asyncio
import time
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from .market_feed import OiFeedEngine
from .websocket_manager import ConnectionManager


class WsResilienceTests(unittest.TestCase):
    def _run_one_feed_iteration(self, engine: OiFeedEngine) -> None:
        async def stop_after_poll():
            engine._stop.set()

        with (
            patch("app.market_feed.is_market_closed", return_value=False),
            patch.object(engine, "_recompute_strikes", new_callable=AsyncMock),
            patch.object(engine, "_poll_once", side_effect=stop_after_poll),
            patch.object(engine, "_save_session_cache"),
        ):
            asyncio.run(engine._run())

    def test_ensure_login_closes_old_socket_and_starts_new_one(self):
        engine = OiFeedEngine()
        old_ws = MagicMock()
        engine.websocket = old_ws
        engine.websocket_connected = True

        fake_api = MagicMock(access_token="FAKE_ACCESS", feed_token="FAKE_FEED")
        new_ws = MagicMock()

        with (
            patch("app.market_feed.login", return_value=fake_api),
            patch("app.market_feed.SmartWebSocketV2", return_value=new_ws),
            patch.object(engine, "_start_websocket", new_callable=AsyncMock) as mock_start,
        ):
            asyncio.run(engine._ensure_login())

        old_ws.close_connection.assert_called_once()
        self.assertIs(engine.websocket, new_ws)
        self.assertFalse(engine.websocket_connected)
        self.assertEqual(new_ws.on_data, engine._handle_websocket_data)
        self.assertEqual(new_ws.on_open, engine._on_websocket_open)
        self.assertEqual(new_ws.on_error, engine._on_websocket_error)
        self.assertEqual(new_ws.on_close, engine._on_websocket_close)
        mock_start.assert_awaited_once()

    def test_recreate_websocket_resets_input_request_dict(self):
        engine = OiFeedEngine()
        engine.smart_api = MagicMock(access_token="FAKE_ACCESS", feed_token="FAKE_FEED")
        new_ws = MagicMock()
        new_ws.input_request_dict = {3: {2: ["12345"]}}

        with patch("app.market_feed.SmartWebSocketV2", return_value=new_ws):
            ok = engine._recreate_websocket()

        self.assertTrue(ok)
        self.assertEqual(new_ws.input_request_dict, {})

    def test_silent_feed_watchdog_respects_grace_and_fresh_pong(self):
        engine = OiFeedEngine()
        engine.last_login_ts = time.time()
        engine.websocket_connected = True
        engine.websocket = MagicMock(last_pong_timestamp=None)
        now_mono = time.monotonic()

        # Inside 20s grace after open -> should NOT reconnect.
        engine._last_ws_open_mono = now_mono - 10.0
        with patch.object(engine, "_recreate_websocket", return_value=True) as mock_recreate:
            self._run_one_feed_iteration(engine)
        mock_recreate.assert_not_called()
        self.assertTrue(engine.websocket_connected)

        # Past grace, no fresh ticks, BUT pong is fresh -> should NOT reconnect.
        engine._stop.clear()
        engine._last_ws_open_mono = now_mono - 30.0
        engine._last_fresh_ws_mono = now_mono - 30.0
        engine.websocket.last_pong_timestamp = time.time() - 5.0
        with patch.object(engine, "_recreate_websocket", return_value=True) as mock_recreate:
            self._run_one_feed_iteration(engine)
        mock_recreate.assert_not_called()
        self.assertTrue(engine.websocket_connected)

    def test_silent_feed_watchdog_triggers_reconnect_and_caps_backoff(self):
        engine = OiFeedEngine()
        engine.last_login_ts = time.time()
        engine.websocket_connected = True
        engine.websocket = MagicMock(last_pong_timestamp=time.time() - 25.0)
        now_mono = time.monotonic()
        engine._last_ws_open_mono = now_mono - 30.0
        engine._last_fresh_ws_mono = now_mono - 25.0

        with (
            patch.object(engine, "_recreate_websocket", return_value=True) as mock_recreate,
            patch.object(engine, "_start_websocket", new_callable=AsyncMock) as mock_start,
        ):
            self._run_one_feed_iteration(engine)

        mock_recreate.assert_called_once()
        mock_start.assert_awaited_once()
        self.assertFalse(engine.websocket_connected)
        self.assertEqual(engine._ws_lag_reconnect_backoff, 15.0)

        # Escalates to 20.0s cap and stays capped at 20.0s.
        engine._stop.clear()
        engine.websocket_connected = True
        engine._next_ws_reconnect_ts = 0.0
        engine._last_ws_open_mono = time.monotonic() - 30.0
        engine._last_fresh_ws_mono = time.monotonic() - 25.0
        engine.websocket.last_pong_timestamp = None
        with (
            patch.object(engine, "_recreate_websocket", return_value=True),
            patch.object(engine, "_start_websocket", new_callable=AsyncMock),
        ):
            self._run_one_feed_iteration(engine)
        self.assertEqual(engine._ws_lag_reconnect_backoff, 20.0)

        engine._stop.clear()
        engine.websocket_connected = True
        engine._next_ws_reconnect_ts = 0.0
        engine._last_ws_open_mono = time.monotonic() - 30.0
        engine._last_fresh_ws_mono = time.monotonic() - 25.0
        with (
            patch.object(engine, "_recreate_websocket", return_value=True),
            patch.object(engine, "_start_websocket", new_callable=AsyncMock),
        ):
            self._run_one_feed_iteration(engine)
        self.assertEqual(engine._ws_lag_reconnect_backoff, 20.0)

        # _on_websocket_open resets both backoffs to 10.0s.
        engine._ws_reconnect_backoff = 30.0
        with patch.object(engine, "_subscribe_websocket_tokens"):
            engine._on_websocket_open(engine.websocket)
        self.assertEqual(engine._ws_lag_reconnect_backoff, 10.0)
        self.assertEqual(engine._ws_reconnect_backoff, 10.0)

    def test_disconnected_backoff_caps_at_20s_but_preserves_429_30s(self):
        engine = OiFeedEngine()
        engine.last_login_ts = time.time()
        engine.websocket_connected = False
        engine._ws_reconnect_backoff = 20.0

        with (
            patch.object(engine, "_recreate_websocket", return_value=True),
            patch.object(engine, "_start_websocket", new_callable=AsyncMock),
        ):
            self._run_one_feed_iteration(engine)
        self.assertEqual(engine._ws_reconnect_backoff, 20.0)

        # Explicit 429 override keeps 30.0s.
        engine._stop.clear()
        engine.websocket_connected = False
        engine._next_ws_reconnect_ts = 0.0
        engine._on_websocket_error(None, "HTTP 429 connection limit")
        self.assertEqual(engine._ws_reconnect_backoff, 30.0)
        engine._next_ws_reconnect_ts = 0.0
        with (
            patch.object(engine, "_recreate_websocket", return_value=True),
            patch.object(engine, "_start_websocket", new_callable=AsyncMock),
        ):
            self._run_one_feed_iteration(engine)
        self.assertEqual(engine._ws_reconnect_backoff, 30.0)

    def test_spot_tick_updates_fresh_ts_and_resets_lag_backoff_after_30s(self):
        engine = OiFeedEngine()
        fake_ws = MagicMock()
        engine.websocket = fake_ws
        engine._ws_lag_reconnect_backoff = 20.0
        engine._ws_fresh_since_mono = time.monotonic() - 35.0
        engine._ws_lag_started_mono = time.monotonic() - 5.0

        now_ms = time.time() * 1000.0
        msg = {
            "token": "99926000",
            "last_traded_price": 2550000,
            "exchange_timestamp": now_ms,
        }
        with (
            patch.object(engine, "_schedule_fast_tick"),
            patch.object(engine, "_schedule_broadcast"),
        ):
            engine._handle_websocket_data(fake_ws, msg)

        self.assertGreater(engine._last_fresh_ws_mono, 0.0)
        self.assertEqual(engine._ws_lag_started_mono, 0.0)
        self.assertEqual(engine._ws_lag_reconnect_backoff, 10.0)

    def test_broadcast_prunes_dead_and_timed_out_clients_without_blocking_healthy(self):
        mgr = ConnectionManager()

        healthy_ws = MagicMock()
        healthy_ws.send_text = AsyncMock(return_value=None)

        dead_ws = MagicMock()
        dead_ws.send_text = AsyncMock(side_effect=RuntimeError("closed"))

        slow_ws = MagicMock()

        async def hang(_msg: str):
            await asyncio.sleep(1.0)

        slow_ws.send_text = hang

        mgr._connections = {healthy_ws, dead_ws, slow_ws}

        with patch("app.websocket_manager.SEND_TIMEOUT_SECONDS", 0.05):
            asyncio.run(mgr.broadcast({"type": "tick", "spotPrice": 25450.0}))

        healthy_ws.send_text.assert_awaited_once()
        self.assertIn(healthy_ws, mgr._connections)
        self.assertNotIn(dead_ws, mgr._connections)
        self.assertNotIn(slow_ws, mgr._connections)


if __name__ == "__main__":
    unittest.main()
