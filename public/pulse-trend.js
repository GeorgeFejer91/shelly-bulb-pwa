const BASELINE_MS = 30_000;
const SMOOTHING_MS = 1200;
const DEADBAND_BPM = 1;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export class PulseTrend {
  baselineBpm = null;
  bpm = null;
  baselineSamples = [];
  baselineRemainingMs = BASELINE_MS;
  recent = [];

  constructor(direction, fullScaleBpm) {
    this.configure(direction, fullScaleBpm);
  }

  configure(direction, fullScaleBpm) {
    this.direction = direction === "slower" ? -1 : 1;
    this.fullScaleBpm = fullScaleBpm;
  }

  get changeBpm() {
    return this.bpm - this.baselineBpm;
  }

  get level() {
    const change = this.direction * this.changeBpm;
    return Math.max(0, Math.min(1, (change - DEADBAND_BPM) / (this.fullScaleBpm - DEADBAND_BPM)));
  }

  interrupt() {
    this.recent.length = 0;
    if (this.baselineBpm === null) {
      this.baselineSamples.length = 0;
      this.baselineRemainingMs = BASELINE_MS;
    }
  }

  push(intervalsMs) {
    let accepted = false;
    for (const rr of intervalsMs) {
      if (!Number.isFinite(rr) || rr < 300 || rr > 2000) continue;
      accepted = true;
      this.recent.push(rr);
      if (this.recent.length > 3) this.recent.shift();
      if (this.baselineBpm === null) {
        this.baselineSamples.push(rr);
        this.baselineRemainingMs = Math.max(0, this.baselineRemainingMs - rr);
        if (this.baselineRemainingMs === 0) {
          this.bpm = this.baselineBpm = 60_000 / median(this.baselineSamples);
          this.baselineSamples.length = 0;
        }
      } else if (this.recent.length === 3) {
        const bpm = 60_000 / median(this.recent);
        this.bpm += (bpm - this.bpm) * -Math.expm1(-rr / SMOOTHING_MS);
      }
    }
    return accepted;
  }
}

export function pulseColor(level) {
  // An in-gamut OKLCH arc at L=.65 and C=.12, converted to 8-bit sRGB for Shelly.
  // Conversion reference: https://www.w3.org/TR/css-color-4/#color-conversion-code
  const hue = (255 + 145 * level) * Math.PI / 180;
  const lightness = 0.65;
  const a = 0.12 * Math.cos(hue);
  const b = 0.12 * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return "#" + rgb.map(channel => {
    const value = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
    return Math.round(255 * value).toString(16).padStart(2, "0");
  }).join("");
}
