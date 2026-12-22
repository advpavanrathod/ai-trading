import asyncio
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from .market_feed import OiFeedEngine
from .websocket_manager import ConnectionManager


class WsResilienceTests(unittest.TestCase):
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
