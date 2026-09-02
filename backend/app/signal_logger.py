import csv
import os
import threading
from datetime import datetime


LOG_DIR = os.path.join(
    os.path.dirname(os.path.dirname(__file__)),
    "logs",
)


class SignalLogger:

    def __init__(self):
        self.lock = threading.Lock()

    def _get_file_path(self):
        date_str = datetime.now().strftime("%Y-%m-%d")

        return os.path.join(
            LOG_DIR,
            f"signal_log_{date_str}.csv",
        )

    def log_signal(
        self,
        *,
        timestamp,
        strike,
        option_type,
        token,
        ltp,
        oi,
        volume,
        instant,
        one_min,
        five_min,
        oi_event,
    ):

        os.makedirs(
            LOG_DIR,
            exist_ok=True,
        )

        file_path = self._get_file_path()

        row = {
            "timestamp": timestamp,
            "strike": strike,
            "optionType": option_type,
            "token": token,
            "ltp": ltp,
            "oi": oi,
            "volume": volume,

            "instantSignal": instant.get("signal"),
            "instantPriceChange": instant.get("priceChange"),
            "instantOIChange": instant.get("oiChange"),

            "oneMinSignal": one_min.get("signal"),
            "oneMinPriceChange": one_min.get("priceChange"),
            "oneMinOIChange": one_min.get("oiChange"),

            "fiveMinSignal": five_min.get("signal"),
            "fiveMinPriceChange": five_min.get("priceChange"),
            "fiveMinOIChange": five_min.get("oiChange"),

            "oiEvent": oi_event.get("event"),
            "oiEventStrength": oi_event.get("strength"),
            "oiEventConfidence": oi_event.get("confidence"),
            "oiEventReason": oi_event.get("reason"),
        }

        fieldnames = list(row.keys())

        with self.lock:

            file_exists = os.path.exists(
                file_path
            )

            with open(
                file_path,
                "a",
                newline="",
                encoding="utf-8",
            ) as file:

                writer = csv.DictWriter(
                    file,
                    fieldnames=fieldnames,
                )

                if not file_exists:
                    writer.writeheader()

                writer.writerow(row)