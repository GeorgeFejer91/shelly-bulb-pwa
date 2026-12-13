import { decodePolarHeartRate, ExcitementScorer, targetLight } from "./excitement.js";
import { EcgTrace, POLAR_PMD_SERVICE, subscribeEcg } from "./polar-ecg.js";

const STALE_MS = 5000;
const STALE_MESSAGE = "No fresh RR intervals. Manual control is available.";
const ACTIVE_MESSAGES = {
  brightness: "H10 controls brightness",
  color: "H10 controls color",
  both: "H10 controls color and brightness",
};

function sameTarget(a, b) {
  return a.brightness === b?.brightness && a.color === b?.color;
}

export class H10Control {
  session = null;
  message = "Manual control";

  constructor({ relay, onState, render, refresh }) {
    this.url = new URL("/api/brightness", relay);
    this.url.protocol = this.url.protocol === "https:" ? "wss:" : "ws:";
    this.onState = onState;
    this.render = render;
    this.refresh = refresh;
    this.button = document.getElementById("h10-toggle");
    this.status = document.getElementById("h10-status");
    this.readings = document.getElementById("h10-readings");
    this.score = document.getElementById("h10-score");
    this.target = document.getElementById("h10-target");
    this.mode = document.getElementById("h10-mode");
    this.colorPath = document.getElementById("h10-color-path");
    this.limits = document.getElementById("h10-limits");
    this.ecg = new EcgTrace(document.getElementById("h10-ecg"), document.getElementById("h10-ecg-value"),
      document.getElementById("h10-ecg-status"));
    this.floor = document.getElementById("h10-floor");
    this.ceiling = document.getElementById("h10-ceiling");
    for (const input of [this.floor, this.ceiling]) {
      input.addEventListener("input", () => this.render());
    }
    this.mode.addEventListener("change", () => this.render());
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
    this.colorPath.hidden = mode === "brightness";
    this.limits.hidden = mode === "color";
    let hint = this.message;
    const valid = mode === "color" || (this.floor.validity.valid && this.ceiling.validity.valid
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
      else if (!valid) hint = "Choose 0–100%, with the floor at or below the ceiling.";
    }
    this.button.disabled = !active && (!enabled || busy || support !== "ready"
      || !valid || !navigator.bluetooth || !window.isSecureContext);
    const label = active ? "Stop H10" : "Connect H10";
    if (this.button.textContent !== label) this.button.textContent = label;
    if (this.status.textContent !== hint) this.status.textContent = hint;
    this.readings.hidden = !this.session?.connected;
    if (!this.readings.hidden) {
      const { score, latest } = this.session;
      const value = score?.toFixed(2) ?? "Calibrating…";
      if (this.score.textContent !== value) this.score.textContent = value;
      const parts = [];
      if (latest?.brightness !== undefined) parts.push(`${latest.brightness}%`);
      if (latest?.color) parts.push(latest.color.toUpperCase());
      const target = parts.length ? `Lamp target ${parts.join(" · ")}` : "";
      if (this.target.textContent !== target) this.target.textContent = target;
      this.target.hidden = !target;
    }
    this.floor.disabled = this.ceiling.disabled = active;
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

  async start() {
    const s = this.session = {
      events: new AbortController(), scorer: new ExcitementScorer(), inFlight: null, mode: this.mode.value,
      floor: this.floor.valueAsNumber, ceiling: this.ceiling.valueAsNumber,
    };
    this.message = "Connecting to Polar H10…";
    this.render();
    try {
      const device = await navigator.bluetooth.requestDevice({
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
      this.message = "Calibrating";
      measurement.addEventListener("characteristicvaluechanged", ({ target }) => {
        if (!this.isFresh(s)) return;
        const { rrIntervalsMs } = decodePolarHeartRate(target.value);
        if (!rrIntervalsMs.some((rr) => rr > 0)) return;
        this.armStale(s);
        const score = s.scorer.push(rrIntervalsMs);
        if (score === undefined) return;
        s.score = score;
        s.latest = targetLight(score, s.mode, s.floor, s.ceiling);
        this.message = ACTIVE_MESSAGES[s.mode];
        this.sendLatest(s);
        this.render();
      }, options);
      await measurement.startNotifications();
      if (s !== this.session) return;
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
      if (s === this.session) this.stop(error.name === "NotFoundError"
        ? "No H10 selected or its heart-rate service is unavailable."
        : "Could not start H10 control. Check Bluetooth and reconnect.", true);
    }
  }
}
