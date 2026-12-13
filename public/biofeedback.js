import { decodePolarHeartRate, ExcitementScorer, targetLight } from "./excitement.js";
import { EcgTrace, POLAR_PMD_SERVICE, subscribeEcg } from "./polar-ecg.js";
import { PulseTrend, pulseColor } from "./pulse-trend.js";

const STALE_MS = 5000;
const STALE_MESSAGE = "No fresh RR intervals. Manual control is available.";
const PULSE_BASELINE_MESSAGE = "Rest while H10 measures your baseline.";
const PULSE_WARMTH = { faster: 15, slower: 5 };
const ACTIVE_MESSAGES = {
  brightness: "H10 controls brightness",
  color: "H10 controls color",
  both: "H10 controls color and brightness",
  pulse: "Pulse change controls color",
};

function sameTarget(a, b) {
  return a.brightness === b?.brightness && a.color === b?.color;
}

export class H10Control {
  session = null;
  lastDevice = null;
  message = "Manual control";

  get drivesBrightness() {
    return this.session?.mode === "brightness" || this.session?.mode === "both";
  }

  constructor({ relay, onState, render, refresh }) {
    this.url = new URL("/api/brightness", relay);
    this.url.protocol = this.url.protocol === "https:" ? "wss:" : "ws:";
    this.onState = onState;
    this.render = render;
    this.refresh = refresh;
    this.button = document.getElementById("h10-toggle");
    this.quick = document.getElementById("h10-quick");
    this.status = document.getElementById("h10-status");
    this.readings = document.getElementById("h10-readings");
    this.score = document.getElementById("h10-score");
    this.readingLabel = document.getElementById("h10-reading-label");
    this.target = document.getElementById("h10-target");
    this.mode = document.getElementById("h10-mode");
    this.colorPath = document.getElementById("h10-color-path");
    this.limits = document.getElementById("h10-limits");
    this.pulseSettings = document.getElementById("h10-pulse-settings");
    this.pulseDirection = document.getElementById("h10-pulse-direction");
    this.pulseRange = document.getElementById("h10-pulse-range");
    this.ecg = new EcgTrace(document.getElementById("h10-ecg"), document.getElementById("h10-ecg-value"),
      document.getElementById("h10-ecg-status"));
    this.floor = document.getElementById("h10-floor");
    this.ceiling = document.getElementById("h10-ceiling");
    for (const input of [this.floor, this.ceiling, this.pulseRange]) {
      input.addEventListener("input", () => this.render());
    }
    this.mode.addEventListener("change", () => this.render());
    this.pulseDirection.addEventListener("change", () => {
      const fullScale = String(PULSE_WARMTH[this.pulseDirection.value]);
      if (this.pulseRange.value === this.pulseRange.defaultValue) this.pulseRange.value = fullScale;
      this.pulseRange.defaultValue = fullScale;
      this.render();
    });
    for (const button of this.quick.children) {
      button.addEventListener("click", () => this.startPulsePreset(button.value));
    }
    this.button.addEventListener("click", () => {
      if (this.session) this.stop("Manual control", true);
      else void this.start();
    });
    window.addEventListener("pagehide", () => this.stop());
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && this.session) this.isFresh(this.session);
    });
  }

  update(enabled, support, colorSupported, busy) {
    const active = Boolean(this.session);
    this.mode.parentElement.hidden = !colorSupported;
    this.mode.disabled = active || !colorSupported;
    if (!active && !colorSupported) this.mode.value = "brightness";
    const mode = this.session?.mode ?? this.mode.value;
    const pulseMode = mode === "pulse";
    this.pulseSettings.hidden = !pulseMode;
    this.colorPath.hidden = mode === "brightness" || pulseMode;
    this.limits.hidden = mode === "color" || pulseMode;
    let hint = this.message;
    const valid = pulseMode ? this.pulseRange.validity.valid
      : mode === "color" || (this.floor.validity.valid && this.ceiling.validity.valid
      && this.floor.valueAsNumber <= this.ceiling.valueAsNumber);
    if (!active) {
      if (!navigator.bluetooth || !window.isSecureContext) {
        hint = "Use Chrome with Web Bluetooth on HTTPS or localhost.";
        if (window.isSecureContext && /Linux/.test(navigator.platform)) {
          hint = "Enable Web Bluetooth in Chrome for Linux to connect.";
        }
      }
      else if (support === "install") hint = "Install the local server’s H10 dependency to connect.";
      else if (support === "gen1") hint = "H10 control requires a Gen2+ light or the demo bulb.";
      else if (!valid) hint = pulseMode ? "Choose a whole number from 3 to 40 bpm."
        : "Choose 0–100%, with the floor at or below the ceiling.";
    }
    const unavailable = !enabled || busy || support !== "ready" || !navigator.bluetooth || !window.isSecureContext;
    this.button.disabled = !active && (unavailable || !valid);
    this.quick.hidden = !colorSupported;
    for (const button of this.quick.children) {
      button.disabled = !colorSupported || (!active && unavailable);
      const pressed = String(active && pulseMode && button.value === this.pulseDirection.value
        && this.pulseRange.valueAsNumber === PULSE_WARMTH[button.value]);
      if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
    }
    const label = active ? "Stop H10" : "Connect H10";
    if (this.button.textContent !== label) this.button.textContent = label;
    if (this.status.textContent !== hint) this.status.textContent = hint;
    this.readings.hidden = !this.session?.connected;
    if (!this.readings.hidden) {
      const { score, latest, pulse } = this.session;
      const readingLabel = pulseMode ? "Pulse change" : "Excitometer";
      if (this.readingLabel.textContent !== readingLabel) this.readingLabel.textContent = readingLabel;
      let value = score?.toFixed(2) ?? "Calibrating…";
      if (pulse) {
        const change = Math.round(pulse.changeBpm);
        value = pulse.baselineBpm === null ? `${Math.ceil(pulse.baselineRemainingMs / 1000)} s to baseline`
          : `${change > 0 ? "+" : ""}${change} bpm`;
      }
      if (this.score.textContent !== value) this.score.textContent = value;
      const parts = [];
      if (latest?.brightness !== undefined) parts.push(`${latest.brightness}%`);
      if (latest?.color) parts.push(latest.color.toUpperCase());
      const target = parts.length ? `Lamp target ${parts.join(" · ")}` : "";
      if (this.target.textContent !== target) this.target.textContent = target;
      this.target.hidden = !target;
    }
    this.floor.disabled = this.ceiling.disabled = active;
    this.pulseSettings.disabled = active;
  }

  startPulsePreset(direction) {
    const s = this.session;
    if (s && !this.isFresh(s)) return;
    const fullScale = PULSE_WARMTH[direction];
    this.mode.value = "pulse";
    this.pulseDirection.value = direction;
    this.pulseRange.defaultValue = this.pulseRange.value = String(fullScale);
    if (!s) {
      void this.start({ reuseDevice: true });
      return;
    }

    if (s.pulse) {
      s.pulse.configure(direction, fullScale);
      if (s.latest) {
        s.latest = { color: pulseColor(s.pulse.level) };
        this.sendLatest(s);
      }
    } else {
      s.mode = "pulse";
      s.pulse = new PulseTrend(direction, fullScale);
      s.latest = undefined;
      if (s.connected) this.message = PULSE_BASELINE_MESSAGE;
    }
    this.render();
  }

  stop(message = "Manual control", refresh = false) {
    const s = this.session;
    if (!s) return;
    this.session = null;
    clearTimeout(s.staleTimer);
    clearTimeout(s.relayTimer);
    s.events.abort();
    this.ecg.clear();
    s.socket?.close();
    if (s.device?.gatt.connected) s.device.gatt.disconnect();
    this.message = message;
    this.render();
    if (refresh) this.refresh();
  }

  isFresh(s) {
    if (s !== this.session) return false;
    if (s.deadline && performance.now() >= s.deadline) {
      this.stop(STALE_MESSAGE, true);
      return false;
    }
    return true;
  }

  armStale(s) {
    s.deadline = performance.now() + STALE_MS;
    clearTimeout(s.staleTimer);
    s.staleTimer = setTimeout(() => {
      if (s === this.session) this.stop(STALE_MESSAGE, true);
    }, STALE_MS);
  }

  sendLatest(s) {
    if (!this.isFresh(s) || !s.ready || s.inFlight !== null || s.latest === undefined
        || sameTarget(s.latest, s.acknowledged)) return;
    s.inFlight = s.latest;
    s.socket.send(JSON.stringify(s.inFlight));
    s.relayTimer = setTimeout(() => {
      if (s === this.session) this.stop("Bulb acknowledgment timed out. Manual control is available.", true);
    }, 6000);
  }

  openRelay(s) {
    const socket = s.socket = new WebSocket(this.url);
    const options = { signal: s.events.signal };
    s.relayTimer = setTimeout(() => {
      if (s === this.session) this.stop("Local light relay timed out.", true);
    }, 12000);
    socket.addEventListener("message", (event) => {
      if (!this.isFresh(s)) return;
      const frame = JSON.parse(event.data);
      if (frame.type === "state") {
        this.onState(frame.state);
        return;
      }
      if (frame.type === "error") {
        this.stop(frame.message, true);
        return;
      }
      if (frame.type === "ready" || (frame.type === "ack" && s.inFlight && sameTarget(s.inFlight, frame))) {
        clearTimeout(s.relayTimer);
        const { type, ...patch } = frame;
        s.ready = true;
        s.acknowledged = patch;
        s.inFlight = null;
        this.sendLatest(s);
        this.onState(patch);
      }
    }, options);
    socket.addEventListener("close", (event) => this.stop(
      event.reason || "Local light relay disconnected. Check Lamplight and reconnect.", true), options);
    socket.addEventListener("error", () => this.stop("Could not reach the local light relay.", true), options);
  }

  async start({ reuseDevice = false } = {}) {
    const mode = this.mode.value;
    const s = this.session = {
      events: new AbortController(), inFlight: null, mode,
      floor: this.floor.valueAsNumber, ceiling: this.ceiling.valueAsNumber,
    };
    if (mode === "pulse") s.pulse = new PulseTrend(this.pulseDirection.value, this.pulseRange.valueAsNumber);
    else s.scorer = new ExcitementScorer();
    this.message = "Connecting to Polar H10…";
    this.render();
    const remembered = reuseDevice ? this.lastDevice : null;
    try {
      const device = remembered ?? await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: "Polar H10", services: ["heart_rate"] }],
        optionalServices: [POLAR_PMD_SERVICE],
      });
      if (s !== this.session) return;
      s.device = device;
      const options = { signal: s.events.signal };
      device.addEventListener("gattserverdisconnected", () => this.stop("H10 disconnected. Manual control is available.", true), options);
      const gatt = await device.gatt.connect();
      if (s !== this.session) {
        if (this.session?.device !== device) gatt.disconnect();
        return;
      }
      const service = await gatt.getPrimaryService("heart_rate");
      const measurement = await service.getCharacteristic("heart_rate_measurement");
      if (s !== this.session) return;
      this.message = s.pulse ? PULSE_BASELINE_MESSAGE : "Calibrating";
      measurement.addEventListener("characteristicvaluechanged", ({ target }) => {
        if (!this.isFresh(s)) return;
        const { rrIntervalsMs, contact } = decodePolarHeartRate(target.value);
        if (s.pulse && contact === false) {
          s.pulse.interrupt();
          s.latest = undefined;
          this.message = "Check H10 strap contact";
          this.render();
          return;
        }
        const accepted = s.pulse ? s.pulse.push(rrIntervalsMs) : rrIntervalsMs.some((rr) => rr > 0);
        if (!accepted) return;
        this.armStale(s);
        if (s.pulse) {
          if (s.pulse.baselineBpm !== null) s.latest = { color: pulseColor(s.pulse.level) };
        } else {
          const score = s.scorer.push(rrIntervalsMs);
          if (score === undefined) return;
          s.score = score;
          s.latest = targetLight(score, s.mode, s.floor, s.ceiling);
        }
        this.message = s.latest ? ACTIVE_MESSAGES[s.mode] : PULSE_BASELINE_MESSAGE;
        this.sendLatest(s);
        this.render();
      }, options);
      await measurement.startNotifications();
      if (s !== this.session) return;
      this.lastDevice = device;
      s.connected = true;
      this.openRelay(s);
      this.render();
      if (!s.deadline) this.armStale(s);
      const ecg = new AbortController();
      void subscribeEcg(gatt, AbortSignal.any([s.events.signal, ecg.signal]), samples => this.ecg.push(samples))
        .catch(() => {
          ecg.abort();
          if (s === this.session) this.ecg.clear("ECG unavailable. Reconnect H10 to try again.");
        });
    } catch (error) {
      if (s !== this.session) return;
      if (remembered) this.lastDevice = null;
      this.stop(error.name === "NotFoundError"
        ? "No H10 selected or its heart-rate service is unavailable."
        : "Could not start H10 control. Check Bluetooth and reconnect.", true);
    }
  }
}
