import logging
import tempfile
import unittest
from pathlib import Path

import logzero

from .log_redaction import REDACTED, install_log_redaction


class LogRedactionTests(unittest.TestCase):
    def test_redacts_secrets_in_stdlib_and_logzero_file_output(self):
        fake_jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.FAKE_SIGNATURE_VALUE"
        fake_api_key = "FAKE_API_KEY_98765"
        fake_client_id = "FAKECL999"
        fake_mpin = "1234"
        fake_totp = "654321"
        fake_local_ip = "192.0.2.10"
        fake_public_ip = "198.51.100.20"
        fake_mac = "AA:BB:CC:DD:EE:FF"
        fake_refresh = "FAKE_REFRESH_TOKEN_XYZ"
        fake_feed = "FAKE_FEED_TOKEN_ABC"

        with tempfile.TemporaryDirectory() as tmpdir:
            stdlib_log = Path(tmpdir) / "stdlib.log"
            smartapi_log = Path(tmpdir) / "smartapi_app.log"

            test_logger = logging.getLogger("oi_app.test_redaction")
            test_logger.setLevel(logging.INFO)
            file_handler = logging.FileHandler(stdlib_log, encoding="utf-8")
            test_logger.addHandler(file_handler)

            logzero.logfile(str(smartapi_log), loglevel=logging.ERROR)

            try:
                install_log_redaction(
                    extra_secrets=(
                        fake_api_key,
                        fake_client_id,
                        fake_mpin,
                        fake_totp,
                        fake_refresh,
                        fake_feed,
                    )
                )

                headers = {
                    "Content-type": "application/json",
                    "Authorization": f"Bearer {fake_jwt}",
                    "X-PrivateKey": fake_api_key,
                    "X-ClientLocalIP": fake_local_ip,
                    "X-ClientPublicIP": fake_public_ip,
                    "X-MACAddress": fake_mac,
                }
                params = {
                    "clientcode": fake_client_id,
                    "password": fake_mpin,
                    "totp": fake_totp,
                    "refreshToken": fake_refresh,
                    "feedToken": fake_feed,
                }

                test_logger.error("Headers: %s, Request: %s", headers, params)
                logzero.logger.error(
                    f"Error occurred while making a POST request. Headers: {headers}, Request: {params}"
                )

                file_handler.flush()
                for handler in logzero.logger.handlers:
                    handler.flush()
            finally:
                test_logger.removeHandler(file_handler)
                file_handler.close()
                for handler in list(logzero.logger.handlers):
                    if getattr(handler, "baseFilename", None) == str(smartapi_log):
                        logzero.logger.removeHandler(handler)
                        handler.close()

            for log_path in (stdlib_log, smartapi_log):
                content = log_path.read_text(encoding="utf-8")
                self.assertIn(REDACTED, content)
                for secret in (
                    fake_jwt,
                    fake_api_key,
                    fake_client_id,
                    fake_mpin,
                    fake_totp,
                    fake_local_ip,
                    fake_public_ip,
                    fake_mac,
                    fake_refresh,
                    fake_feed,
                ):
                    self.assertNotIn(secret, content, f"Secret leaked in {log_path.name}")


if __name__ == "__main__":
    unittest.main()
