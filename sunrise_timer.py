"""Run the scheduled sunrise and the on-demand daylight effects."""

import math
import threading
import time
from functools import partial

from shelly import BulbError

DURATION = 120
STEP = 2
PHASE_SECONDS = 60
EFFECT_STEP = 0.5
# Planckian colors at 1090, 1500, 2000 and 2750 K, projected into sRGB.
# The dawn study's 5-, 15- and 30-minute measurements map to 20, 60 and 120 s.
COLORS = (
    (0, (255, 49, 0)),
    (20, (255, 49, 0)),
    (60, (255, 102, 0)),
    (90, (255, 139, 22)),
    (DURATION, (255, 174, 92)),
)


def sunrise_settings(elapsed, bulb_state, *, native_white=True):
    progress = elapsed / DURATION
    settings = {"on": True, "brightness": round(100 ** (progress ** 1.6))}
    limits = bulb_state["temperatureRange"]
    if bulb_state["color"] is not None and (elapsed < DURATION or not limits or not native_white):
        for (start, first), (end, last) in zip(COLORS, COLORS[1:]):
            if elapsed <= end:
                fraction = (elapsed - start) / (end - start)
                rgb = bytes(round(a + (b - a) * fraction) for a, b in zip(first, last))
                return settings | {"mode": "color", "color": "#" + rgb.hex()}
    if limits:
        settings.update(mode="white", temperature=max(limits[0], min(2750, limits[1])))
    return settings


def daylight_settings(elapsed, bulb_state, kind):
    daylight_time = elapsed + (PHASE_SECONDS if kind == "sunset" else 0)
    cycle_length = 2 * PHASE_SECONDS
    if daylight_time >= cycle_length:
        return {"on": False}
    # The peak has zero slope, so the fade changes direction without a jump.
    rise_time = min(daylight_time, cycle_length - daylight_time)
    progress = (1 - math.cos(math.pi * rise_time / PHASE_SECONDS)) / 2
    settings = sunrise_settings(DURATION * progress, bulb_state, native_white=False)
    return settings | {"brightness": round(1 + 99 * progress)}


class SunriseTimer:
    """Commands and bulb writes share the relay's bulb lock."""

    def __init__(self, lock, prepare_bulb):
        self.lock = lock
        self.prepare_bulb = prepare_bulb
        self.cancel = None
        self.status = {"state": "idle"}
        self.effect_cancel = None
        self.effect = {"state": "idle"}

    def start_effect(self, bulb, kind):
        if self.effect_cancel or self.status["state"] == "running":
            raise BulbError("Stop the current light effect before starting another.", 409)
        self.prepare_bulb()
        state = bulb.read()
        sample = partial(daylight_settings, bulb_state=state, kind=kind)
        write = partial(bulb.set_daylight, state=state)
        first = sample(0)
        write(first)
        start = time.monotonic()
        cancel = self.effect_cancel = threading.Event()
        self.effect = {"state": "running", "kind": kind}
        duration = PHASE_SECONDS if kind == "sunset" else 2 * PHASE_SECONDS
        threading.Thread(
            target=self._play, args=(cancel, start, first, sample, write, self.stop_effect),
            kwargs={"duration": duration, "step": EFFECT_STEP}, daemon=True,
        ).start()

    def stop_effect(self, state="canceled", message=None):
        if self.effect_cancel is None:
            return
        self.effect_cancel.set()
        self.effect_cancel = None
        self.effect = {**self.effect, "state": state}
        if message:
            self.effect["message"] = message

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
        self.stop_effect()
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
                self.stop_effect()
                self.prepare_bulb()
                bulb_state = bulb.read()
                self.status = {**self.status, "state": "running"}
                sample = partial(sunrise_settings, bulb_state=bulb_state)
                first = sample(0)
                bulb.update(first)
            except BulbError as exc:
                self.stop("error", str(exc))
                return
            start = time.monotonic()

        self._play(cancel, start, first, sample, bulb.update, self.stop, duration=DURATION, step=STEP)

    def _play(self, cancel, start, previous, sample, write, finish, *, duration, step):
        elapsed = step
        while not cancel.wait(max(0, start + elapsed - time.monotonic())):
            with self.lock:
                if cancel.is_set():
                    return
                # Skip expired samples if a device write or lock acquisition ran long.
                elapsed = min(duration, max(elapsed, time.monotonic() - start))
                settings = sample(elapsed)
                try:
                    if settings != previous:
                        write(settings)
                except BulbError as exc:
                    finish("error", str(exc))
                    return
                if elapsed == duration:
                    finish("complete")
                    return
                previous = settings
                elapsed = min(duration, (int(elapsed / step) + 1) * step)
