import os
from dotenv import load_dotenv

# Load variables from backend/.env
load_dotenv()


class Settings:
    # ---------------------------------------------------------
    # Angel One SmartAPI credentials
    # ---------------------------------------------------------
    API_KEY = os.environ["API_KEY"]
    CLIENT_CODE = os.environ["CLIENT_CODE"]
    MPIN = os.environ["MPIN"]
    TOTP_SECRET = os.environ["TOTP_SECRET"]

    # ---------------------------------------------------------
    # Instrument Master
    # ---------------------------------------------------------
    INSTRUMENT_MASTER_URL = os.environ["INSTRUMENT_MASTER_URL"]

    # ---------------------------------------------------------
    # NIFTY configuration
    # ---------------------------------------------------------
    NIFTY_INDEX_TOKEN = os.getenv(
        "NIFTY_INDEX_TOKEN",
        "99926000",
    )

    EXPIRY_STR = os.getenv(
        "EXPIRY_STR",
        "11AUG2026",
    )

    STRIKE_STEP = int(
        os.getenv("STRIKE_STEP", "50")
    )

    # 3 strikes above + ATM + 3 strikes below
    # = 7 strikes × 2 option types = 14 contracts
    STRIKE_COUNT = int(
        os.getenv("STRIKE_COUNT", "3")
    )

    # ---------------------------------------------------------
    # Market-data polling
    # ---------------------------------------------------------
    POLL_INTERVAL_SECONDS = float(
        os.getenv("POLL_INTERVAL_SECONDS", "1.2")
    )

    # Re-center option chain when NIFTY ATM changes
    STRIKE_RECOMPUTE_SECONDS = float(
        os.getenv("STRIKE_RECOMPUTE_SECONDS", "30")
    )

    # ---------------------------------------------------------
    # Historical snapshots
    # ---------------------------------------------------------
    # Must cover at least 40 minutes for 15M delta OI, 20 EMA / 14 ADX bars, and 5M straddle bars.
    HISTORY_RETENTION_SECONDS = max(
        2400,
        int(os.getenv("HISTORY_RETENTION_SECONDS", "2400")),
    )

    # 15-minute OI delta comparison window.
    DELTA_OI_15M_SECONDS = int(
        os.getenv("DELTA_OI_15M_SECONDS", "900")
    )

    # Rolling option VWAP uses incremental traded volume from the
    # Angel One FULL-mode feed. Retention must remain longer than this window.
    OPTION_VWAP_WINDOW_SECONDS = int(
        os.getenv("OPTION_VWAP_WINDOW_SECONDS", "600")
    )

    # ---------------------------------------------------------
    # Dual-VWAP & ATM Straddle Chop Filter
    # ---------------------------------------------------------
    SPOT_EMA_PERIOD = int(
        os.getenv("SPOT_EMA_PERIOD", "20")
    )

    SPOT_ADX_PERIOD = int(
        os.getenv("SPOT_ADX_PERIOD", "14")
    )

    SPOT_ADX_MIN = float(
        os.getenv("SPOT_ADX_MIN", "18.0")
    )

    OPTION_MIN_RVOL_RATIO = float(
        os.getenv("OPTION_MIN_RVOL_RATIO", "1.0")
    )

    # Option 10M VWAP over-extension caps (percentage above 10M VWAP)
    OPTION_VWAP_MAX_EXTENSION_PCT = float(
        os.getenv("OPTION_VWAP_MAX_EXTENSION_PCT", "20.0")
    )

    OPTION_VWAP_HIGH_RVOL_MAX_EXTENSION_PCT = float(
        os.getenv("OPTION_VWAP_HIGH_RVOL_MAX_EXTENSION_PCT", "22.0")
    )

    OPTION_VWAP_HIGH_RVOL_THRESHOLD = float(
        os.getenv("OPTION_VWAP_HIGH_RVOL_THRESHOLD", "2.0")
    )

    # Early-momentum ORB range bypass (requires strong option RVOL + OI/bias)
    ORB_EARLY_MOMENTUM_BYPASS_ENABLED = (
        os.getenv("ORB_EARLY_MOMENTUM_BYPASS_ENABLED", "true")
        .strip()
        .lower()
        in ("1", "true", "yes", "on")
    )

    ORB_EARLY_MOMENTUM_MIN_RVOL = float(
        os.getenv("ORB_EARLY_MOMENTUM_MIN_RVOL", "1.5")
    )

    STRADDLE_DECAY_BLOCK_ENABLED = (
        os.getenv("STRADDLE_DECAY_BLOCK_ENABLED", "true")
        .strip()
        .lower()
        in ("1", "true", "yes", "on")
    )

    # ---------------------------------------------------------
    # Strike Selection & Risk Sizing (Upgrade 5)
    # ---------------------------------------------------------
    NIFTY_LOT_SIZE = int(
        os.getenv("NIFTY_LOT_SIZE", "65")
    )

    DEFAULT_LOTS = int(
        os.getenv("DEFAULT_LOTS", "1")
    )

    MAX_OPTION_SL_PCT = float(
        os.getenv("MAX_OPTION_SL_PCT", "0.15")
    )

    # ---------------------------------------------------------
    # Authentication safety
    # ---------------------------------------------------------
    RELOGIN_INTERVAL_SECONDS = int(
        os.getenv(
            "RELOGIN_INTERVAL_SECONDS",
            str(6 * 3600),
        )
    )

    # ---------------------------------------------------------
    # Frontend CORS
    # ---------------------------------------------------------
    CORS_ORIGINS = [
        origin.strip()
        for origin in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:5173",
        ).split(",")
        if origin.strip()
    ]

    # ---------------------------------------------------------
    # Signal Engine Weights
    # ---------------------------------------------------------
    SIGNAL_WEIGHT_5M = float(
        os.getenv("SIGNAL_WEIGHT_5M", "25.0")
    )
    SIGNAL_WEIGHT_3M = float(
        os.getenv("SIGNAL_WEIGHT_3M", "25.0")
    )
    SIGNAL_WEIGHT_1M = float(
        os.getenv("SIGNAL_WEIGHT_1M", "20.0")
    )
    SIGNAL_WEIGHT_OI = float(
        os.getenv("SIGNAL_WEIGHT_OI", "15.0")
    )
    SIGNAL_WEIGHT_RVOL = float(
        os.getenv("SIGNAL_WEIGHT_RVOL", "15.0")
    )

    # ---------------------------------------------------------
    # Logging
    # ---------------------------------------------------------
    LOG_LEVEL = os.getenv(
        "LOG_LEVEL",
        "INFO",
    )


settings = Settings()
