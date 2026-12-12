import assert from "node:assert/strict";
import test from "node:test";
import { decodeEcgFrame } from "../public/polar-ecg.js";

test("decodes signed little-endian ECG samples from a DataView with an offset", () => {
  const buffer = new Uint8Array([
    0xff, // Byte before the DataView.
    0x00, 1, 2, 3, 4, 5, 6, 7, 8, 0x00,
    0x00, 0x00, 0x00, // Zero.
    0x78, 0x56, 0x34, // Positive.
    0xff, 0xff, 0xff, // Negative one.
    0x00, 0x00, 0x80, // Minimum signed 24-bit value.
  ]);
  assert.deepEqual(decodeEcgFrame(new DataView(buffer.buffer, 1)), [0, 0x345678, -1, -0x800000]);
});

test("ignores truncated packets and other PMD types and formats", () => {
  assert.equal(decodeEcgFrame(new DataView(new ArrayBuffer(9))), null);
  assert.equal(decodeEcgFrame(new DataView(new ArrayBuffer(14))), null);
  const frame = new DataView(new ArrayBuffer(13));
  frame.setUint8(0, 2);
  assert.equal(decodeEcgFrame(frame), null);
  frame.setUint8(0, 0);
  frame.setUint8(9, 1);
  assert.equal(decodeEcgFrame(frame), null);
});
