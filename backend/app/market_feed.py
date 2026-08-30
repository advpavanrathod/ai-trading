import asyncio
import logging
import time
from collections import deque
from dataclasses import dataclass, field
import token

from .auth import login
from SmartApi.smartWebSocketV2 import SmartWebSocketV2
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

logger = logging.getLogger("oi_app.feed")


# ============================================================
# OI FIELD COMPATIBILITY
# Angel FULL-mode response may use different OI field names
# depending on SDK/API version.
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
    """
    Extract traded volume from Angel One FULL-mode response.

    Angel One field names can vary by API/SDK response.
    """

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
# NIFTY SPOT PRICE SNAPSHOT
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
    option_type: str  # "CE" / "PE"
    token: str

    history: deque = field(
        default_factory=lambda: deque()
    )

    def add(
        self,
        snap: Snapshot,
        retention_seconds: int,
    ):
        """
        Add a snapshot and remove snapshots older than
        the configured retention period.
        """

        self.history.append(snap)

        cutoff = snap.ts - retention_seconds

        while (
            self.history
            and self.history[0].ts < cutoff
        ):
            self.history.popleft()

    def snapshot_before(
        self,
        seconds_ago: float,
    ):
        """
        Find the closest snapshot at or before
        (latest timestamp - seconds_ago).

        Returns None if historical data is not
        available yet.
        """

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


def _rolling_option_vwap(
    history: deque,
    window_seconds: int,
):
    """Return a rolling option VWAP from cumulative traded-volume snapshots.

    Angel One supplies cumulative volume. Each positive volume increment is
    weighted at the latest sampled LTP. Negative increments are ignored as a
    volume reset/correction, preventing them from corrupting VWAP.
    """

    if len(history) < 2:
        return None

    cutoff = history[-1].ts - window_seconds
    weighted_price = 0.0
    traded_volume = 0.0
    previous = history[0]

    for current in list(history)[1:]:
        if current.ts > cutoff:
            volume_delta = current.volume - previous.volume

            if volume_delta > 0:
                weighted_price += current.ltp * volume_delta
                traded_volume += volume_delta

        previous = current

    if traded_volume <= 0:
        return None

    return round(weighted_price / traded_volume, 2)


# ============================================================
# SIGNAL CLASSIFICATION
# ============================================================

def _classify(
    price_change: float,
    oi_change: float,
) -> str:

    # Price â†‘ + OI â†‘
    if price_change > 0 and oi_change > 0:
        return "LONG_BUILDUP"

    # Price â†“ + OI â†‘
    if price_change < 0 and oi_change > 0:
        return "SHORT_BUILDUP"

    # Price â†‘ + OI â†“
    if price_change > 0 and oi_change < 0:
        return "SHORT_COVERING"

    # Price â†“ + OI â†“
    if price_change < 0 and oi_change < 0:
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

    if prior is None or prior is latest:
        return {
            "oiChange": None,
            "priceChange": None,
            "signal": "PENDING",
        }

    price_change = round(
        latest.ltp - prior.ltp,
        2,
    )

    oi_change = (
        latest.oi - prior.oi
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
        # ============================================================
        # LIVE WEBSOCKET V2
        # ============================================================
        # SmartWebSocketV2 provides the live NFO market feed.
        # REST getMarketData() remains available as a fallback
        # during the migration.
        # ============================================================

        self.websocket = None

        self.websocket_connected = False
        self.websocket_subscribed_tokens = set()

        self.strikes_map: dict = {}

        # token -> TokenState
        self.token_states: dict[str, TokenState] = {}

        # ============================================================
        # DATA READINESS ENGINE
        # ============================================================
        # Tracks historical data availability for:
        #   - 1 minute analysis
        #   - 5 minute analysis
        #
        # This does NOT require the live market to be open.
        # ============================================================

        self.data_readiness_result: DataReadinessResult = (
            calculate_data_readiness([])
        )

        self.current_atm = None

        # Current live NIFTY spot price.
        self.current_spot = None

        # Historical NIFTY spot prices.
        # Used by the frontend for 1-minute and 5-minute
        # price-action confirmation.
        self.spot_history: deque = deque()

        self.last_login_ts = 0.0

        self.last_strike_recompute_ts = 0.0

        self._stop = asyncio.Event()

        # ============================================================
        # DATA READINESS UPDATE
        # ============================================================

    def _update_data_readiness(self):
        """
        Recalculate historical data readiness using
        the currently tracked TokenState objects.

        This calculation is completely offline.
        """

        self.data_readiness_result = calculate_data_readiness(
            self.token_states.values()
        )

        return self.data_readiness_result

    # ============================================================
    # NIFTY SPOT HISTORY
    # ============================================================

    def _add_spot_history(
        self,
        timestamp: float,
        price: float,
    ):
        """
        Add the latest NIFTY spot price to the historical
        buffer and remove data older than the configured
        retention period.
        """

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

        # Start live NFO WebSocket feed.
        asyncio.create_task(
            self._start_websocket()
        )

        asyncio.create_task(
            self._run()
        )


    # ========================================================
    # STOP
    # ========================================================

    def stop(self):

        self._stop.set()


    # ========================================================
    # LOGIN
    # ========================================================

    # ============================================================
    # WEBSOCKET TICK HANDLER
    # ============================================================

    def _handle_websocket_data(self, message):
        """
        Convert a SmartWebSocketV2 SNAP_QUOTE message into the
        existing TokenState/Snapshot history pipeline.
        """

        try:
            token = str(
                message.get("token")
            )

            state = self.token_states.get(token)

            if state is None:
                return

            ltp_raw = message.get(
                "last_traded_price"
            )

            oi_raw = message.get(
                "open_interest"
            )

            volume_raw = message.get(
                "volume_trade_for_the_day"
            )

            timestamp_raw = message.get(
                "exchange_timestamp"
            )

            if (
                ltp_raw is None
                or oi_raw is None
                or volume_raw is None
            ):
                logger.debug(
                    "WebSocket tick missing market data | "
                    "token=%s | message=%s",
                    token,
                    message,
                )
                return

            ltp = float(ltp_raw) / 100.0
            oi = float(oi_raw)
            volume = float(volume_raw)

            if timestamp_raw is not None:
                timestamp = float(
                    timestamp_raw
                ) / 1000.0
            else:
                timestamp = time.time()

            state.add(
                Snapshot(
                    ts=timestamp,
                    ltp=ltp,
                    oi=oi,
                    volume=volume,
                ),
                settings.HISTORY_RETENTION_SECONDS,
            )

            logger.debug(
                "WEBSOCKET SNAPSHOT | token=%s | "
                "ltp=%s | oi=%s | volume=%s | ts=%s",
                token,
                ltp,
                oi,
                volume,
                timestamp,
            )

        except Exception:
            logger.exception(
                "Failed to process WebSocket market data: %s",
                message,
            )

    # ============================================================
    # WEBSOCKET CALLBACKS
    # ============================================================

    def _on_websocket_open(self, ws):
        """
        Called when SmartWebSocketV2 successfully connects.
        """
        self.websocket_connected = True

        logger.info(
            "NFO WebSocket connected."
        )

        self._subscribe_websocket_tokens()


    def _on_websocket_error(self, ws, error):
        """
        Called when SmartWebSocketV2 reports an error.
        """
        self.websocket_connected = False

        logger.error(
            "NFO WebSocket error: %s",
            error,
        )


    def _on_websocket_close(self, ws):
        """
        Called when SmartWebSocketV2 connection closes.
        """
        self.websocket_connected = False

        logger.warning(
            "NFO WebSocket connection closed."
        )


    def _subscribe_websocket_tokens(self):
        """
        Subscribe the currently tracked NFO option tokens
        using SNAP_QUOTE mode so that LTP, OI, volume and
        market-depth data are available.
        """

        if self.websocket is None:
            return

        if not self.token_states:
            logger.warning(
                "WebSocket subscription skipped: no option tokens."
            )
            return

        tokens = list(
            self.token_states.keys()
        )

        try:
            self.websocket.subscribe(
                "OI_APP_NFO",
                self.websocket.SNAP_QUOTE,
                [
                    {
                        "exchangeType": self.websocket.NSE_FO,
                        "tokens": tokens,
                    }
                ],
            )

            self.websocket_subscribed_tokens = set(tokens)

            logger.info(
                "NFO WebSocket subscribed: %d tokens.",
                len(tokens),
            )

        except Exception:
            logger.exception(
                "Failed to subscribe NFO WebSocket tokens."
            )

    # ============================================================
    # START WEBSOCKET
    # ============================================================

    async def _start_websocket(self):
        """
        Start SmartWebSocketV2 in a background thread.

        SmartWebSocketV2.connect() runs the websocket event loop
        and therefore does not return while the connection is active.
        """

        if self.websocket is None:
            logger.warning(
                "WebSocket start skipped: websocket is None."
            )
            return

        loop = asyncio.get_running_loop()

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
            "SmartWebSocketV2 background connection task started."
        )

    async def _ensure_login(self):

        loop = asyncio.get_event_loop()

        self.smart_api = (
            await loop.run_in_executor(
                None,
                login,
            )
        )

        self.last_login_ts = time.time()
        # ============================================================
        # CREATE LIVE WEBSOCKET V2
        # ============================================================
        # Authentication has already completed, so SmartConnect now
        # contains the access token and feed token required by
        # SmartWebSocketV2.
        # ============================================================

        self.websocket = SmartWebSocketV2(
            self.smart_api.access_token,
            settings.API_KEY,
            settings.CLIENT_CODE,
            self.smart_api.feed_token,
        )

        self.websocket_connected = False

        self.websocket.on_data = (
            lambda ws, message:
                self._handle_websocket_data(message)
        )

        self.websocket.on_open = (
            lambda ws:
                self._on_websocket_open(ws)
        )

        self.websocket.on_error = (
            lambda ws, error:
                self._on_websocket_error(ws, error)
        )

        self.websocket.on_close = (
            lambda ws:
                self._on_websocket_close(ws)
        )

        logger.info(
            "Broker authentication completed."
        )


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


        loop = asyncio.get_event_loop()


        # ----------------------------------------------------
        # Get current NIFTY spot
        # ----------------------------------------------------

        try:

            spot = (
                await loop.run_in_executor(
                    None,
                    get_current_nifty_price,
                    self.smart_api,
                )
            )

            # Keep latest spot price available
            self.current_spot = float(
                spot
            )
            
            # ------------------------------------------------
            # Add NIFTY spot to historical price buffer
            # ------------------------------------------------

            self._add_spot_history(
                time.time(),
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


        # ----------------------------------------------------
        # If ATM has not changed, preserve history
        # ----------------------------------------------------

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


        new_states: dict[
            str,
            TokenState
        ] = {}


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
                        "No %s token for "
                        "strike=%s",
                        opt_type,
                        strike,
                    )

                    continue


                token = token_info[
                    "token"
                ]


                # Preserve existing history
                # when the token is already tracked.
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


    # ========================================================
    # ONE MARKET DATA POLL
    # ========================================================

    async def _poll_once(self):

        if not self.token_states:
            return


        tokens = list(
            self.token_states.keys()
        )

        loop = asyncio.get_event_loop()


        # ----------------------------------------------------
        # STEP 13:
        # Get current NIFTY spot price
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
            # ------------------------------------------------
            # Add live NIFTY spot to historical price buffer
            # ------------------------------------------------

            self._add_spot_history(
                time.time(),
                self.current_spot,
            )

        except Exception as exc:

            logger.warning(
                "Unable to fetch live "
                "NIFTY spot price: %s",
                exc,
            )

            # Keep the previous valid value.
            spot = self.current_spot


        # ----------------------------------------------------
        # Get option market data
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


        # ----------------------------------------------------
        # Validate broker response
        # ----------------------------------------------------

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

        if fetched:
            diagnostic_row = fetched[0]

            logger.info(
                "MARKET DATA DIAGNOSTIC | keys=%s | ltp=%s | opnInterest=%s | openInterest=%s | oi=%s | symbolToken=%s | symboltoken=%s",
                list(diagnostic_row.keys()),
                diagnostic_row.get("ltp"),
                diagnostic_row.get("opnInterest"),
                diagnostic_row.get("openInterest"),
                diagnostic_row.get("oi"),
                diagnostic_row.get("symbolToken"),
                diagnostic_row.get("symboltoken"),
            )

        now = time.time()

        logger.info(
            "TOKEN STATE DIAGNOSTIC | tracked=%d | tracked_tokens=%s",
            len(self.token_states),
            list(self.token_states.keys()),
        )

        logger.info(
            "BROKER TOKEN DIAGNOSTIC | fetched=%d | broker_tokens=%s",
            len(fetched),
            [
                (
                    row.get("symbolToken")
                    or row.get("symboltoken")
                )
                for row in fetched
            ],
        )
        payload_rows = []


        # ====================================================
        # PROCESS OPTION CONTRACTS
        # ====================================================

        for row in fetched:
            if (
                str(
                    row.get("symbolToken")
                    or row.get("symboltoken")
                ) == "47000"
            ):
                logger.info(
                    "RAW 24350 PE | token=%s | ltp=%s | oi=%s | volume=%s | exchFeedTime=%s | exchTradeTime=%s",
                    row.get("symbolToken") or row.get("symboltoken"),
                    row.get("ltp"),
                    row.get("opnInterest"),
                    row.get("tradeVolume"),
                    row.get("exchFeedTime"),
                    row.get("exchTradeTime"),
                )

            token = (
                row.get(
                    "symbolToken"
                )
                or row.get(
                    "symboltoken"
                )
            )


            state = (
                self.token_states.get(
                    token
                )
            )


            if state is None:
                continue


            ltp = _extract_ltp(row)

            oi = _extract_oi(row)

            volume = _extract_volume(row)


            if (
                ltp is None
                or oi is None
                or volume is None
            ):

                logger.warning(
                    "Missing ltp/oi "
                    "for token=%s "
                    "row=%s",
                    token,
                    row,
                )

                continue


            # ------------------------------------------------
            # Add snapshot to history
            # ------------------------------------------------

            state.add(
                Snapshot(
                    ts=now,
                    ltp=ltp,
                    oi=oi,
                    volume=volume if volume is not None else 0.0,
                ),
                settings.HISTORY_RETENTION_SECONDS,
            )

            vwap_10m = _rolling_option_vwap(
                state.history,
                settings.OPTION_VWAP_WINDOW_SECONDS,
            )

            # ------------------------------------------------
            # Calculate signals
            # ------------------------------------------------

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
            # ------------------------------------------------
            # STEP 33.8
            # ADVANCED OI EVENT ENGINE
            # ------------------------------------------------

            oi_event = detect_oi_event(
                state.history
            )

            if token == "47000":
                logger.info(
                    "24350 PE DIAGNOSTIC | "
                    "history=%d | "
                    "latest_ltp=%s | "
                    "latest_oi=%s | "
                    "latest_volume=%s | "
                    "instant=%s | "
                    "oneMin=%s | "
                    "fiveMin=%s | "
                    "OI_EVENT=%s | "
                    "STRENGTH=%s | "
                    "CONFIDENCE=%s",
                    len(state.history),
                    ltp,
                    oi,
                    volume,
                    instant,
                    one_min,
                    five_min,
                    oi_event.event,
                    oi_event.strength,
                    oi_event.confidence,
                )

            # ------------------------------------------------
            # Frontend row
            # ------------------------------------------------

            # ------------------------------------------------
            # Frontend row
            # ------------------------------------------------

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

                # ====================================================
                # STEP 33.8
                # ADVANCED OI EVENT
                # ====================================================
                "oiEvent": {
                    "event": oi_event.event,
                    "strength": oi_event.strength,
                    "confidence": oi_event.confidence,
                    "priceChange": oi_event.price_change,
                    "priceChangePct": oi_event.price_change_pct,
                    "oiChange": oi_event.oi_change,
                    "oiChangePct": oi_event.oi_change_pct,
                    "volumeChange": oi_event.volume_change,
                    "volumeRatio": oi_event.volume_ratio,
                    "reason": oi_event.reason,
                },
            }
        )
        # ====================================================
        # UPDATE HISTORICAL DATA READINESS
        #
        # Calculate readiness once after the complete
        # market-data batch has been processed.
        # ====================================================

        self._update_data_readiness()

        # ====================================================
        # BROADCAST LIVE SNAPSHOT
        # ====================================================

        await manager.broadcast(
            {
                "type": "snapshot",

                "timestamp": now,

                "atmStrike": self.current_atm,

                # =================================================
                # NEW STEP 13 FIELD
                # Current live NIFTY spot price
                # =================================================
                "spotPrice": spot,
                "spotHistory": [
                    {
                        "timestamp": item.ts,
                        "price": item.price,
                    }
                    for item in self.spot_history
                ],

                "data": payload_rows,
            }
        )


    # ========================================================
    # AUTH ERROR HANDLER
    # ========================================================

    async def _handle_possible_auth_error(
        self,
        err,
    ):

        text = str(err).lower()


        # ----------------------------------------------------
        # Authentication/session problem
        # ----------------------------------------------------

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

            # ------------------------------------------------
            # Likely transient/rate-limit problem
            # ------------------------------------------------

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
            # Recalculate ATM / strikes if required
            # ------------------------------------------------

            await self._recompute_strikes()


            # ------------------------------------------------
            # Fetch live OI + NIFTY spot
            # ------------------------------------------------

            await self._poll_once()


            # ------------------------------------------------
            # Maintain polling interval
            # ------------------------------------------------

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


# ============================================================
# GLOBAL ENGINE INSTANCE
# ============================================================

engine = OiFeedEngine()













