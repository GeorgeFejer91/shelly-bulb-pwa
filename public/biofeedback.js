import { decodePolarHeartRate, ExcitementScorer, targetLight } from "./excitement.js";
import { EcgTrace, POLAR_PMD_SERVICE, subscribeEcg } from "./polar-ecg.js";
import { PulseTrend, pulseColor } from "./pulse-trend.js";

const STALE_MS = 5000;
const STALE_MESSAGE = "No fresh RR intervals. Manual control is available.";
const PULSE_BASELINE_MESSAGE = "Rest while H10 measures your baseline.";
const ACTIVE_MESSAGES = {
  brightness: "H10 controls brightness",
  color: "H10 controls color",
  both: "H10 controls color and brightness",
  faster: "Faster pulse makes the light warmer",
  slower: "Slower pulse makes the light warmer",
};

function mapsPulse(mapping) {
  return mapping === "faster" || mapping === "slower";
}

function mapsBrightness(mapping) {
  return mapping === "brightness" || mapping === "both";
}

function sameTarget(a, b) {
  return a.brightness === b?.brightness && a.color === b?.color;
}

export class H10Control {
  session = null;
  lastDevice = null;
  message = "Manual control";

  get drivesBrightness() {
    return mapsBrightness(this.session?.mapping);
  }

  constructor({ relay, onState, render, refresh }) {
    this.url = new URL("/api/brightness", relay);
    this.url.protocol = this.url.protocol === "https:" ? "wss:" : "ws:";
    this.onState = onState;
    this.render = render;
    this.refresh = refresh;
    this.heading = document.getElementById("h10-title");
    this.stopButton = document.getElementById("h10-stop");
    this.buttons = [...document.querySelectorAll("#h10-mappings button")];
    this.status = document.getElementById("h10-status");
    this.readings = document.getElementById("h10-readings");
    this.score = document.getElementById("h10-score");
    this.readingLabel = document.getElementById("h10-reading-label");
    this.target = document.getElementById("h10-target");
    this.limits = document.getElementById("h10-limits");
    this.pulseSettings = document.getElementById("h10-pulse-settings");
    this.pulseRanges = {
      faster: document.getElementById("h10-faster-range"),
      slower: document.getElementById("h10-slower-range"),
    };
    this.ecg = new EcgTrace(document.getElementById("h10-ecg"), document.getElementById("h10-ecg-value"),
      document.getElementById("h10-ecg-status"));
    this.floor = document.getElementById("h10-floor");
    this.ceiling = document.getElementById("h10-ceiling");
    for (const input of [this.floor, this.ceiling, ...Object.values(this.pulseRanges)]) {
      input.addEventListener("input", () => this.render());
    }
    for (const button of this.buttons) {
      button.addEventListener("click", () => this.chooseMapping(button.value));
    }
    this.stopButton.addEventListener("click", () => this.stop("Manual control", true));
    window.addEventListener("pagehide", () => this.stop());
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && this.session) this.isFresh(this.session);
    });
  }

  update(enabled, support, colorSupported, busy) {
    const s = this.session;
    const active = Boolean(s);
    const pulseMode = mapsPulse(s?.mapping);
    this.pulseSettings.hidden = !colorSupported;
    this.stopButton.parentElement.hidden = !active;
    let hint = this.message;
    const validLimits = this.floor.validity.valid && this.ceiling.validity.valid
      && this.floor.valueAsNumber <= this.ceiling.valueAsNumber;
    if (!active) {
      if (!navigator.bluetooth || !window.isSecureContext) {
        hint = "Use Chrome with Web Bluetooth on HTTPS or localhost.";
        if (window.isSecureContext && /Linux/.test(navigator.platform)) {
          hint = "Enable Web Bluetooth in Chrome for Linux to connect.";
        }
      }
      else if (support === "install") hint = "Install the local server’s H10 dependency to connect.";
      else if (support === "gen1") hint = "H10 control requires a Gen2+ light or the demo bulb.";
      else if (!validLimits) hint = "Choose 0–100%, with the floor at or below the ceiling.";
      else if (colorSupported && Object.values(this.pulseRanges).some(input => !input.validity.valid)) {
        hint = "Choose a whole number from 3 to 40 bpm for full warmth.";
      }
    }
    const unavailable = !enabled || busy || support !== "ready" || !navigator.bluetooth || !window.isSecureContext;
    for (const button of this.buttons) {
      const { value } = button;
      const valid = mapsBrightness(value) ? validLimits : this.pulseRanges[value]?.validity.valid ?? true;
      button.hidden = value !== "brightness" && !colorSupported;
      button.disabled = button.hidden || !valid || (!active && unavailable);
      const pressed = String(s?.mapping === value);
      if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
    }
    if (this.status.textContent !== hint) this.status.textContent = hint;
    this.readings.hidden = !s?.connected;
    if (!this.readings.hidden) {
      const { score, latest, pulse } = s;
      const readingLabel = pulseMode ? "Pulse change" : "Excitometer";
      if (this.readingLabel.textContent !== readingLabel) this.readingLabel.textContent = readingLabel;
      let value = score?.toFixed(2) ?? "Calibrating…";
      if (pulseMode) {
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
    this.limits.disabled = active;
    this.pulseSettings.disabled = active;
  }

  chooseMapping(mapping) {
    const s = this.session;
    if (!s) {
      void this.start(mapping);
      return;
    }
    if (!this.isFresh(s) || s.mapping === mapping) return;
    this.selectMapping(s, mapping);
    this.updateTarget(s);
  }

  selectMapping(s, mapping) {
    s.mapping = mapping;
    if (mapsPulse(mapping)) {
      const fullScale = this.pulseRanges[mapping].valueAsNumber;
      if (s.pulse) s.pulse.configure(mapping, fullScale);
      else s.pulse = new PulseTrend(mapping, fullScale);
    } else if (s.pulse?.baselineBpm === null) {
      s.pulse = null;
    }
  }

  updateTarget(s) {
    s.latest = undefined;
    if (s.connected) {
      if (s.contact === false) this.message = "Check H10 strap contact";
      else if (mapsPulse(s.mapping)) {
        if (s.pulse.baselineBpm === null) this.message = PULSE_BASELINE_MESSAGE;
        else if (performance.now() - s.pulseAt < STALE_MS) s.latest = { color: pulseColor(s.pulse.level) };
        else this.message = "Waiting for usable beat intervals";
      } else if (s.score === undefined) this.message = "Calibrating";
      else s.latest = targetLight(s.score, s.mapping, s.floor, s.ceiling);
      if (s.latest) this.message = ACTIVE_MESSAGES[s.mapping];
      this.sendLatest(s);
    }
    this.render();
  }

  stop(message = "Manual control", refresh = false) {
    const s = this.session;
    if (!s) return;
    const focused = document.activeElement;
    this.session = null;
    clearTimeout(s.staleTimer);
    clearTimeout(s.relayTimer);
    s.events.abort();
    this.ecg.clear();
    s.socket?.close();
    if (s.device?.gatt.connected) s.device.gatt.disconnect();
    this.message = message;
    this.render();
    if (focused === this.stopButton || this.readings.contains(focused)) this.heading.focus();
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

  async start(mapping) {
    const s = this.session = {
      events: new AbortController(), inFlight: null, scorer: new ExcitementScorer(), pulseAt: -Infinity,
      floor: this.floor.valueAsNumber, ceiling: this.ceiling.valueAsNumber,
    };
    this.selectMapping(s, mapping);
    this.message = "Connecting to Polar H10…";
    this.render();
    const remembered = this.lastDevice;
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
      measurement.addEventListener("characteristicvaluechanged", ({ target }) => {
        if (!this.isFresh(s)) return;
        const { rrIntervalsMs, contact } = decodePolarHeartRate(target.value);
        s.contact = contact;
        if (contact === false) {
          s.pulse?.interrupt();
          s.pulseAt = -Infinity;
          this.updateTarget(s);
          return;
        }
        if (!rrIntervalsMs.some(rr => rr > 0)) return;
        s.score = s.scorer.push(rrIntervalsMs) ?? s.score;
        const pulseAccepted = s.pulse?.push(rrIntervalsMs);
        if (pulseAccepted) s.pulseAt = performance.now();
        if (mapsPulse(s.mapping) && !pulseAccepted) return;
        this.armStale(s);
        this.updateTarget(s);
      }, options);
      await measurement.startNotifications();
      if (s !== this.session) return;
      this.lastDevice = device;
      s.connected = true;
      this.openRelay(s);
      if (!s.deadline) this.armStale(s);
      this.updateTarget(s);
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
