"""Regression tests for waveform ownership and restoration."""
import threading
import time
import unittest

from server import Server
from shelly import BulbError, DemoBulb
from sine_profile import validate_profile


PROFILE = {"name": "Evening", "low": 4, "high": 64, "period": 4, "cycles": 1}


class SineProfileTest(unittest.TestCase):
    def setUp(self):
        self.bulb = DemoBulb()
        self.server = Server("127.0.0.1", 0, self.bulb, None)
        self.addCleanup(self.server.server_close)

    def send(self, path, body):
        return self.server.handle_bulb("POST", path, body)

    def test_strict_settings(self):
        for invalid in ({"low": True}, {"high": 3}, {"period": -1}, {"cycles": 0}, {"name": "   "},
                        {"unknown": 2}):
            with self.subTest(invalid=invalid), self.assertRaises(BulbError):
                validate_profile(PROFILE | invalid)
        self.assertEqual(validate_profile(PROFILE | {"low": 0})["low"], 0)

    def test_stop_restores_original_off_state_and_color(self):
        original = self.bulb.update({"on": False, "mode": "color", "color": "#63a5de", "brightness": 21})
        self.assertEqual(self.send("/api/profile", PROFILE)["state"], "running")
        self.assertTrue(self.bulb.read()["on"])
        with self.assertRaises(BulbError):
            self.send("/api/profile", PROFILE)
        self.assertEqual(self.send("/api/profile", {"stop": True})["state"], "stopped")
        self.assertEqual(self.bulb.read(), original)

    def test_manual_takeover_prevents_late_profile_writes(self):
        self.send("/api/profile", PROFILE)
        self.send("/api/bulb", {"brightness": 88})
        time.sleep(0.55)
        self.assertEqual(self.bulb.read()["brightness"], 88)
        self.assertEqual(self.server.player.status["state"], "stopped")

    def test_switch_restores_previous_bulb(self):
        original = self.bulb.read()
        self.send("/api/profile", PROFILE)
        self.send("/api/connection", {"demo": True})
        self.assertEqual(self.bulb.read(), original)
        self.assertIsNot(self.bulb, self.server.bulb)
        self.assertEqual(self.server.player.status["state"], "idle")

    def test_failed_sample_records_error_and_releases_the_lamp(self):
        original = self.bulb.read()
        restored = threading.Event()
        write = self.bulb.set_wave_level

        def fail_second(on, brightness):
            if brightness not in (PROFILE["low"], original["brightness"]):
                raise BulbError("Disconnected during playback")
            write(on, brightness)
            if brightness == original["brightness"]:
                restored.set()

        self.bulb.set_wave_level = fail_second
        self.send("/api/profile", PROFILE)
        self.assertTrue(restored.wait(2))
        self.assertEqual(self.server.player.status["state"], "error")
        self.assertEqual(self.bulb.read(), original)
