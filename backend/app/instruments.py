import logging

import requests

from .config import settings

logger = logging.getLogger("oi_app.instruments")


def load_nifty_option_tokens(expiry_str: str) -> dict:
    """
    Download instrument master and return a mapping of option strikes -> tokens.

    Returns:
      { strike(float): {"CE": {"token": str, "lotsize": int},
                         "PE": {"token": str, "lotsize": int}} }
    """
    normalized_expiry = expiry_str.strip().upper()
    resp = requests.get(settings.INSTRUMENT_MASTER_URL, timeout=15)
    resp.raise_for_status()
    data = resp.json()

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
        raise ValueError(f"No NIFTY options found for expiry={normalized_expiry!r}.")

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
