
import asyncio
from app.market_feed import OiFeedEngine

async def main():
    e = OiFeedEngine()

    await e._ensure_login()

    ws = e.websocket

    print("AUTH_TOKEN=", bool(getattr(ws, "auth_token", None)))
    print("API_KEY=", bool(getattr(ws, "api_key", None)))
    print("CLIENT_CODE=", bool(getattr(ws, "client_code", None)))
    print("FEED_TOKEN=", bool(getattr(ws, "feed_token", None)))
    print("URI=", ws.ROOT_URI)

    def on_open(websocket):
        print("DIRECT_WS_OPEN")

    def on_error(websocket, error):
        print("DIRECT_WS_ERROR=", repr(error))

    def on_close(websocket, *args):
        print("DIRECT_WS_CLOSE=", args)

    ws._on_open = on_open
    ws._on_error = on_error
    ws._on_close = on_close

    print("STARTING_DIRECT_CONNECT")

    try:
        await asyncio.get_running_loop().run_in_executor(
            None,
            ws.connect,
        )
    except Exception as exc:
        print("DIRECT_CONNECT_EXCEPTION=", repr(exc))

    print("DIRECT_CONNECT_RETURNED")

asyncio.run(main())