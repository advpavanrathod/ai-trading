import asyncio
import time

from app.market_feed import OiFeedEngine

async def main():
    e = OiFeedEngine()

    await e._ensure_login()

    ws = e.websocket

    print("AUTH=", bool(ws.auth_token))
    print("API=", bool(ws.api_key))
    print("CLIENT=", bool(ws.client_code))
    print("FEED=", bool(ws.feed_token))
    print("URI=", ws.ROOT_URI)

    original_open = ws.on_open
    original_error = ws.on_error
    original_close = ws.on_close
    original_data = ws.on_data

    def on_open(wsapp):
        print(">>> CALLBACK OPEN")
        original_open(wsapp)

    def on_error(wsapp, error):
        print(">>> CALLBACK ERROR:", repr(error))
        original_error(wsapp, error)

    def on_close(wsapp):
        print(">>> CALLBACK CLOSE")
        original_close(wsapp)

    def on_data(wsapp, message):
        print(">>> CALLBACK DATA:", message)
        original_data(wsapp, message)

    ws.on_open = on_open
    ws.on_error = on_error
    ws.on_close = on_close
    ws.on_data = on_data

    print("STARTING_CONNECT")

    task = asyncio.create_task(
        e._start_websocket()
    )

    for i in range(20):
        await asyncio.sleep(1)

        print(
            "TICK",
            i + 1,
            "connected=",
            e.websocket_connected,
            "task_done=",
            task.done(),
        )

        if task.done():
            print(
                "TASK_EXCEPTION=",
                task.exception(),
            )
            break

    e.stop()

asyncio.run(main())
