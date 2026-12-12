"""Run a finite brightness wave on the relay, independently of the phone."""

import math
import threading
import time

from shelly import BulbError, integer_between


def validate_profile(profile):
    fields = {"name", "low", "high", "period", "cycles"}
    if not isinstance(profile, dict) or profile.keys() != fields:
        raise BulbError("Supply a name, brightness range, cycle length and number of cycles.", 400)
    name = profile["name"]
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 60:
        raise BulbError("Use a profile name of 1–60 characters.", 400)
    if not (integer_between(profile["low"], 0, 99) and integer_between(profile["high"], 1, 100)
            and profile["low"] < profile["high"]):
        raise BulbError("Choose a minimum below the maximum, between 0% and 100%.", 400)
    if not integer_between(profile["period"], 4, 600) or not integer_between(profile["cycles"], 1, 100):
        raise BulbError("Use 4–600 seconds per cycle and 1–100 cycles.", 400)
    return profile | {"name": name.strip()}


class SinePlayer:
    """Start, finish and status are called under the server's bulb lock."""

    step = 0.5

    def __init__(self, lock):
        self.lock = lock
        self.cancel = None
        self.status = {"state": "idle"}

    def start(self, bulb, profile):
        profile = validate_profile(profile)
        if self.cancel:
            raise BulbError("Stop the current profile before starting another.", 409)
        before = bulb.read()
        self.original = {"on": before["on"], "brightness": before["brightness"]}
        self.bulb = bulb
        cancel = self.cancel = threading.Event()
        self.status = {"state": "running", "profile": profile}
        try:
            bulb.set_wave_level(True, profile["low"])
            threading.Thread(target=self._play, args=(cancel, profile), daemon=True).start()
        except Exception:
            self.finish("error", "Could not start the profile.")
            raise

    def finish(self, state="stopped", message=None):
        if not self.cancel:
            return
        self.cancel.set()
        self.cancel = None
        self.status = self.status | {"state": state}
        if message:
            self.status["message"] = message
        try:
            self.bulb.set_wave_level(self.original["on"], self.original["brightness"])
        except BulbError:
            self.status.update(state="error", message="Could not restore the bulb. Check its connection.")

    def _play(self, cancel, profile):
        low, high, period = (profile[key] for key in ("low", "high", "period"))
        duration = period * profile["cycles"]
        start = time.monotonic() + self.step  # Allow the bulb to reach the trough first.
        deadline = start
        while not cancel.wait(max(0, deadline - time.monotonic())):
            with self.lock:
                if self.cancel is not cancel:
                    return
                elapsed = time.monotonic() - start
                if elapsed >= duration:
                    self.finish("complete")
                    return
                # Target the end of the next fade. Skip expired samples on a slow LAN.
                next_tick = min(duration, (math.floor(elapsed / self.step) + 1) * self.step)
                fraction = (1 - math.cos(math.tau * next_tick / period)) / 2
                level = round(low + (high - low) * fraction)
                try:
                    self.bulb.set_wave_level(True, level)
                except BulbError as exc:
                    self.finish("error", str(exc))
                    return
                deadline = start + next_tick
