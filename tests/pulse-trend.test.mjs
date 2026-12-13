import assert from "node:assert/strict";
import test from "node:test";
import { PulseTrend, pulseColor } from "../public/pulse-trend.js";

const repeated = (count, rr) => Array(count).fill(rr);

test("pulse mode requires 30 seconds of usable RR before the fixed robust baseline", () => {
  const pulse = new PulseTrend("faster", 15);
  assert.equal(pulse.push([NaN, Infinity, 299, 2001]), false);
  pulse.push([...repeated(28, 1000), 1450]);
  assert.equal(pulse.baselineRemainingMs, 550);
  assert.equal(pulse.baselineBpm, null);
  pulse.interrupt();
  assert.equal(pulse.baselineRemainingMs, 30_000);
  pulse.push([...repeated(29, 1000), 1450]);
  assert.equal(pulse.baselineBpm, 60);
  assert.equal(pulse.changeBpm, 0);
  assert.equal(pulse.level, 0);
  pulse.push(repeated(10, 750));
  assert.equal(pulse.baselineBpm, 60);
  assert.equal(pulse.level, 1);
});

test("pulse color ignores isolated beat artifacts and changes within the selected direction", () => {
  const rise = new PulseTrend("faster", 15);
  const fall = new PulseTrend("slower", 10);
  rise.push(repeated(30, 1000));
  fall.push(repeated(30, 1000));
  rise.push([400, 1000, 1000]);
  assert.equal(rise.changeBpm, 0);
  rise.push(repeated(12, 985)); // About +0.91 bpm, inside the deadband.
  assert.equal(rise.level, 0);
  fall.push(repeated(10, 750));
  assert.equal(fall.level, 0);
  fall.push(repeated(12, 1250));
  assert(fall.changeBpm < -10);
  assert.equal(fall.level, 1);
  const measuredChange = fall.changeBpm;
  fall.configure("faster", 15);
  assert.equal(fall.baselineBpm, 60);
  assert.equal(fall.changeBpm, measuredChange);
  assert.equal(fall.level, 0);
  fall.configure("slower", 5);
  assert.equal(fall.level, 1);
  fall.push(repeated(12, 1000));
  assert.equal(fall.level, 0);
});

test("pulse color starts rising promptly and batching keeps the same result", () => {
  const individually = new PulseTrend("faster", 15);
  const batched = new PulseTrend("faster", 15);
  const intervals = [...repeated(30, 1000), ...repeated(3, 800)];
  batched.push(intervals);
  for (const rr of intervals) individually.push([rr]);
  assert.equal(batched.level, individually.level);
  assert(batched.level > 0 && batched.level < 1);
});

test("the OKLCH arc stays in the Shelly RGB gamut with distinct endpoints", () => {
  const colors = Array.from({ length: 101 }, (_, index) => pulseColor(index / 100));
  assert(colors.every(color => /^#[0-9a-f]{6}$/.test(color)));
  assert(new Set(colors).size > 75);
  const rgb = color => [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
  const [blueR, , blueB] = rgb(colors[0]);
  const [warmR, , warmB] = rgb(colors.at(-1));
  assert(blueB > blueR && warmR > warmB);
});
