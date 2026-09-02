import asyncio
import json
import websockets


async def main():
    async with websockets.connect(
        "ws://127.0.0.1:8000/ws/oi"
    ) as ws:
        print("CONNECTED")

        for i in range(5):
            payload = json.loads(await ws.recv())

            history = payload.get("spotHistory", [])

            print(f"\n========== TICK {i + 1} ==========")
            print("spot:", payload.get("spotPrice"))
            print("rows:", len(payload.get("data", [])))
            print("timestamp:", payload.get("timestamp"))
            print("spotHistory length:", len(history))

            if history:
                valid = [
                    item
                    for item in history
                    if isinstance(item, dict)
                    and isinstance(item.get("timestamp"), (int, float))
                    and isinstance(item.get("price"), (int, float))
                ]

                print("valid history:", len(valid))

                if valid:
                    valid.sort(
                        key=lambda x: x["timestamp"]
                    )

                    first = valid[0]
                    last = valid[-1]

                    print("FIRST:", first)
                    print("LAST:", last)

                    span = (
                        last["timestamp"]
                        - first["timestamp"]
                    )

                    print(
                        "HISTORY SPAN:",
                        span,
                        "seconds",
                    )

                    print(
                        "HAS 1M:",
                        span >= 60,
                    )

                    print(
                        "HAS 5M:",
                        span >= 300,
                    )

                    print(
                        "HAS 15M:",
                        span >= 900,
                    )
            else:
                print("NO spotHistory IN PAYLOAD")


asyncio.run(main())