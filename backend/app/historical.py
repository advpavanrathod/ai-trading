import asyncio
import logging
from datetime import datetime

from fastapi import APIRouter, HTTPException, Query

from .config import settings
from .instruments import load_nifty_option_tokens
from .market_feed import engine

logger = logging.getLogger("oi_app.historical")

router = APIRouter()

_VALID_INTERVALS = {
    "ONE_MINUTE", "THREE_MINUTE", "FIVE_MINUTE", "TEN_MINUTE",
    "FIFTEEN_MINUTE", "THIRTY_MINUTE", "ONE_HOUR", "ONE_DAY",
}
_DATE_FMT = "%Y-%m-%d %H:%M"


# ---------------------------------------------------------------------------
# Historical fetch + signal calc (same logic as the original standalone script)
# ---------------------------------------------------------------------------

def _get_candle_data(smart_api, exchange, symboltoken, interval, fromdate, todate):
    data = smart_api.getCandleData({
        "exchange": exchange,
        "symboltoken": symboltoken,
        "interval": interval,
        "fromdate": fromdate,
        "todate": todate,
    })
    updated = []
    for candle in data.get("data", []):
        updated.append({
            "timestamp": candle[0],
            "open": candle[1],
            "high": candle[2],
            "low": candle[3],
            "close": candle[4],
            "volume": candle[5],
        })
    return updated


def _get_oi_data(smart_api, exchange, symboltoken, interval, fromdate, todate):
    data = smart_api.getOIData({
        "exchange": exchange,
        "symboltoken": symboltoken,
        "interval": interval,
        "fromdate": fromdate,
        "todate": todate,
    })
    updated = []
    for candle in data.get("data", []):
        updated.append({
            "timestamp": candle.get("time"),
            "oi": candle.get("oi"),
        })
    return updated


def _merge_candle_oi(candles, oi_data):
    oi_map = {x["timestamp"]: x["oi"] for x in oi_data}
    merged = []
    for candle in candles:
        merged.append({**candle, "oi": oi_map.get(candle["timestamp"])})
    return merged


def _calculate_writer_oi(data):
    for i in range(len(data)):
        if i == 0:
            data[i]["price_change"] = 0
            data[i]["oi_change"] = 0
            data[i]["oi_change_pct"] = 0
            data[i]["writer_oi_change"] = 0
            data[i]["oi_signal"] = "NONE"
            continue

        curr_close = data[i].get("close")
        prev_close = data[i - 1].get("close")
        if curr_close is not None and prev_close is not None:
            price_change = curr_close - prev_close
        else:
            price_change = 0

        curr_oi = data[i].get("oi")
        prev_oi = data[i - 1].get("oi")
        if curr_oi is not None and prev_oi is not None:
            oi_change = curr_oi - prev_oi
            oi_change_pct = (oi_change / prev_oi) * 100 if prev_oi != 0 else 0
        else:
            oi_change = 0
            oi_change_pct = 0

        data[i]["price_change"] = round(price_change, 2)
        data[i]["oi_change"] = oi_change
        data[i]["oi_change_pct"] = round(oi_change_pct, 2)

        data[i]["writer_oi_change"] = (
            oi_change if (price_change < 0 and oi_change > 0) else 0
        )

        if price_change > 0 and oi_change > 0:
            data[i]["oi_signal"] = "LONG_BUILDUP"
        elif price_change < 0 and oi_change > 0:
            data[i]["oi_signal"] = "SHORT_BUILDUP"
        elif price_change > 0 and oi_change < 0:
            data[i]["oi_signal"] = "SHORT_COVERING"
        elif price_change < 0 and oi_change < 0:
            data[i]["oi_signal"] = "LONG_UNWINDING"
        else:
            data[i]["oi_signal"] = "NEUTRAL"

    return data


# ---------------------------------------------------------------------------
# Route
# ---------------------------------------------------------------------------

@router.get("/api/history")
async def get_history(
    strike: float = Query(..., description="Strike price, e.g. 24500"),
    optionType: str = Query(..., pattern="^(CE|PE)$"),
    fromdate: str = Query(..., description="Format: YYYY-MM-DD HH:MM"),
    todate: str = Query(..., description="Format: YYYY-MM-DD HH:MM"),
    interval: str = Query("ONE_MINUTE"),
    expiry: str | None = Query(None, description="Defaults to server's configured expiry"),
):
    if interval not in _VALID_INTERVALS:
        raise HTTPException(400, f"interval must be one of {sorted(_VALID_INTERVALS)}")

    for label, value in (("fromdate", fromdate), ("todate", todate)):
        try:
            datetime.strptime(value, _DATE_FMT)
        except ValueError:
            raise HTTPException(400, f"{label} must be in '{_DATE_FMT}' format, e.g. '2026-08-07 09:15'")

    if engine.smart_api is None:
        raise HTTPException(503, "Backend is not logged in to SmartAPI yet, try again shortly.")

    default_expiry = settings.EXPIRY_STR.strip().upper()
    expiry_str = expiry.strip().upper() if expiry and expiry.strip() else default_expiry
    loop = asyncio.get_event_loop()

    if expiry_str == default_expiry and engine.strikes_map:
        strikes_map = engine.strikes_map
    else:
        try:
            strikes_map = await loop.run_in_executor(None, load_nifty_option_tokens, expiry_str)
        except Exception as exc:
            raise HTTPException(502, f"Failed to load instrument tokens: {exc}")

    strike_key = round(strike, 2)
    strike_tokens = strikes_map.get(strike_key)
    if not strike_tokens or optionType not in strike_tokens:
        raise HTTPException(
            404,
            f"No {optionType} token found for strike={strike_key} expiry={expiry_str}. "
            f"Check the strike is a valid multiple for this expiry's chain.",
        )

    token = strike_tokens[optionType]["token"]

    try:
        candles = await loop.run_in_executor(
            None, _get_candle_data, engine.smart_api, "NFO", token, interval, fromdate, todate
        )
        await asyncio.sleep(0.3)  # small buffer between the two historical calls
        oi_data = await loop.run_in_executor(
            None, _get_oi_data, engine.smart_api, "NFO", token, interval, fromdate, todate
        )
    except Exception as exc:
        logger.error("Historical fetch failed: %s", exc)
        raise HTTPException(502, f"SmartAPI historical fetch failed: {exc}")

    merged = _calculate_writer_oi(_merge_candle_oi(candles, oi_data))

    return {
        "strike": strike_key,
        "optionType": optionType,
        "expiry": expiry_str,
        "token": token,
        "interval": interval,
        "fromdate": fromdate,
        "todate": todate,
        "rows": merged,
    }
