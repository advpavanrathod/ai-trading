import asyncio
import json
import websockets


async def main():
    async with websockets.connect("ws://127.0.0.1:8000/ws/oi") as ws:
        print("CONNECTED")

        for i in range(5):
            payload = json.loads(await ws.recv())

            history = payload.get("spotHistory", [])

            print(f"\n--- TICK {i + 1} ---")
            print("spot:", payload.get("spotPrice"))
            print("rows:", len(payload.get("data", [])))
            print("timestamp:", payload.get("timestamp"))
            print("spotHistory length:", len(history))

            if history:
                print("first history:", history[0])
                print("last history:", history[-1])

                timestamps = [
                    x["timestamp"]
                    for x in history
                    if isinstance(x, dict)
                    and isinstance(x.get("timestamp"), (int, float))
                ]

                if timestamps:
                    print("history oldest:", min(timestamps))
                    print("history newest:", max(timestamps))
                    print(
                        "history span seconds:",
                        max(timestamps) - min(timestamps),
                    )


asyncio.run(main())