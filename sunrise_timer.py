"""Schedule and play one two-minute sunrise using the relay's clock."""

import threading
import time

from shelly import BulbError

DURATION = 120
STEP = 2
# Planckian colors at 1090, 1500, 2000 and 2750 K, projected into sRGB.
# The dawn study's 5-, 15- and 30-minute measurements map to 20, 60 and 120 s.
COLORS = (
    (0, (255, 49, 0)),
    (20, (255, 49, 0)),
    (60, (255, 102, 0)),
    (90, (255, 139, 22)),
    (DURATION, (255, 174, 92)),
)


def sunrise_settings(elapsed, bulb_state):
    progress = elapsed / DURATION
    settings = {"on": True, "brightness": round(100 ** (progress ** 1.6))}
    limits = bulb_state["temperatureRange"]
    if bulb_state["color"] is not None and (elapsed < DURATION or not limits):
        for (start, first), (end, last) in zip(COLORS, COLORS[1:]):
            if elapsed <= end:
                fraction = (elapsed - start) / (end - start)
                rgb = bytes(round(a + (b - a) * fraction) for a, b in zip(first, last))
                return settings | {"mode": "color", "color": "#" + rgb.hex()}
    if limits:
        settings.update(mode="white", temperature=max(limits[0], min(2750, limits[1])))
    return settings


class SunriseTimer:
    """Commands and bulb writes share the relay's bulb lock."""

    def __init__(self, lock, prepare_bulb):
        self.lock = lock
        self.prepare_bulb = prepare_bulb
        self.cancel = None
        self.status = {"state": "idle"}

    def schedule(self, bulb, at):
        now = time.time()
        if type(at) is not int or not now < at <= now + 48 * 3600:
            raise BulbError("Choose a start time within the next 48 hours.", 400)
        if self.status["state"] == "running":
            raise BulbError("Stop the current sunrise before scheduling another.", 409)
        self.stop()
        cancel = self.cancel = threading.Event()
        self.status = {"state": "scheduled", "at": at}
        threading.Thread(target=self._run, args=(cancel, bulb, at), daemon=True).start()

    def stop(self, state="canceled", message=None):
        if self.cancel is None:
            return
        self.cancel.set()
        self.cancel = None
        self.status = {**self.status, "state": state}
        if message:
            self.status["message"] = message

    def stop_playback(self):
        if self.status["state"] == "running":
            self.stop()

    def _run(self, cancel, bulb, at):
        remaining = at - time.time()
        while remaining > 0:
            if cancel.wait(min(remaining, 1)):
                return
            remaining = at - time.time()

        with self.lock:
            if self.cancel is not cancel:
                return
            if time.time() - at >= 60:
                self.stop("error", "Sunrise was missed while the relay was unavailable.")
                return
            try:
                self.prepare_bulb()
                bulb_state = bulb.read()
                self.status = {**self.status, "state": "running"}
                previous = sunrise_settings(0, bulb_state)
                bulb.update(previous)
            except BulbError as exc:
                self.stop("error", str(exc))
                return
            start = time.monotonic()

        elapsed = STEP
        while not cancel.wait(max(0, start + elapsed - time.monotonic())):
            with self.lock:
                if self.cancel is not cancel:
                    return
                # Skip expired samples if a device write or lock acquisition ran long.
                elapsed = min(DURATION, max(elapsed, time.monotonic() - start))
                settings = sunrise_settings(elapsed, bulb_state)
                try:
                    if settings != previous:
                        bulb.update(settings)
                except BulbError as exc:
                    self.stop("error", str(exc))
                    return
                if elapsed == DURATION:
                    self.stop("complete")
                    return
                previous = settings
                elapsed = min(DURATION, (int(elapsed / STEP) + 1) * STEP)
