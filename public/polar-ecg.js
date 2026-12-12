// Polar Measurement Data (PMD) raw ECG framing. See the Polar BLE SDK.
export const POLAR_PMD_SERVICE = "fb005c80-02e7-f387-1cad-8acd2d8df0c8";
const CONTROL_POINT = "fb005c81-02e7-f387-1cad-8acd2d8df0c8";
const PMD_DATA = "fb005c82-02e7-f387-1cad-8acd2d8df0c8";
const ECG = 0x00;
const START = 0x02;
const SAMPLE_RATE = 130;
const WINDOW_SAMPLES = 5 * SAMPLE_RATE;
// Start ECG with a 130 Hz sample rate and 14-bit resolution.
const START_ECG = Uint8Array.of(START, ECG, 0x00, 1, SAMPLE_RATE, 0, 0x01, 1, 14, 0);

export function decodeEcgFrame(frame) {
  const header = 10;
  if (!frame || frame.byteLength < header + 3 || (frame.byteLength - header) % 3
      || frame.getUint8(0) !== ECG || frame.getUint8(9) !== 0x00) return null;
  const samples = [];
  for (let index = header; index < frame.byteLength; index += 3) {
    // The high byte is signed, which sign-extends the 24-bit sample.
    samples.push(frame.getUint8(index) | (frame.getUint8(index + 1) << 8) | (frame.getInt8(index + 2) << 16));
  }
  return samples;
}

export async function subscribeEcg(gatt, signal, onSamples) {
  const service = await gatt.getPrimaryService(POLAR_PMD_SERVICE);
  signal.throwIfAborted();
  const control = await service.getCharacteristic(CONTROL_POINT);
  signal.throwIfAborted();
  const data = await service.getCharacteristic(PMD_DATA);
  signal.throwIfAborted();
  data.addEventListener("characteristicvaluechanged", ({ target }) => {
    const samples = decodeEcgFrame(target.value);
    if (samples) onSamples(samples);
  }, { signal });
  await control.startNotifications();
  signal.throwIfAborted();
  await control.readValue(); // Read the PMD feature bitmap before sending commands.
  signal.throwIfAborted();
  await data.startNotifications();
  signal.throwIfAborted();

  const command = new AbortController();
  const responseSignal = AbortSignal.any([signal, command.signal, AbortSignal.timeout(6000)]);
  const response = new Promise((resolve, reject) => {
    responseSignal.addEventListener("abort", () => reject(responseSignal.reason), { once: true });
    control.addEventListener("characteristicvaluechanged", ({ target }) => {
      const frame = target.value;
      if (!frame || frame.byteLength < 4 || frame.getUint8(0) !== 0xf0
          || frame.getUint8(1) !== START || frame.getUint8(2) !== ECG) return;
      const status = frame.getUint8(3);
      if (status === 0 || status === 6) resolve(); // Started or already running.
      else reject(new Error(`The H10 rejected ECG streaming (status ${status}).`));
    }, { signal: responseSignal });
  });
  try {
    await Promise.all([response, control.writeValueWithResponse(START_ECG)]);
  } finally {
    command.abort();
  }
}

export class EcgTrace {
  samples = [];

  constructor(canvas, value, status) {
    this.canvas = canvas;
    this.value = value;
    this.status = status;
    this.context = canvas.getContext("2d");
    new ResizeObserver(() => this.schedulePaint()).observe(canvas);
  }

  push(samples) {
    this.samples.push(...samples);
    if (this.samples.length > WINDOW_SAMPLES) this.samples.splice(0, this.samples.length - WINDOW_SAMPLES);
    this.setStatus("5 s window · 130 Hz");
    this.schedulePaint();
    clearTimeout(this.freshnessTimer);
    this.freshnessTimer = setTimeout(() => this.clear("Waiting for ECG data…"), 3000);
  }

  clear(message = "Waiting for ECG data…") {
    this.samples = [];
    clearTimeout(this.freshnessTimer);
    this.setStatus(message);
    this.schedulePaint();
  }

  setStatus(message) {
    if (this.status.textContent !== message) this.status.textContent = message;
  }

  schedulePaint() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  paint() {
    const latest = this.samples.at(-1);
    const value = latest === undefined ? "—" : `${latest} µV`;
    if (this.value.textContent !== value) this.value.textContent = value;
    const { canvas, context, samples } = this;
    const { width, height } = canvas.getBoundingClientRect();
    if (!context || !width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    const pixelsWide = Math.round(width * dpr);
    const pixelsHigh = Math.round(height * dpr);
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.strokeStyle = getComputedStyle(canvas).color;
    context.lineWidth = 1;
    context.globalAlpha = 0.18;
    context.beginPath();
    for (let second = 1; second < 5; second++) {
      const x = width * second / 5;
      context.moveTo(x, 0);
      context.lineTo(x, height);
    }
    context.moveTo(0, height / 2);
    context.lineTo(width, height / 2);
    context.stroke();
    context.globalAlpha = 1;
    if (samples.length < 2) return;
    const low = Math.min(...samples);
    const high = Math.max(...samples);
    const midpoint = (high + low) / 2;
    const scale = height / Math.max(300, (high - low) * 1.16);
    const step = (width - 2) / (WINDOW_SAMPLES - 1);
    let x = width - 1 - step * (samples.length - 1);
    context.lineWidth = 1.35;
    context.beginPath();
    context.moveTo(x, height / 2 - (samples[0] - midpoint) * scale);
    for (let index = 1; index < samples.length; index += 1) {
      x += step;
      context.lineTo(x, height / 2 - (samples[index] - midpoint) * scale);
    }
    context.stroke();
  }
}
