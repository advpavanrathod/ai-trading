import asyncio
import json
import websockets

async def main():
    uri = "ws://127.0.0.1:8000/ws/oi"

    async with websockets.connect(uri) as ws:
        print("CONNECTED")

        message = await ws.recv()
        payload = json.loads(message)

        print(json.dumps(payload, indent=2))

asyncio.run(main())
