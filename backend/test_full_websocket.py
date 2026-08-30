import asyncio

from app.market_feed import OiFeedEngine

async def main():
    e = OiFeedEngine()

    await e.start()

    print("ENGINE_STARTED")
    print("SPOT=", e.current_spot)
    print("ATM=", e.current_atm)
    print("TOKENS=", len(e.token_states))
    print("TOKEN_SAMPLE=", list(e.token_states.keys())[:5])

    await asyncio.sleep(5)

    print("WS_CONNECTED=", e.websocket_connected)
    print("WS_SUBSCRIBED=", len(e.websocket_subscribed_tokens))
    print(
        "HISTORY=",
        sum(len(s.history) for s in e.token_states.values())
    )

    await asyncio.sleep(10)

    print("WS_CONNECTED_AFTER_15S=", e.websocket_connected)
    print("WS_SUBSCRIBED_AFTER_15S=", len(e.websocket_subscribed_tokens))
    print(
        "HISTORY_AFTER_15S=",
        sum(len(s.history) for s in e.token_states.values())
    )

    e.stop()
    await asyncio.sleep(1)

    print("ENGINE_STOPPED")


asyncio.run(main())
