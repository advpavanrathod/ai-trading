from datetime import datetime
import json
import logging
from pathlib import Path

import requests

from .config import settings
from .market_session import IST

logger = logging.getLogger("oi_app.instruments")

CACHE_DIR = Path(__file__).resolve().parent.parent / "cache"


def _strikes_cache_path(normalized_expiry: str) -> Path:
    return CACHE_DIR / f"nifty_strikes_{normalized_expiry}.json"


def _load_cached_strikes(cache_path: Path) -> tuple[str | None, dict]:
    if not cache_path.exists():
        return None, {}
    try:
        payload = json.loads(cache_path.read_text(encoding="utf-8"))
        raw_strikes = payload.get("strikes") if isinstance(payload, dict) else None
        if not isinstance(raw_strikes, dict) or not raw_strikes:
            return None, {}
        strikes = {float(k): v for k, v in raw_strikes.items()}
        cached_date = payload.get("date_ist")
        return (str(cached_date) if cached_date else None), strikes
    except Exception as exc:
        logger.warning("Failed to read strikes cache %s: %s", cache_path, exc)
        return None, {}


def _save_cached_strikes(
    cache_path: Path,
    date_ist: str,
    normalized_expiry: str,
    strikes: dict,
) -> None:
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "date_ist": date_ist,
            "expiry": normalized_expiry,
            "strikes": {str(k): v for k, v in strikes.items()},
        }
        tmp_path = cache_path.with_suffix(cache_path.suffix + ".tmp")
        tmp_path.write_text(json.dumps(payload), encoding="utf-8")
        tmp_path.replace(cache_path)
    except Exception as exc:
        logger.warning("Failed to save strikes cache %s: %s", cache_path, exc)


def load_nifty_option_tokens(expiry_str: str) -> dict:
    """
    Download instrument master and return a mapping of option strikes -> tokens.

    Uses a daily disk cache under backend/cache/nifty_strikes_{expiry}.json:
    - If today's (IST) cache exists and is non-empty, returns it immediately.
    - If the fresh download fails/times out and an earlier-day cache exists,
      falls back to that cached mapping.

    Returns:
      { strike(float): {"CE": {"token": str, "lotsize": int},
                         "PE": {"token": str, "lotsize": int}} }
    """
    normalized_expiry = expiry_str.strip().upper()
    today_ist = datetime.now(tz=IST).date().isoformat()
    cache_path = _strikes_cache_path(normalized_expiry)
    cached_date, cached_strikes = _load_cached_strikes(cache_path)

    if cached_date == today_ist and cached_strikes:
        logger.info(
            "Loaded %d strikes for expiry=%s from daily cache (%s)",
            len(cached_strikes),
            normalized_expiry,
            cache_path.name,
        )
        return cached_strikes

    try:
        resp = requests.get(settings.INSTRUMENT_MASTER_URL, timeout=15)
        resp.raise_for_status()
        data = resp.json()
    except Exception as exc:
        if cached_strikes:
            logger.warning(
                "Instrument master download failed (%s); falling back to cached %d strikes "
                "for expiry=%s from %s.",
                exc,
                len(cached_strikes),
                normalized_expiry,
                cached_date or "unknown date",
            )
            return cached_strikes
        raise

    strikes = {}
    for inst in data:
        if (inst.get("name") == "NIFTY"
                and inst.get("instrumenttype") == "OPTIDX"
                and (inst.get("expiry") or "").strip().upper() == normalized_expiry):
            strike = round(float(inst["strike"]) / 100, 2)
            opt_type = "CE" if inst["symbol"].endswith("CE") else "PE"
            strikes.setdefault(strike, {})[opt_type] = {
                "token": inst["token"],
                "lotsize": int(inst["lotsize"]),
            }

    if not strikes:
        if cached_strikes:
            logger.warning(
                "No NIFTY options parsed for expiry=%s; falling back to cached %d strikes from %s.",
                normalized_expiry,
                len(cached_strikes),
                cached_date or "unknown date",
            )
            return cached_strikes
        raise ValueError(f"No NIFTY options found for expiry={normalized_expiry!r}.")

    _save_cached_strikes(cache_path, today_ist, normalized_expiry, strikes)
    logger.info("Loaded %d strikes for expiry=%s", len(strikes), normalized_expiry)
    return strikes


def get_current_nifty_price(smart_api) -> float:
    resp = smart_api.getMarketData(
        mode="LTP",
        exchangeTokens={"NSE": [settings.NIFTY_INDEX_TOKEN]},
    )
    fetched = resp.get("data", {}).get("fetched", [])
    if not fetched:
        raise ValueError(f"Could not fetch NIFTY spot price. Raw response: {resp}")
    return float(fetched[0]["ltp"])


def get_atm_strike(spot_price: float, step: int = 50) -> float:
    return round(spot_price / step) * step


# def get_target_strikes(spot_price: float, step: int = 50, count: int = 3) -> list:
#     """
#     ATM strike, then `count` strikes stepped downward.
#     e.g. spot=24500, step=50, count=3 -> [24450.0, 24400.0, 24350.0]
#     """
#     atm = get_atm_strike(spot_price, step)
#     return [round(atm - step * i, 2) for i in range(1, count + 1)]

def get_target_strikes(spot_price: float, step: int = 50, count: int = 3) -> list:
    """
    ATM strike, plus `count` strikes above and `count` strikes below it
    (symmetric by price). Since ITM/OTM is relative to CE vs PE, this
    returns strikes by price only — for a CE, higher strikes are OTM and
    lower are ITM; for a PE it's the reverse. The caller (or a downstream
    label step) decides ITM/OTM per option type from this same list.

    e.g. spot=24500, step=50, count=3 ->
      [24350.0, 24400.0, 24450.0, 24500.0, 24550.0, 24600.0, 24650.0]
    """
    atm = get_atm_strike(spot_price, step)
    strikes = [round(atm + step * offset, 2) for offset in range(-count, count + 1)]
    return strikes
