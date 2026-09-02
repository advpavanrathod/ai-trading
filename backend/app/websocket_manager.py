import asyncio
import json
import logging

from fastapi import WebSocket


logger = logging.getLogger("oi_app.ws")


class ConnectionManager:
    def __init__(self):
        self._connections: set[WebSocket] = set()
        self._lock = asyncio.Lock()

    async def connect(self, ws: WebSocket):
        await ws.accept()

        async with self._lock:
            self._connections.add(ws)

        logger.info(
            "Client connected. Total=%d",
            len(self._connections),
        )

    async def disconnect(self, ws: WebSocket):
        async with self._lock:
            self._connections.discard(ws)

        logger.info(
            "Client disconnected. Total=%d",
            len(self._connections),
        )

    async def broadcast(self, payload: dict):
        """
        Broadcast one complete snapshot to every connected
        frontend WebSocket client.
        """

        message = json.dumps(payload)

        async with self._lock:
            connections = list(self._connections)

        spot = payload.get("spotPrice")
        rows = payload.get("data", [])

        logger.info(
            "BROADCAST SNAPSHOT | spot=%s | clients=%d | rows=%d",
            spot,
            len(connections),
            len(rows) if isinstance(rows, list) else 0,
        )

        dead: list[WebSocket] = []

        for ws in connections:
            try:
                await ws.send_text(message)

            except Exception:
                logger.exception(
                    "Failed to send WebSocket snapshot."
                )
                dead.append(ws)

        if dead:
            async with self._lock:
                for ws in dead:
                    self._connections.discard(ws)

            logger.info(
                "Removed %d dead WebSocket clients. Total=%d",
                len(dead),
                len(self._connections),
            )


manager = ConnectionManager()