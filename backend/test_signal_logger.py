from app.signal_logger import SignalLogger

logger = SignalLogger()

logger.log_signal(
    timestamp="2026-08-31 09:15:00",
    strike=24200,
    option_type="CE",
    token="12345",
    ltp=125.50,
    oi=150000,
    volume=25000,

    instant={
        "signal": "LONG_BUILDUP",
        "priceChange": 5.50,
        "oiChange": 12000,
    },

    one_min={
        "signal": "LONG_BUILDUP",
        "priceChange": 4.25,
        "oiChange": 9000,
    },

    five_min={
        "signal": "LONG_BUILDUP",
        "priceChange": 8.75,
        "oiChange": 18000,
    },

    oi_event={
        "event": "LONG_BUILDUP",
        "strength": 80,
        "confidence": 85,
        "reason": "Price and OI increased together",
    },
)

print("SIGNAL_LOG_TEST_OK")
