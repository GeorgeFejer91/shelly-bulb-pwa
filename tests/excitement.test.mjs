import assert from "node:assert/strict";
import test from "node:test";
import { decodePolarHeartRate, ExcitementScorer, targetBrightness, targetLight } from "../public/excitement.js";

test("the 19th valid interval and subsequent batches match the pinned ECGaming scorer", () => {
  const scorer = new ExcitementScorer();
  const warmup = [850,810,815,802,790,849,811,770,785,768,777,780,764,781,795,810,825,848];
  assert.equal(scorer.push([NaN, 0, -1, ...warmup]), undefined);
  // Golden outputs from PolarMetricProcessor at 4412a9edaeb39c93bd6822e0cf20cc517b83f288.
  assert.equal(scorer.push([850]), 0.4798513721373645);
  assert.equal(scorer.push([860, 799]), 0.47201545586820093);
  assert.equal(scorer.push([]), undefined);
  assert.equal(scorer.push([780, 800, 550, 1000]), 0.004657266826012418);
});

test("decode all complete RR fields after a wide HR and optional energy field", () => {
  const packet = Uint8Array.from([99, 0x19, 70, 0, 3, 0, 0, 4, 0, 2, 255]);
  const view = new DataView(packet.buffer, 1);
  assert.deepEqual(decodePolarHeartRate(view), { beatsPerMinute: 70, rrIntervalsMs: [1000, 500] });
  assert.deepEqual(decodePolarHeartRate([0, 72]).rrIntervalsMs, []);
  assert.equal(decodePolarHeartRate([0x16, 72, 0, 4]).contact, true);
  assert.equal(decodePolarHeartRate([0x14, 72, 0, 4]).contact, false);
  assert.equal(decodePolarHeartRate([0x12, 72, 0, 4]).contact, undefined);
});

test("each score percentage is the brightness percentage, with optional clipping only at the limits", () => {
  for (let percent = 0; percent <= 100; percent++) assert.equal(targetBrightness(percent / 100), percent);
  assert.equal(targetBrightness(0.62, 20, 80), 62);
  assert.equal(targetBrightness(0.10, 20, 80), 20);
  assert.equal(targetBrightness(0.95, 20, 80), 80);
});

test("the three lamp modes use the same score and omit the setting they leave alone", () => {
  for (const [score, color, brightness] of [[0, "#426bff", 20], [0.5, "#af43de", 50], [1, "#ff9a32", 80]]) {
    assert.deepEqual(targetLight(score, "brightness", 20, 80), { brightness });
    assert.deepEqual(targetLight(score, "color", NaN, NaN), { color });
    assert.deepEqual(targetLight(score, "both", 20, 80), { brightness, color });
  }
  assert.deepEqual(targetLight(0.25, "both"), { brightness: 25, color: "#7957ef" });
  assert.deepEqual(targetLight(0.75, "both"), { brightness: 75, color: "#d76f88" });
});
