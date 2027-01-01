import logging
import sys
import tempfile
import unittest
from pathlib import Path

import logzero

from .log_redaction import (
    REDACTED,
    REDACTED_MPIN,
    SecretRedactingFormatter,
    install_log_redaction,
    redact_text,
)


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

    def test_formatter_redacts_exc_info_traceback_and_stack_info(self):
        fake_jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.FAKE_SIG_TRACE"
        fake_mpin = "4829"
        fake_api_key = "FAKE_TRACE_API_KEY_123"
        fake_totp = "918273"

        formatter = SecretRedactingFormatter("%(levelname)s: %(message)s")
        try:
            raise RuntimeError(
                f"SmartAPI error mpin={fake_mpin} Authorization: Bearer {fake_jwt} "
                f"api_key='{fake_api_key}' totp='{fake_totp}'"
            )
        except RuntimeError:
            record = logging.LogRecord(
                name="SmartApi.smartConnect",
                level=logging.ERROR,
                pathname=__file__,
                lineno=1,
                msg="Unhandled SmartAPI failure",
                args=(),
                exc_info=sys.exc_info(),
                stack_info="Stack frame: {'MPIN': '4829', 'password': 'secret_pass'}",
            )

        output = formatter.format(record)
        self.assertIn(REDACTED_MPIN, output)
        self.assertIn(REDACTED, output)
        for secret in (fake_jwt, fake_mpin, fake_api_key, fake_totp, "secret_pass"):
            self.assertNotIn(secret, output, f"Secret leaked in traceback: {secret}")

    def test_mpin_redaction_variants(self):
        cases = [
            ('{"mpin": "1234"}', f'{{"mpin": "{REDACTED_MPIN}"}}'),
            ('{"mpin": 1234}', f'{{"mpin": {REDACTED_MPIN}}}'),
            ('{"MPIN": "987654"}', f'{{"MPIN": "{REDACTED_MPIN}"}}'),
            ("{'mpin_code': '5678'}", f"{{'mpin_code': '{REDACTED_MPIN}'}}"),
            ("{'pin': 4321}", f"{{'pin': {REDACTED_MPIN}}}"),
            ("mpin=1234&clientcode=ABC123", f"mpin={REDACTED_MPIN}&clientcode=ABC123"),
            ("MPIN=654321", f"MPIN={REDACTED_MPIN}"),
            ("mpin_code=2468", f"mpin_code={REDACTED_MPIN}"),
            ("pin=1357", f"pin={REDACTED_MPIN}"),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.assertEqual(redact_text(raw), expected)

    def test_mpin_redaction_avoids_false_positives(self):
        safe_inputs = [
            "spin=100",
            "spin=1234",
            "mapping: 1234",
            "opinion=123456",
            "pinch=4321",
            "kingpin=9876",
        ]
        for text in safe_inputs:
            with self.subTest(text=text):
                self.assertEqual(redact_text(text), text)

    def test_install_attaches_secret_redacting_formatter_to_handlers(self):
        smartapi_logger = logging.getLogger("SmartApi.smartConnect")
        handler = logging.StreamHandler()
        smartapi_logger.addHandler(handler)
        try:
            install_log_redaction()
            self.assertIsInstance(handler.formatter, SecretRedactingFormatter)
        finally:
            smartapi_logger.removeHandler(handler)
            handler.close()


if __name__ == "__main__":
    unittest.main()
