// Samples from the game's OpenAL formats to Web Audio's floats (web/shell/audio.ts, work package
// P6.1). Run by tools/web.sh test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toChannels } from '../../web/shell/audio.ts';

const near = (a: Float32Array, b: number[]) => {
  assert.equal(a.length, b.length);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `sample ${i}: ${v}, want ${b[i]}`));
};

test('mono 8-bit is unsigned around 128', () => {
  const [c] = toChannels(0x1100, new Uint8Array([0, 128, 255, 64]));
  near(c, [-1, 0, 127 / 128, -0.5]);
});

test('mono 16-bit is signed little-endian', () => {
  const [c] = toChannels(0x1101, new Uint8Array([0x00, 0x80, 0x00, 0x00, 0xff, 0x7f, 0x00, 0x40]));
  near(c, [-1, 0, 32767 / 32768, 0.5]);
});

test('stereo 8-bit interleaves left and right', () => {
  const [l, r] = toChannels(0x1102, new Uint8Array([0, 255, 128, 64]));
  near(l, [-1, 0]);
  near(r, [127 / 128, -0.5]);
});

test('stereo 16-bit interleaves, and a trailing partial frame is dropped', () => {
  const [l, r] = toChannels(0x1103, new Uint8Array([0x00, 0x40, 0x00, 0xc0, 0x01]));
  near(l, [0.5]);
  near(r, [-0.5]);
});
