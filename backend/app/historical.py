import asyncio
import logging
from datetime import datetime

from fastapi import APIRouter, HTTPException, Query

from .config import settings
from .instruments import load_nifty_option_tokens
from .market_feed import engine
from .market_session import IST

logger = logging.getLogger("oi_app.historical")

router = APIRouter()

_VALID_INTERVALS = {
    "ONE_MINUTE", "THREE_MINUTE", "FIVE_MINUTE", "TEN_MINUTE",
    "FIFTEEN_MINUTE", "THIRTY_MINUTE", "ONE_HOUR", "ONE_DAY",
}
_DATE_FMT = "%Y-%m-%d %H:%M"

# Rate-limit and concurrency safeguards (aligned with market_feed.py backfill pattern)
HISTORY_CALL_TIMEOUT_SECONDS = 6.0
HISTORY_CALL_DELAY_SECONDS = 0.55
HISTORY_RATE_LIMIT_MAX_RETRIES = 2
HISTORY_RATE_LIMIT_BACKOFF_SECONDS = (1.5, 3.0)

_history_lock = asyncio.Lock()


class _RateLimitError(RuntimeError):
    """Raised when SmartAPI rate limit persists after bounded retries."""


def _is_rate_limit_error(exc: Exception) -> bool:
    return "exceeding access rate" in str(exc).lower()


def _extract_smartapi_rows(payload: object, label: str) -> list:
    if not isinstance(payload, dict):
        logger.warning("SmartAPI %s returned non-dict payload: %r", label, type(payload).__name__)
        return []
    if payload.get("status") is False:
        message = str(payload.get("message") or payload.get("errorcode") or "request failed")
        raise RuntimeError(f"SmartAPI {label} error: {message}")
    rows = payload.get("data")
    if not isinstance(rows, list):
        return []
    return rows


def _to_epoch_minute(raw_ts: object) -> int | None:
    if raw_ts is None:
        return None
    text = str(raw_ts).strip()
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=IST)
    return int(dt.timestamp() // 60) * 60


async def _call_smartapi_with_retry(loop, fn, *args, label: str):
    attempt = 0
    while True:
        try:
            return await asyncio.wait_for(
                loop.run_in_executor(None, fn, *args),
                timeout=HISTORY_CALL_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError as exc:
            logger.warning(
                "SmartAPI %s timed out after %.1fs",
                label,
                HISTORY_CALL_TIMEOUT_SECONDS,
            )
            raise HTTPException(
                504,
                f"SmartAPI {label} timed out after {HISTORY_CALL_TIMEOUT_SECONDS:.1f}s. Please try again.",
            ) from exc
        except Exception as exc:
            if _is_rate_limit_error(exc):
                if attempt < HISTORY_RATE_LIMIT_MAX_RETRIES:
                    backoff = HISTORY_RATE_LIMIT_BACKOFF_SECONDS[
                        min(attempt, len(HISTORY_RATE_LIMIT_BACKOFF_SECONDS) - 1)
                    ]
                    attempt += 1
                    logger.warning(
                        "Rate limit hit during historical %s (retry %d/%d); backing off %.1fs...",
                        label,
                        attempt,
                        HISTORY_RATE_LIMIT_MAX_RETRIES,
                        backoff,
                    )
                    await asyncio.sleep(backoff)
                    continue
                raise _RateLimitError(str(exc)) from exc
            raise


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
    for candle in _extract_smartapi_rows(data, "getCandleData"):
        if not isinstance(candle, (list, tuple)) or len(candle) < 6:
            continue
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
    for candle in _extract_smartapi_rows(data, "getOIData"):
        if not isinstance(candle, dict):
            continue
        updated.append({
            "timestamp": candle.get("time") or candle.get("timestamp"),
            "oi": candle.get("oi"),
        })
    return updated


def _merge_candle_oi(candles, oi_data):
    oi_by_minute = {}
    for item in oi_data:
        if not isinstance(item, dict):
            continue
        bucket = _to_epoch_minute(item.get("timestamp"))
        if bucket is not None:
            oi_by_minute[bucket] = item.get("oi")

    merged = []
    for candle in candles:
        bucket = _to_epoch_minute(candle.get("timestamp"))
        oi_val = oi_by_minute.get(bucket) if bucket is not None else None
        merged.append({**candle, "oi": oi_val})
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

    parsed_dates: dict[str, datetime] = {}
    for label, value in (("fromdate", fromdate), ("todate", todate)):
        try:
            parsed_dates[label] = datetime.strptime(value, _DATE_FMT)
        except ValueError:
            raise HTTPException(400, f"{label} must be in '{_DATE_FMT}' format, e.g. '2026-08-07 09:15'")

    if parsed_dates["fromdate"] >= parsed_dates["todate"]:
        raise HTTPException(400, "fromdate must be earlier than todate.")

    if engine.smart_api is None:
        raise HTTPException(503, "Backend is not logged in to SmartAPI yet, try again shortly.")

    default_expiry = settings.EXPIRY_STR.strip().upper()
    expiry_str = expiry.strip().upper() if expiry and expiry.strip() else default_expiry
    loop = asyncio.get_running_loop()

    if expiry_str == default_expiry and engine.strikes_map:
        strikes_map = engine.strikes_map
    else:
        try:
            strikes_map = await loop.run_in_executor(None, load_nifty_option_tokens, expiry_str)
        except ValueError as exc:
            raise HTTPException(
                404,
                f"No option contracts found for expiry={expiry_str}. "
                f"Angel One drops expired contracts from the scrip master, so expired expiries "
                f"are only available if they were cached locally before expiry. ({exc})",
            )
        except Exception as exc:
            raise HTTPException(502, f"Failed to load instrument tokens: {exc}")

    strike_key = round(strike, 2)
    strike_tokens = strikes_map.get(strike_key)
    if not strike_tokens or optionType not in strike_tokens:
        raise HTTPException(
            404,
            f"No {optionType} token found for strike={strike_key} expiry={expiry_str}. "
            f"Verify the strike is valid for this expiry; Angel One drops expired contracts "
            f"from the scrip master if they are not cached locally.",
        )

    token = strike_tokens[optionType]["token"]

    try:
        async with _history_lock:
            candles = await _call_smartapi_with_retry(
                loop,
                _get_candle_data,
                engine.smart_api,
                "NFO",
                token,
                interval,
                fromdate,
                todate,
                label="getCandleData",
            )
            await asyncio.sleep(HISTORY_CALL_DELAY_SECONDS)
            oi_data = await _call_smartapi_with_retry(
                loop,
                _get_oi_data,
                engine.smart_api,
                "NFO",
                token,
                interval,
                fromdate,
                todate,
                label="getOIData",
            )
    except HTTPException:
        raise
    except _RateLimitError as exc:
        logger.warning("Historical fetch rate-limited after retries: %s", exc)
        raise HTTPException(
            429,
            "SmartAPI rate limit exceeded while fetching historical data. "
            "Please wait a few seconds and try again.",
        ) from exc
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
