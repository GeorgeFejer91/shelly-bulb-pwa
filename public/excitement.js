// HR measurement decoder and excitement_score arithmetic from ECGaming,
// revision 4412a9edaeb39c93bd6822e0cf20cc517b83f288 (BSD-3-Clause).
// Source: src/vendor/affect-tracker/polar-stream.js. See ECGaming-LICENSE.txt.

function bytesFrom(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof DataView)
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value))
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return Uint8Array.from(value ?? []);
}

export function decodePolarHeartRate(value) {
  const bytes = bytesFrom(value);
  if (bytes.length < 2) return { beatsPerMinute: 0, rrIntervalsMs: [] };
  const flags = bytes[0];
  const wideHeartRate = Boolean(flags & 0x01);
  const beatsPerMinute =
    wideHeartRate && bytes.length >= 3 ? bytes[1] | (bytes[2] << 8) : bytes[1];
  let cursor = wideHeartRate ? 3 : 2;
  if (flags & 0x08) cursor += 2;
  const rrIntervalsMs = [];
  if (flags & 0x10) {
    while (cursor + 1 < bytes.length) {
      rrIntervalsMs.push(
        (bytes[cursor] | (bytes[cursor + 1] << 8)) * (1000 / 1024),
      );
      cursor += 2;
    }
  }
  const measurement = { beatsPerMinute, rrIntervalsMs };
  if (flags & 0x04) measurement.contact = Boolean(flags & 0x02);
  return measurement;
}

function rmssd(values) {
  if (values.length < 2) return undefined;
  let squaredDifferenceSum = 0;
  for (let index = 1; index < values.length; index += 1) {
    squaredDifferenceSum += (values[index] - values[index - 1]) ** 2;
  }
  return Math.sqrt(squaredDifferenceSum / (values.length - 1));
}

class RunningStats {
  constructor() {
    this.count = 0;
    this.mean = 0;
    this.m2 = 0;
  }

  push(value) {
    if (!Number.isFinite(value)) return;
    this.count += 1;
    const delta = value - this.mean;
    this.mean += delta / this.count;
    this.m2 += delta * (value - this.mean);
  }

  zScore(value, { population = false } = {}) {
    if (this.count < 2) return 0;
    const divisor = population ? this.count : this.count - 1;
    const standardDeviation = Math.sqrt(this.m2 / divisor);
    return standardDeviation < 1e-6
      ? 0
      : (value - this.mean) / standardDeviation;
  }
}

// Abramowitz and Stegun 7.1.26, matching the legacy Excite-O-Meter implementation.
function normalCdf(value) {
  const sign = value < 0 ? -1 : 1;
  const scaled = Math.abs(value) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * scaled);
  const erf =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t *
      Math.exp(-(scaled ** 2));
  return 0.5 * (1 + sign * erf);
}

export class ExcitementScorer {
  recentRr = [];
  rrStats = new RunningStats();
  rmssdStats = new RunningStats();

  // One notification may contain several intervals. Consume them all in order.
  push(rrIntervalsMs) {
    let score;
    for (const rr of rrIntervalsMs) {
      if (!Number.isFinite(rr) || rr <= 0) continue;
      this.recentRr.push(rr);
      if (this.recentRr.length > 10) this.recentRr.shift();
      if (this.recentRr.length < 10) continue;
      const rollingRmssd = rmssd(this.recentRr);
      this.rrStats.push(rr);
      this.rmssdStats.push(rollingRmssd);
      if (this.rrStats.count < 10) continue;
      const rrPercentile = normalCdf(this.rrStats.zScore(rr, { population: true }));
      const rmssdPercentile = normalCdf(this.rmssdStats.zScore(rollingRmssd, { population: true }));
      score = Math.min(1, Math.max(0, 1 - (rrPercentile + rmssdPercentile) / 2));
    }
    return score;
  }
}

export function targetBrightness(score, floor = 0, ceiling = 100) {
  return Math.max(floor, Math.min(ceiling, Math.round(score * 100)));
}

const COLOR_PATH = [[66, 107, 255], [175, 67, 222], [255, 154, 50]];

export function targetLight(score, mode, floor, ceiling) {
  const target = {};
  if (mode !== "color") target.brightness = targetBrightness(score, floor, ceiling);
  if (mode !== "brightness") {
    const position = score * 2;
    const index = Math.min(1, Math.floor(position));
    const start = COLOR_PATH[index];
    const end = COLOR_PATH[index + 1];
    target.color = "#" + start.map((channel, i) =>
      Math.round(channel + (end[i] - channel) * (position - index)).toString(16).padStart(2, "0"),
    ).join("");
  }
  return target;
}
