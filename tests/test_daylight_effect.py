"""Check the daylight ramp's midpoint and its interaction with the timer."""

import threading
import time
import unittest
from unittest.mock import patch

from shelly import DemoBulb
from sunrise_timer import SunriseTimer, daylight_settings


class DaylightEffectTest(unittest.TestCase):
    def test_sunrise_rolls_into_sunset_at_the_same_color_and_level(self):
        bulb = DemoBulb().read()
        rise = [daylight_settings(t, bulb, "sunrise") for t in range(61)]
        fall = [daylight_settings(t, bulb, "sunset") for t in range(61)]
        self.assertEqual(rise[0]["brightness"], 1)
        self.assertEqual(rise[-1], fall[0])
        self.assertEqual(rise[-1]["color"], "#ffae5c")
        self.assertEqual(rise[-1]["brightness"], 100)
        self.assertEqual([frame["brightness"] for frame in rise],
                         sorted(frame["brightness"] for frame in rise))
        self.assertEqual(fall[1:-1], rise[-2:0:-1])
        self.assertEqual(fall[-1], {"on": False})

    def test_stopping_an_effect_preserves_a_pending_sunrise(self):
        bulb = DemoBulb()
        controller = SunriseTimer(threading.Lock(), lambda: None)
        at = int(time.time()) + 600
        with patch("sunrise_timer.threading.Thread.start"):
            with controller.lock:
                controller.schedule(bulb, at)
                controller.start_effect(bulb, "sunrise")
                self.assertEqual(controller.effect["state"], "running")
                controller.stop_playback()
                self.assertEqual(controller.effect["state"], "canceled")
                self.assertEqual(controller.status, {"state": "scheduled", "at": at})
