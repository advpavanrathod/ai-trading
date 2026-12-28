import asyncio
import json
import logging

from fastapi import WebSocket


logger = logging.getLogger("oi_app.ws")

SEND_TIMEOUT_SECONDS = 2.0


class ConnectionManager:
    def __init__(self):
        self._connections: set[WebSocket] = set()
        self._lock = asyncio.Lock()

    async def register(self, ws: WebSocket):
        async with self._lock:
            self._connections.add(ws)

        logger.info(
            "Client connected. Total=%d",
            len(self._connections),
        )

    async def connect(self, ws: WebSocket):
        await ws.accept()
        await self.register(ws)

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

        message = await asyncio.to_thread(json.dumps, payload)

        async with self._lock:
            connections = list(self._connections)

        msg_type = payload.get("type", "snapshot")
        spot = payload.get("spotPrice")
        rows = payload.get("data", [])

        if msg_type == "snapshot":
            logger.info(
                "BROADCAST SNAPSHOT | spot=%s | clients=%d | rows=%d",
                spot,
                len(connections),
                len(rows) if isinstance(rows, list) else 0,
            )
        else:
            logger.debug(
                "BROADCAST %s | spot=%s | clients=%d",
                str(msg_type).upper(),
                spot,
                len(connections),
            )

        if not connections:
            return

        results = await asyncio.gather(
            *(
                asyncio.wait_for(ws.send_text(message), timeout=SEND_TIMEOUT_SECONDS)
                for ws in connections
            ),
            return_exceptions=True,
        )

        dead: list[WebSocket] = []
        for ws, result in zip(connections, results):
            if isinstance(result, BaseException):
                if isinstance(result, asyncio.TimeoutError):
                    logger.warning(
                        "WebSocket send timed out after %.1fs; pruning client.",
                        SEND_TIMEOUT_SECONDS,
                    )
                else:
                    logger.warning(
                        "Failed to send WebSocket %s (%s); pruning client.",
                        msg_type,
                        result,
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