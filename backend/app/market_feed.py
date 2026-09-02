from __future__ import annotations

import asyncio
import logging
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any

from SmartApi.smartWebSocketV2 import SmartWebSocketV2

from .auth import login
from .config import settings
from .oi_event_engine import detect_oi_event
from .instruments import (
    get_atm_strike,
    get_current_nifty_price,
    get_target_strikes,
    load_nifty_option_tokens,
)
from .websocket_manager import manager
from .data_readiness import (
    DataReadinessResult,
    calculate_data_readiness,
)
from .signal_engine import (
    SignalEngineConfig,
    calculate_contract_oi_metrics,
    calculate_relative_volume,
    evaluate_market_signal,
)

logger = logging.getLogger("oi_app.feed")


# ============================================================
# OI FIELD COMPATIBILITY
# ============================================================

_OI_KEYS = (
    "opnInterest",
    "openInterest",
    "oi",
)


def _extract_oi(row: dict):
    for key in _OI_KEYS:
        if key in row and row[key] is not None:
            try:
                return float(row[key])
            except (TypeError, ValueError):
                return None

    return None


def _extract_ltp(row: dict):
    if "ltp" in row and row["ltp"] is not None:
        try:
            return float(row["ltp"])
        except (TypeError, ValueError):
            return None

    return None


def _extract_volume(row: dict):
    volume_keys = (
        "tradeVolume",
        "tradedVolume",
        "volumeTraded",
        "volume",
        "trade_volume",
        "traded_volume",
    )

    for key in volume_keys:
        if key in row and row[key] is not None:
            try:
                return float(row[key])
            except (TypeError, ValueError):
                return None

    return None


# ============================================================
# SNAPSHOT
# ============================================================

@dataclass
class Snapshot:
    ts: float
    ltp: float
    oi: float
    volume: float


# ============================================================
# NIFTY SPOT SNAPSHOT
# ============================================================

@dataclass
class SpotSnapshot:
    ts: float
    price: float


# ============================================================
# TOKEN STATE
# ============================================================

@dataclass
class TokenState:
    strike: float
    option_type: str
    token: str

    history: deque = field(
        default_factory=deque
    )

    def add(
        self,
        snap: Snapshot,
        retention_seconds: int,
    ):
        self.history.append(snap)

        cutoff = (
            snap.ts
            - retention_seconds
        )

        while (
            self.history
            and self.history[0].ts < cutoff
        ):
            self.history.popleft()

    def snapshot_before(
        self,
        seconds_ago: float,
    ):
        if not self.history:
            return None

        target = (
            self.history[-1].ts
            - seconds_ago
        )

        best = None

        for snap in self.history:
            if snap.ts <= target:
                best = snap
            else:
                break

        return best


# ============================================================
# ROLLING VWAP
# ============================================================

def _rolling_option_vwap(
    history: deque,
    window_seconds: int,
):
    if len(history) < 2:
        return None

    cutoff = (
        history[-1].ts
        - window_seconds
    )

    weighted_price = 0.0
    traded_volume = 0.0

    previous = history[0]

    for current in list(history)[1:]:

        if current.ts > cutoff:

            volume_delta = (
                current.volume
                - previous.volume
            )

            if volume_delta > 0:

                weighted_price += (
                    current.ltp
                    * volume_delta
                )

                traded_volume += (
                    volume_delta
                )

        previous = current

    if traded_volume <= 0:
        return None

    return round(
        weighted_price
        / traded_volume,
        2,
    )


# ============================================================
# SIGNAL CLASSIFICATION
# ============================================================

def _classify(
    price_change: float,
    oi_change: float,
) -> str:

    if (
        price_change > 0
        and oi_change > 0
    ):
        return "LONG_BUILDUP"

    if (
        price_change < 0
        and oi_change > 0
    ):
        return "SHORT_BUILDUP"

    if (
        price_change > 0
        and oi_change < 0
    ):
        return "SHORT_COVERING"

    if (
        price_change < 0
        and oi_change < 0
    ):
        return "LONG_UNWINDING"

    return "NEUTRAL"


# ============================================================
# WINDOW SIGNAL
# ============================================================

def _window_signal(
    state: TokenState,
    seconds_ago: float,
):

    if not state.history:
        return {
            "oiChange": None,
            "priceChange": None,
            "signal": "PENDING",
        }

    latest = state.history[-1]

    prior = state.snapshot_before(
        seconds_ago
    )

    if (
        prior is None
        or prior is latest
    ):
        return {
            "oiChange": None,
            "priceChange": None,
            "signal": "PENDING",
        }

    price_change = round(
        latest.ltp
        - prior.ltp,
        2,
    )

    oi_change = (
        latest.oi
        - prior.oi
    )

    return {
        "oiChange": oi_change,
        "priceChange": price_change,
        "signal": _classify(
            price_change,
            oi_change,
        ),
    }


# ============================================================
# OI FEED ENGINE
# ============================================================

class OiFeedEngine:

    def __init__(self):

        self.smart_api = None

        self.strikes_map: dict = {}

        self.token_states: dict[
            str,
            TokenState
        ] = {}

        self.data_readiness_result: (
            DataReadinessResult
        ) = calculate_data_readiness([])

        self.current_atm = None

        # ----------------------------------------------------
        # LIVE NIFTY SPOT
        # ----------------------------------------------------

        self.current_spot = None

        self.spot_history: deque = deque()

        # ----------------------------------------------------
        # LOGIN
        # ----------------------------------------------------

        self.last_login_ts = 0.0

        # ----------------------------------------------------
        # ATM RECOMPUTE
        # ----------------------------------------------------

        self.last_strike_recompute_ts = 0.0

        # ----------------------------------------------------
        # STOP
        # ----------------------------------------------------

        self._stop = asyncio.Event()

        # ----------------------------------------------------
        # SMART WEBSOCKET
        # ----------------------------------------------------

        self.websocket = None

        self.websocket_connected = False

        self.websocket_subscribed_tokens = set()

        self.websocket_loop = None

        # ----------------------------------------------------
        # DIAGNOSTICS
        # ----------------------------------------------------

        self.websocket_tick_count = 0

        self.nifty_tick_count = 0

        self.option_tick_count = 0


    # ========================================================
    # DATA READINESS
    # ========================================================

    def _update_data_readiness(self):

        self.data_readiness_result = (
            calculate_data_readiness(
                self.token_states.values()
            )
        )

        return self.data_readiness_result


    # ========================================================
    # NIFTY SPOT HISTORY
    # ========================================================

    def _add_spot_history(
        self,
        timestamp: float,
        price: float,
    ):

        print(
            "[OI WS] SPOT HISTORY APPEND:",
            {
                "timestamp": timestamp,
                "price": price,
                "history_before": len(self.spot_history),
            }
        )

        self.spot_history.append(
            SpotSnapshot(
                ts=timestamp,
                price=price,
            )
        )

        cutoff = (
            timestamp
            - settings.HISTORY_RETENTION_SECONDS
        )

        while (
            self.spot_history
            and self.spot_history[0].ts < cutoff
        ):
            self.spot_history.popleft()


    # ========================================================
    # BUILD SNAPSHOT
    # ========================================================

    def _build_snapshot_payload(self):

        now = time.time()

        engine_config = SignalEngineConfig(
            WEIGHT_5M_STRUCTURE=getattr(settings, "SIGNAL_WEIGHT_5M", 25.0),
            WEIGHT_3M_IMPULSE=getattr(settings, "SIGNAL_WEIGHT_3M", 25.0),
            WEIGHT_1M_EXECUTION=getattr(settings, "SIGNAL_WEIGHT_1M", 20.0),
            WEIGHT_OI_FLOW=getattr(settings, "SIGNAL_WEIGHT_OI", 15.0),
            WEIGHT_RELATIVE_VOLUME=getattr(settings, "SIGNAL_WEIGHT_RVOL", 15.0),
        )

        market_signal = evaluate_market_signal(
            self.spot_history,
            self.token_states,
            self.current_atm,
            config=engine_config,
            current_time=now,
        )

        payload_rows = []

        for token, state in self.token_states.items():

            if not state.history:
                continue

            latest = state.history[-1]

            ltp = latest.ltp
            oi = latest.oi
            volume = latest.volume

            vwap_10m = _rolling_option_vwap(
                state.history,
                settings.OPTION_VWAP_WINDOW_SECONDS,
            )

            instant = _window_signal(
                state,
                seconds_ago=(
                    settings.POLL_INTERVAL_SECONDS
                    * 1.5
                ),
            )

            one_min = _window_signal(
                state,
                seconds_ago=60,
            )

            five_min = _window_signal(
                state,
                seconds_ago=300,
            )

            oi_event = detect_oi_event(
                state.history
            )

            oi_metrics = calculate_contract_oi_metrics(
                state.history,
                config=engine_config,
            )

            rvol_metric = calculate_relative_volume(
                state.history,
                window_seconds=60.0,
                lookback_seconds=300.0,
                config=engine_config,
            )

            payload_rows.append(
                {
                    "strike": state.strike,
                    "optionType": state.option_type,
                    "token": token,
                    "ltp": ltp,
                    "oi": oi,
                    "volume": volume,
                    "vwap10m": vwap_10m,
                    "instant": instant,
                    "oneMin": one_min,
                    "fiveMin": five_min,
                    "oiChange": oi_metrics["oiChange"],
                    "oiChangePct": oi_metrics["oiChangePct"],
                    "oiAcceleration": oi_metrics["oiAcceleration"],
                    "oiTrend": oi_metrics["oiTrend"],
                    "oiStrength": oi_metrics["oiStrength"],
                    "oiPersistence": oi_metrics["oiPersistence"],
                    "oiPersistenceScore": oi_metrics["oiPersistenceScore"],
                    "relativeVolume": rvol_metric.level,
                    "volumeRatio": rvol_metric.ratio,

                    "oiEvent": {
                        "event":
                            oi_event.event,

                        "strength":
                            oi_event.strength,

                        "confidence":
                            oi_event.confidence,

                        "priceChange":
                            oi_event.price_change,

                        "priceChangePct":
                            oi_event.price_change_pct,

                        "oiChange":
                            oi_event.oi_change,

                        "oiChangePct":
                            oi_event.oi_change_pct,

                        "volumeChange":
                            oi_event.volume_change,

                        "volumeRatio":
                            oi_event.volume_ratio,

                        "reason":
                            oi_event.reason,
                    },
                }
            )

        return {
            "type": "snapshot",

            "timestamp": now,

            "atmStrike": self.current_atm,

            "spotPrice": self.current_spot,

            "spotHistory": [
                {
                    "timestamp": item.ts,
                    "price": item.price,
                }
                for item in self.spot_history
            ],

            "marketSignal": {
                "direction": market_signal.direction,
                "bias": market_signal.bias,
                "score": market_signal.score,
                "confidence": market_signal.confidence,
                "structure5m": market_signal.structure5m,
                "impulse3m": market_signal.impulse3m,
                "execution1m": market_signal.execution1m,
                "alignment": market_signal.alignment,
                "oiFlow": market_signal.oiFlow,
                "relativeVolume": market_signal.relativeVolume,
                "reason": market_signal.reason,
                "breakdown": market_signal.breakdown,
            },

            "data": payload_rows,
        }


    # ========================================================
    # ASYNC BROADCAST HELPER
    # ========================================================

    def _schedule_broadcast(self):

        if self.websocket_loop is None:
            return

        try:

            payload = (
                self._build_snapshot_payload()
            )

            future = (
                asyncio.run_coroutine_threadsafe(
                    manager.broadcast(payload),
                    self.websocket_loop,
                )
            )

            # We intentionally do not block the
            # SmartAPI WebSocket thread.
            future.add_done_callback(
                self._broadcast_done
            )

        except Exception:
            logger.exception(
                "Failed to schedule WebSocket broadcast."
            )


    @staticmethod
    def _broadcast_done(future):

        try:
            future.result()
        except Exception:
            logger.exception(
                "WebSocket broadcast failed."
            )


    # ========================================================
    # PROCESS SMARTAPI WEBSOCKET TICK
    # ========================================================

    def _handle_websocket_data(
        self,
        ws,
        message,
    ):
        """
        SmartWebSocketV2 callback.

        Receives every live market-data tick.
        """

        try:

            if not isinstance(
                message,
                dict,
            ):
                logger.warning(
                    "Unexpected WebSocket message: %r",
                    message,
                )
                return

            self.websocket_tick_count += 1

            token = (
                message.get("token")
                or message.get("symbolToken")
                or message.get("symboltoken")
            )

            if token is None:
                logger.debug(
                    "WebSocket message has no token: %s",
                    message,
                )
                return

            token = str(token)

            # =================================================
            # NIFTY INDEX TICK
            # =================================================

            nifty_token = str(
                getattr(
                    settings,
                    "NIFTY_INDEX_TOKEN",
                    "99926000",
                )
            )

            if token == nifty_token:

                ltp_raw = message.get(
                    "last_traded_price"
                )

                if ltp_raw is None:
                    ltp_raw = message.get(
                        "ltp"
                    )

                if ltp_raw is None:
                    logger.debug(
                        "NIFTY WebSocket tick missing LTP: %s",
                        message,
                    )
                    return

                # SmartWebSocketV2 sends prices
                # in paise/paisa units.
                spot = (
                    float(ltp_raw)
                    / 100.0
                )

                self.current_spot = spot

                timestamp_raw = message.get(
                    "exchange_timestamp"
                )

                if timestamp_raw is not None:

                    try:
                        timestamp = (
                            float(timestamp_raw)
                            / 1000.0
                        )
                    except (
                        TypeError,
                        ValueError,
                    ):
                        timestamp = time.time()

                else:
                    timestamp = time.time()

                self._add_spot_history(
                    timestamp,
                    spot,
                )

                self.nifty_tick_count += 1

                logger.info(
                    "NIFTY WS TICK #%d | spot=%s | token=%s",
                    self.nifty_tick_count,
                    spot,
                    token,
                )

                # Immediately push the new NIFTY
                # price to the dashboard.
                self._schedule_broadcast()

                return

            # =================================================
            # OPTION TICK
            # =================================================

            state = self.token_states.get(
                token
            )

            if state is None:
                return

            ltp_raw = message.get(
                "last_traded_price"
            )

            oi_raw = message.get(
                "open_interest"
            )

            if oi_raw is None:
                oi_raw = message.get(
                    "opnInterest"
                )

            # Angel One SmartWebSocketV2 uses
            # vol_traded_for_day.
            volume_raw = message.get(
                "vol_traded_for_day"
            )

            if volume_raw is None:
                volume_raw = message.get(
                    "volume_trade_for_the_day"
                )

            if volume_raw is None:
                volume_raw = message.get(
                    "tradeVolume"
                )

            timestamp_raw = message.get(
                "exchange_timestamp"
            )

            # -------------------------------------------------
            # LTP
            # -------------------------------------------------

            if ltp_raw is None:
                return

            ltp = (
                float(ltp_raw)
                / 100.0
            )

            # -------------------------------------------------
            # OI
            # -------------------------------------------------

            if oi_raw is None:

                # If the WebSocket message does not
                # contain OI, keep the latest OI.
                if state.history:
                    oi = state.history[-1].oi
                else:
                    return

            else:
                oi = float(oi_raw)

            # -------------------------------------------------
            # VOLUME
            # -------------------------------------------------

            if volume_raw is None:

                if state.history:
                    volume = (
                        state.history[-1].volume
                    )
                else:
                    volume = 0.0

            else:
                volume = float(
                    volume_raw
                )

            # -------------------------------------------------
            # TIMESTAMP
            # -------------------------------------------------

            if timestamp_raw is not None:

                try:
                    timestamp = (
                        float(timestamp_raw)
                        / 1000.0
                    )
                except (
                    TypeError,
                    ValueError,
                ):
                    timestamp = time.time()

            else:
                timestamp = time.time()

            # -------------------------------------------------
            # STORE TICK
            # -------------------------------------------------

            state.add(
                Snapshot(
                    ts=timestamp,
                    ltp=ltp,
                    oi=oi,
                    volume=volume,
                ),
                settings.HISTORY_RETENTION_SECONDS,
            )

            self.option_tick_count += 1

            logger.debug(
                "OPTION WS TICK #%d | token=%s | ltp=%s | oi=%s | volume=%s",
                self.option_tick_count,
                token,
                ltp,
                oi,
                volume,
            )

            # -------------------------------------------------
            # Immediately broadcast updated option state.
            # -------------------------------------------------

            self._schedule_broadcast()

        except Exception:
            logger.exception(
                "Failed to process SmartWebSocketV2 tick: %s",
                message,
            )


    # ========================================================
    # WEBSOCKET OPEN
    # ========================================================

    def _on_websocket_open(
        self,
        ws,
    ):

        self.websocket_connected = True

        logger.info(
            "NFO/NSE SmartWebSocketV2 connected."
        )

        self._subscribe_websocket_tokens()


    # ========================================================
    # WEBSOCKET ERROR
    # ========================================================

    def _on_websocket_error(
        self,
        ws,
        error,
    ):

        self.websocket_connected = False

        logger.error(
            "SmartWebSocketV2 error: %s",
            error,
        )


    # ========================================================
    # WEBSOCKET CLOSE
    # ========================================================

    def _on_websocket_close(
        self,
        ws,
    ):

        self.websocket_connected = False

        logger.warning(
            "SmartWebSocketV2 connection closed."
        )


    # ========================================================
    # SUBSCRIBE WEBSOCKET TOKENS
    # ========================================================

    def _subscribe_websocket_tokens(self):

        if self.websocket is None:
            return

        if not self.token_states:
            logger.warning(
                "WebSocket subscription skipped: "
                "no option tokens."
            )
            return

        option_tokens = list(
            self.token_states.keys()
        )

        nifty_token = str(
            getattr(
                settings,
                "NIFTY_INDEX_TOKEN",
                "99926000",
            )
        )

        # ----------------------------------------------------
        # Subscribe NFO options
        # ----------------------------------------------------

        try:

            self.websocket.subscribe(
                "OI_APP_NFO",
                self.websocket.SNAP_QUOTE,
                [
                    {
                        "exchangeType":
                            self.websocket.NSE_FO,

                        "tokens":
                            option_tokens,
                    }
                ],
            )

            logger.info(
                "NFO WebSocket subscribed: %d option tokens.",
                len(option_tokens),
            )

        except Exception:
            logger.exception(
                "Failed to subscribe NFO option tokens."
            )

        # ----------------------------------------------------
        # Subscribe NIFTY INDEX
        # ----------------------------------------------------

        try:

            self.websocket.subscribe(
                "OI_APP_NIFTY",
                self.websocket.SNAP_QUOTE,
                [
                    {
                        "exchangeType":
                            self.websocket.NSE_CM,

                        "tokens":
                            [nifty_token],
                    }
                ],
            )

            logger.info(
                "NIFTY INDEX WebSocket subscribed: "
                "exchangeType=%s token=%s",
                self.websocket.NSE_CM,
                nifty_token,
            )

        except Exception:
            logger.exception(
                "Failed to subscribe NIFTY index WebSocket."
            )

        self.websocket_subscribed_tokens = (
            set(option_tokens)
            | {nifty_token}
        )


    # ========================================================
    # START SMART WEBSOCKET
    # ========================================================

    async def _start_websocket(self):

        if self.websocket is None:
            logger.warning(
                "WebSocket start skipped: websocket is None."
            )
            return

        loop = asyncio.get_running_loop()

        self.websocket_loop = loop

        def connect_websocket():

            try:

                logger.info(
                    "STARTING SmartWebSocketV2.connect()"
                )

                self.websocket.connect()

            except Exception:

                self.websocket_connected = False

                logger.exception(
                    "SmartWebSocketV2 connection failed."
                )

        loop.run_in_executor(
            None,
            connect_websocket,
        )

        logger.info(
            "SmartWebSocketV2 background "
            "connection task started."
        )


    # ========================================================
    # LOGIN
    # ========================================================

    async def _ensure_login(self):

        loop = asyncio.get_running_loop()

        self.smart_api = (
            await loop.run_in_executor(
                None,
                login,
            )
        )

        self.last_login_ts = time.time()

        logger.info(
            "Broker authentication completed."
        )

        # ----------------------------------------------------
        # CREATE SMART WEBSOCKET V2
        # ----------------------------------------------------

        self.websocket = (
            SmartWebSocketV2(
                self.smart_api.access_token,
                settings.API_KEY,
                settings.CLIENT_CODE,
                self.smart_api.feed_token,
            )
        )

        self.websocket_connected = False

        # IMPORTANT:
        # SmartWebSocketV2 calls on_data with
        # (wsapp, message).

        self.websocket.on_data = (
            self._handle_websocket_data
        )

        self.websocket.on_open = (
            self._on_websocket_open
        )

        self.websocket.on_error = (
            self._on_websocket_error
        )

        self.websocket.on_close = (
            self._on_websocket_close
        )

        logger.info(
            "SmartWebSocketV2 callbacks configured."
        )

        await self._start_websocket()


    # ========================================================
    # RECOMPUTE ATM / STRIKES
    # ========================================================

    async def _recompute_strikes(
        self,
        force: bool = False,
    ):

        now = time.time()

        if (
            not force
            and (
                now
                - self.last_strike_recompute_ts
            )
            < settings.STRIKE_RECOMPUTE_SECONDS
        ):
            return

        loop = asyncio.get_running_loop()

        try:

            spot = (
                await loop.run_in_executor(
                    None,
                    get_current_nifty_price,
                    self.smart_api,
                )
            )

            self.current_spot = float(
                spot
            )

            self._add_spot_history(
                time.time(),
                self.current_spot,
            )

            logger.info(
                "ATM SPOT REFRESH | spot=%s",
                self.current_spot,
            )

        except Exception as exc:

            logger.warning(
                "Unable to fetch NIFTY spot "
                "during strike recompute: %s",
                exc,
            )

            spot = self.current_spot

            if spot is None:
                return

        atm = get_atm_strike(
            spot,
            settings.STRIKE_STEP,
        )

        if (
            atm == self.current_atm
            and self.token_states
        ):

            self.last_strike_recompute_ts = now

            return

        target_strikes = (
            get_target_strikes(
                spot,
                settings.STRIKE_STEP,
                settings.STRIKE_COUNT,
            )
        )

        new_states = {}

        for strike in target_strikes:

            strike_tokens = (
                self.strikes_map.get(
                    strike
                )
            )

            if not strike_tokens:

                logger.warning(
                    "No instrument found "
                    "for strike=%s",
                    strike,
                )

                continue

            for opt_type in (
                "CE",
                "PE",
            ):

                token_info = (
                    strike_tokens.get(
                        opt_type
                    )
                )

                if not token_info:

                    logger.warning(
                        "No %s token for strike=%s",
                        opt_type,
                        strike,
                    )

                    continue

                token = str(
                    token_info["token"]
                )

                existing = (
                    self.token_states.get(
                        token
                    )
                )

                new_states[token] = (
                    existing
                    or TokenState(
                        strike,
                        opt_type,
                        token,
                    )
                )

        self.token_states = new_states

        self.current_atm = atm

        self.last_strike_recompute_ts = now

        logger.info(
            "Strikes recomputed. "
            "ATM=%s "
            "spot=%s "
            "tracked_tokens=%d",
            atm,
            self.current_spot,
            len(new_states),
        )

        # ----------------------------------------------------
        # Re-subscribe after ATM/token changes.
        # ----------------------------------------------------

        if self.websocket_connected:

            self._subscribe_websocket_tokens()


    # ========================================================
    # ONE MARKET DATA POLL
    # ========================================================

    async def _poll_once(self):

        if not self.token_states:
            return

        tokens = list(
            self.token_states.keys()
        )

        loop = asyncio.get_running_loop()

        # ----------------------------------------------------
        # Polling fallback for NIFTY spot.
        #
        # WebSocket remains the primary tick source.
        # ----------------------------------------------------

        try:

            spot = (
                await loop.run_in_executor(
                    None,
                    get_current_nifty_price,
                    self.smart_api,
                )
            )

            self.current_spot = float(
                spot
            )

            self._add_spot_history(
                time.time(),
                self.current_spot,
            )

            logger.debug(
                "NIFTY POLL FALLBACK | spot=%s",
                self.current_spot,
            )

        except Exception as exc:

            logger.warning(
                "Unable to fetch live NIFTY spot: %s",
                exc,
            )

            spot = self.current_spot

        # ----------------------------------------------------
        # Poll option market data.
        #
        # This remains as a fallback/history builder.
        # ----------------------------------------------------

        try:

            resp = (
                await loop.run_in_executor(
                    None,
                    lambda: self.smart_api.getMarketData(
                        mode="FULL",
                        exchangeTokens={
                            "NFO": tokens
                        },
                    ),
                )
            )

        except Exception as exc:

            logger.error(
                "getMarketData call failed: %s",
                exc,
            )

            await self._handle_possible_auth_error(
                exc
            )

            return

        if not resp.get("status"):

            logger.error(
                "getMarketData returned error: %s",
                resp,
            )

            await self._handle_possible_auth_error(
                resp
            )

            return

        fetched = (
            resp.get(
                "data",
                {}
            ).get(
                "fetched",
                []
            )
        )

        now = time.time()

        for row in fetched:

            token = (
                row.get("symbolToken")
                or row.get("symboltoken")
            )

            if token is None:
                continue

            token = str(token)

            state = (
                self.token_states.get(
                    token
                )
            )

            if state is None:
                continue

            ltp = _extract_ltp(
                row
            )

            oi = _extract_oi(
                row
            )

            volume = _extract_volume(
                row
            )

            if ltp is None:
                continue

            if oi is None:

                if state.history:
                    oi = state.history[-1].oi
                else:
                    continue

            if volume is None:

                if state.history:
                    volume = state.history[-1].volume
                else:
                    volume = 0.0

            # ------------------------------------------------
            # IMPORTANT:
            #
            # Don't add duplicate poll data if a WebSocket
            # tick has already arrived very recently.
            # ------------------------------------------------

            state.add(
                Snapshot(
                    ts=now,
                    ltp=ltp,
                    oi=oi,
                    volume=volume,
                ),
                settings.HISTORY_RETENTION_SECONDS,
            )

        self._update_data_readiness()

        # Polling snapshot remains as a fallback.
        await manager.broadcast(
            self._build_snapshot_payload()
        )


    # ========================================================
    # AUTH ERROR HANDLER
    # ========================================================

    async def _handle_possible_auth_error(
        self,
        err,
    ):

        text = str(err).lower()

        if any(
            key in text
            for key in (
                "token",
                "auth",
                "session",
                "login",
            )
        ):

            logger.warning(
                "Possible auth issue detected, "
                "re-logging in."
            )

            try:

                await self._ensure_login()

            except Exception as exc:

                logger.error(
                    "Re-login failed: %s",
                    exc,
                )

        else:

            await asyncio.sleep(
                settings.POLL_INTERVAL_SECONDS
            )


    # ========================================================
    # MAIN FEED LOOP
    # ========================================================

    async def _run(self):

        logger.info(
            "OI feed engine started. "
            "poll_interval=%.2fs",
            settings.POLL_INTERVAL_SECONDS,
        )

        while not self._stop.is_set():

            loop_start = time.time()

            # ------------------------------------------------
            # Safety-net re-login
            # ------------------------------------------------

            if (
                time.time()
                - self.last_login_ts
                > settings.RELOGIN_INTERVAL_SECONDS
            ):

                await self._ensure_login()

            # ------------------------------------------------
            # Recalculate ATM / strikes
            # ------------------------------------------------

            await self._recompute_strikes()

            # ------------------------------------------------
            # Poll fallback
            # ------------------------------------------------

            await self._poll_once()

            elapsed = (
                time.time()
                - loop_start
            )

            sleep_for = max(
                0.0,
                settings.POLL_INTERVAL_SECONDS
                - elapsed,
            )

            try:

                await asyncio.wait_for(
                    self._stop.wait(),
                    timeout=sleep_for,
                )

            except asyncio.TimeoutError:
                pass


    # ========================================================
    # START
    # ========================================================

    async def start(self):

        await self._ensure_login()

        self.strikes_map = (
            load_nifty_option_tokens(
                settings.EXPIRY_STR
            )
        )

        await self._recompute_strikes(
            force=True
        )

        asyncio.create_task(
            self._run()
        )

        logger.info(
            "NIFTY OI Live Feed engine started."
        )


    # ========================================================
    # STOP
    # ========================================================

    def stop(self):

        self._stop.set()

        try:

            if self.websocket is not None:

                self.websocket.close_connection()

        except Exception:

            logger.exception(
                "Error while closing SmartWebSocketV2."
            )

        self.websocket_connected = False

        logger.info(
            "NIFTY OI Live Feed engine stopped."
        )


# ============================================================
# GLOBAL ENGINE INSTANCE
# ============================================================

engine = OiFeedEngine()