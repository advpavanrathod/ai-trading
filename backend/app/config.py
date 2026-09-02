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
    # Must cover the 5-minute calculation window.
    HISTORY_RETENTION_SECONDS = int(
        os.getenv("HISTORY_RETENTION_SECONDS", "1200")
    )

    # Rolling option VWAP uses incremental traded volume from the
    # Angel One FULL-mode feed. Retention must remain longer than this window.
    OPTION_VWAP_WINDOW_SECONDS = int(
        os.getenv("OPTION_VWAP_WINDOW_SECONDS", "600")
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
    CORS_ORIGINS = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173",
    ).split(",")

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
