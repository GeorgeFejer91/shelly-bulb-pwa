import { H10Control } from "./biofeedback.js";
import { setupLayout } from "./layout.js";
import { setupProfiles } from "./profiles.js";
import { SliderStream } from "./slider-stream.js";
import { setupSunrise } from "./sunrise.js";

const byId = (id) => document.getElementById(id);
const preview = byId("preview");
const power = byId("power");
const brightness = byId("brightness");
const temperature = byId("temperature");
const color = byId("color");
const appearance = byId("appearance");
const presets = byId("presets");
const refresh = byId("refresh");
const connection = byId("connection");
const install = byId("install");
const connectionDialog = byId("connection-dialog");
const installDialog = byId("install-dialog");
const presetButtons = [...presets.querySelectorAll("button")];
const formatter = new Intl.NumberFormat("en-US");
const colorPresets = [
  { label: "Amber", color: "#ffad51" },
  { label: "Rose", color: "#f77793" },
  { label: "Blue", color: "#7998ff" },
];

let snapshot = null;
let queued = {};
let sending = {};
let request = null;
let reading = null;
let revision = 0;
let connected = false;
let connecting = false;
let installPrompt;
let bulbPoll;

const pages = location.hostname.endsWith(".github.io");
const params = new URLSearchParams(location.search);
const port = Number(params.get("relayPort") || 8765);
const relaySetting = params.get("relay") || "";
const httpsRelay = secureRelayOrigin(relaySetting);
const lanRelay = Boolean(httpsRelay) || privateRelayIp(relaySetting);
const relay = pages
  ? httpsRelay || `http://${lanRelay ? relaySetting : "127.0.0.1"}:${Number.isInteger(port) && port > 0 && port <= 65535 ? port : 8765}`
  : location.origin;
const discoveryOnly = pages || (location.protocol === "http:" && privateRelayIp(location.hostname));

function secureRelayOrigin(value) {
  if (!value.startsWith("https://")) return null;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && url.pathname === "/" && !url.search && !url.hash
        && (privateRelayIp(url.hostname) || url.hostname.endsWith(".local"))) return url.origin;
  } catch {
    // An invalid relay URL falls back to the same-device relay.
  }
  return null;
}

function privateRelayIp(host) {
  if (!/^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(host)) return false;
  const octets = host.split(".").map(Number);
  const [first, second] = octets;
  return octets.every(value => value <= 255)
    && (first === 10 || (first === 172 && second >= 16 && second <= 31)
      || (first === 192 && second === 168) || (first === 169 && second === 254));
}
const sliders = new SliderStream(relay);
if (discoveryOnly) {
  setText(byId("connection-label"), "Find lamps");
  byId("manual-connection").hidden = true;
  byId("address").required = false;
}
const h10 = new H10Control({
  relay, render, refresh: () => { void sync(); },
  onState: (patch) => {
    snapshot = { ...snapshot, ...patch };
    render();
  },
});
const updateProfiles = setupProfiles(profileCommand);
const sunrise = setupSunrise(api, pollBulb);
byId("sine-control").hidden = false;
void setupLayout(document.querySelector("main")).catch(() => {
  // The flex rows still wrap when text measurement is unavailable.
});

async function profileCommand(body) {
  if (connecting || h10.session || Object.keys(queued).length) {
    throw new Error("Finish the current control action, then try again.");
  }
  connecting = true;
  ++revision;
  render();
  try {
    if (request) await request.catch(() => {});
    const sine = await api("/api/profile", body);
    snapshot = { ...snapshot, sine };
  } finally {
    connecting = false;
    render();
    void sync();
  }
}

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function showError(node, message = "") {
  setText(node, message);
  node.hidden = !message;
}

function temperatureColor(value) {
  const anchors = [[2700, [255, 171, 90]], [4400, [255, 223, 180]], [6500, [213, 230, 255]]];
  const [low, high] = value <= anchors[1][0] ? anchors.slice(0, 2) : anchors.slice(1);
  const fraction = Math.max(0, Math.min(1, (value - low[0]) / (high[0] - low[0])));
  return "rgb(" + low[1].map((channel, index) => Math.round(channel + (high[1][index] - channel) * fraction)).join(", ") + ")";
}

function getPresets(state) {
  if (state.mode === "color") return colorPresets;
  const [low, high] = state.temperatureRange;
  return [
    { label: "Warm", temperature: low },
    { label: "Neutral", temperature: Math.round((low + high) / 2) },
    { label: "Cool", temperature: high },
  ];
}

function temperatureLabel(value) {
  return `${formatter.format(value)} K`;
}

function render() {
  const state = snapshot && { ...snapshot, ...sending, ...queued };
  const enabled = connected && !connecting;
  power.disabled = brightness.disabled = !enabled;
  brightness.disabled ||= Boolean(h10.session && h10.session.mode !== "color");
  const waveActive = snapshot?.sine?.state === "running";
  h10.update(enabled && !waveActive, snapshot?.streamSupport, snapshot?.streamColor,
    Boolean(request || reading) || Object.keys(queued).length > 0);
  updateProfiles(snapshot?.sine, enabled && Boolean(snapshot?.sine) && !h10.session &&
    !Object.keys(queued).length, connecting, snapshot?.demo);
  byId("mode-white").disabled = byId("mode-color").disabled = !enabled;
  temperature.disabled = color.disabled = !enabled;

  if (!state) {
    setText(byId("device-detail"), "Waiting for a connection");
    setText(byId("power-detail"), "Bulb unavailable");
    setText(byId("preview-status"), "Unavailable");
    setText(byId("network-status"), "Local server or bulb unavailable");
    return;
  }

  setText(byId("device-name"), state.name);
  setText(byId("device-detail"), state.demo ? "Simulated Shelly bulb" : state.address);
  if (!discoveryOnly) setText(byId("connection-label"), state.demo ? "Connect bulb" : "Connection");
  setText(byId("network-status"), connected
    ? (state.demo ? "Demo mode" : "Connected on local network")
    : "Connection lost");
  setText(byId("preview-status"), connected ? (state.on ? "On" : "Off") : "Last known state");
  setText(byId("power-detail"), state.on ? "Light is on" : "Light is off");
  power.setAttribute("aria-checked", String(state.on));

  brightness.value = state.brightness;
  brightness.style.setProperty("--progress", `${state.brightness}%`);
  brightness.setAttribute("aria-valuetext", `${state.brightness}%`);
  setText(byId("brightness-value"), `${state.brightness}%`);

  const whiteSupported = Boolean(state.temperatureRange);
  const colorSupported = state.color !== null;
  const showWhite = whiteSupported && state.mode === "white";
  const showColor = colorSupported && state.mode === "color";
  appearance.hidden = !(showWhite || showColor);
  byId("mode").hidden = !(whiteSupported && colorSupported);
  byId("white-panel").hidden = !showWhite;
  byId("color-panel").hidden = !showColor;
  byId("mode-white").setAttribute("aria-pressed", String(showWhite));
  byId("mode-color").setAttribute("aria-pressed", String(showColor));

  let tint = "#ffca94";
  let previewValue = "";
  if (showWhite) {
    [temperature.min, temperature.max] = state.temperatureRange;
    temperature.value = state.temperature;
    previewValue = temperatureLabel(state.temperature);
    temperature.setAttribute("aria-valuetext", previewValue);
    setText(byId("temperature-value"), previewValue);
    tint = temperatureColor(state.temperature);
  }
  if (showColor) {
    color.value = state.color;
    tint = state.color;
    previewValue = state.color.toUpperCase();
    setText(byId("color-value"), previewValue);
  }

  preview.dataset.lit = String(state.on && state.brightness > 0);
  preview.style.setProperty("--bulb-color", tint);
  preview.style.setProperty("--brightness", state.brightness / 100);
  setText(byId("preview-value"), previewValue);

  presets.hidden = appearance.hidden;
  if (!presets.hidden) {
    getPresets(state).forEach((preset, index) => {
      const button = presetButtons[index];
      const selected = showColor ? preset.color === state.color : preset.temperature === state.temperature;
      button.disabled = !enabled;
      button.setAttribute("aria-pressed", String(selected));
      button.children[0].style.backgroundColor = preset.color || temperatureColor(preset.temperature);
      setText(button.children[1], preset.label);
    });
  }
}

async function api(path, body, signal) {
  const timeout = AbortSignal.timeout(20000);
  const options = {
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  if (pages) options.targetAddressSpace = lanRelay ? "local" : "loopback";
  if (body) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(new URL(path, relay), options);
  } catch {
    signal?.throwIfAborted();
    if (pages) {
      if (lanRelay && !httpsRelay) {
        for (const id of ["local-app", "local-discovery"]) {
          byId(id).href = relay;
          byId(id).hidden = false;
        }
      }
      throw new Error("Cannot reach the Lamplight relay. Check its address and allow local network access if prompted.");
    }
    throw new Error("The Lamplight server is unreachable. Check that it is running and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "The Lamplight server could not complete this request.");
  return data;
}

async function sync(patch = null) {
  if (request || connecting || h10.session || (!patch && reading)) return;
  const current = ++revision;
  const ack = patch && sliders.send(patch);
  const operation = ack
    ? ack.then(frame => ({ ...snapshot, ...frame.patch, sine: frame.sine }))
    : api("/api/bulb", patch);
  if (patch) request = operation;
  else reading = operation;
  refresh.setAttribute("aria-busy", "true");
  render();
  try {
    const state = await operation;
    if (current !== revision) return;
    snapshot = state;
    sliders.warm(state);
    connected = true;
    showError(byId("app-error"));
  } catch (error) {
    if (current !== revision) return;
    connected = false;
    queued = {};
    showError(byId("app-error"), error.message);
  } finally {
    if (patch) {
      request = null;
      sending = {};
    } else reading = null;
    if (!request && !reading) refresh.removeAttribute("aria-busy");
    if (connected && !connecting && !request && Object.keys(queued).length) flush();
    else render();
  }
}

function flush() {
  if (request || connecting || !connected || !Object.keys(queued).length) return;
  sending = queued;
  queued = {};
  void sync(sending);
}

function change(patch) {
  if (!connected || connecting) return;
  h10.stop();
  if (patch.mode === "white") delete queued.color;
  if (patch.mode === "color") delete queued.temperature;
  Object.assign(queued, patch);
  if (request) render();
  else flush();
}

connection.addEventListener("click", () => {
  byId("address").value = discoveryOnly ? "" : snapshot?.address || "";
  byId("password").value = "";
  byId("use-demo").hidden = discoveryOnly || snapshot?.demo === true;
  showError(byId("connection-error"));
  connectionDialog.showModal();
  void discover();
});

let discoveryRequest = 0;
const discovered = byId("discovered");
async function discover() {
  const generation = ++discoveryRequest;
  const again = byId("find-lamps");
  again.disabled = true;
  discovered.replaceChildren();
  if (discoveryOnly) byId("address").value = "";
  markSelectedLamp();
  setText(byId("discovery-status"), "Looking for Shelly lamps…");
  try {
    const { bulbs } = await api("/api/discovery", {});
    if (generation !== discoveryRequest) return;
    const address = byId("address");
    if (bulbs.length === 1 && !address.value) address.value = bulbs[0].address;
    if (discoveryOnly && bulbs.some(bulb => bulb.address === snapshot?.address)) address.value = snapshot.address;
    for (const bulb of bulbs) {
      const button = document.createElement("button");
      button.type = "button";
      button.value = bulb.address;
      const name = document.createElement("span");
      name.textContent = bulb.name;
      const ip = document.createElement("small");
      ip.textContent = bulb.address;
      button.append(name, ip);
      button.addEventListener("click", () => {
        if (address.value !== bulb.address) byId("password").value = "";
        address.value = bulb.address;
        markSelectedLamp();
      });
      discovered.append(button);
    }
    markSelectedLamp();
    setText(byId("discovery-status"), bulbs.length
      ? `${bulbs.length} ${bulbs.length === 1 ? "lamp" : "lamps"} found.`
      : discoveryOnly ? "No Shelly lamps advertised on this network."
        : "No lamps found. You can enter the bulb’s IP address below.");
  } catch (e) {
    if (generation !== discoveryRequest) return;
    setText(byId("discovery-status"), e.message);
  } finally {
    if (generation === discoveryRequest) again.disabled = false;
  }
}
byId("find-lamps").addEventListener("click", () => { void discover(); });
function markSelectedLamp() {
  const address = byId("address").value;
  for (const button of discovered.children) {
    button.setAttribute("aria-pressed", String(button.value === address));
  }
  if (discoveryOnly) byId("connect").disabled = !address || connecting;
}
byId("address").addEventListener("input", markSelectedLamp);

async function connectTo(body) {
  if (connecting) return;
  h10.stop();
  showError(byId("connection-error"));
  connecting = true;
  ++revision;
  setText(byId("connection-progress"), body.demo ? "Switching to demo…" : "Connecting to bulb…");
  byId("connect").disabled = byId("use-demo").disabled = byId("cancel-connect").disabled = true;
  render();
  try {
    if (request) await request.catch(() => {});
    snapshot = await api("/api/connection", body);
    sliders.warm(snapshot, true);
    queued = {};
    connected = true;
    showError(byId("app-error"));
    connectionDialog.close();
  } catch (error) {
    showError(byId("connection-error"), error.message);
  } finally {
    connecting = false;
    setText(byId("connection-progress"), "");
    byId("connect").disabled = byId("use-demo").disabled = byId("cancel-connect").disabled = false;
    if (discoveryOnly) markSelectedLamp();
    render();
    flush();
  }
}

if (pages && navigator.bluetooth) {
  void import("./shelly-bluetooth.js").then(({ setupShellyBluetooth }) => {
    setupShellyBluetooth({ api, connect: connectTo });
  }).catch(() => {
    // The Wi-Fi list remains available if the optional Bluetooth module cannot load.
  });
}

byId("connection-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (discoveryOnly) {
    const address = byId("address").value;
    if (address) void connectTo({ address });
  } else {
    void connectTo(Object.fromEntries(new FormData(event.currentTarget)));
  }
});
byId("use-demo").addEventListener("click", () => { void connectTo({ demo: true }); });
connectionDialog.addEventListener("cancel", (event) => {
  if (connecting) event.preventDefault();
});
document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => {
    const dialog = button.closest("dialog");
    dialog.close();
  });
});
connectionDialog.addEventListener("close", () => { byId("password").value = ""; });

power.addEventListener("click", () => {
  const current = queued.on ?? sending.on ?? snapshot.on;
  change({ on: !current });
});
brightness.addEventListener("input", () => change({ brightness: brightness.valueAsNumber }));
temperature.addEventListener("input", () => change({ mode: "white", temperature: temperature.valueAsNumber }));
byId("mode-white").addEventListener("click", () => change({ mode: "white" }));
byId("mode-color").addEventListener("click", () => change({ mode: "color" }));
color.addEventListener("change", () => change({ mode: "color", color: color.value }));
presetButtons.forEach((button, index) => {
  button.addEventListener("click", () => {
    const state = { ...snapshot, ...sending, ...queued };
    const { color: presetColor, temperature: presetTemperature } = getPresets(state)[index];
    change(state.mode === "color"
      ? { mode: "color", color: presetColor }
      : { mode: "white", temperature: presetTemperature });
  });
});

refresh.addEventListener("click", () => {
  void sunrise.refresh();
  h10.stop();
  if (Object.keys(queued).length) flush();
  else void sync();
});
window.addEventListener("online", () => { void sunrise.refresh(); void sync(); });
window.addEventListener("pagehide", () => sliders.close());
document.addEventListener("visibilitychange", () => {
  if (document.hidden && !request && !Object.keys(queued).length) sliders.close();
  if (!document.hidden) {
    void sunrise.refresh();
    if (!Object.keys(queued).length) void sync();
  }
});
function pollBulb() {
  clearTimeout(bulbPoll);
  const effect = sunrise.isEffectRunning();
  const playing = sunrise.isRunning() || (connected && snapshot?.sine?.state === "running");
  preview.classList.toggle("daylight-playing", effect);
  if (!document.hidden) void sunrise.refresh();
  if (!document.hidden && !connectionDialog.open && !Object.keys(queued).length) void sync();
  bulbPoll = setTimeout(pollBulb, effect ? 500 : playing ? 1000 : 6500);
}
bulbPoll = setTimeout(pollBulb, 1000);

function updateInstallVisibility() {
  install.hidden = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  install.hidden = true;
});
matchMedia("(display-mode: standalone)").addEventListener("change", updateInstallVisibility);

install.addEventListener("click", async () => {
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;
    try {
      await prompt.prompt();
      return;
    } catch { /* Show the browser menu instructions below. */ }
  }

  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const copy = !window.isSecureContext
    ? "Open Lamplight at a trusted HTTPS address to install it on this device."
    : ios
      ? "Open the Share menu, choose Add to Home Screen, then tap Add."
      : "Open your browser’s menu and look for Install app or Add to Home screen.";
  setText(byId("install-copy"), copy);
  installDialog.showModal();
});

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("./sw.js").catch((error) => console.warn("Offline app setup failed.", error));
}
updateInstallVisibility();
void sync();
