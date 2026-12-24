// The MP2 decoder (web/shell/mp2.ts, work package P6.3): its tables and transform against the
// structure of the MPEG-1 audio standard (ISO 11172-3), so that a copying slip in a table cannot
// pass. Run by tools/web.sh test.
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { SYNTHESIS_WINDOW, matrixTransform, Mp2Decoder, FRAME_SAMPLES } from '../../web/shell/mp2.ts';

test('the synthesis window has 512 entries, antisymmetric about its centre', () => {
  const D = SYNTHESIS_WINDOW;
  assert.equal(D.length, 512);
  // The standard's window: D[256 + k] = -D[256 - k], except at multiples of 64, where the sign stays
  for (let k = 1; k < 256; k++) {
    const want = k % 64 === 0 ? D[256 - k] : -D[256 - k];
    assert.equal(D[256 + k], want, `D[${256 + k}] = ${D[256 + k]}, D[${256 - k}] = ${D[256 - k]}`);
  }
  // Its scale: the standard's D[256] = 1.144989014, here times 32768
  assert.equal(D[256], Math.round(1.144989014 * 32768 * 2) / 2);
});

test('the fast matrixing equals the standard\'s cosine matrix, up to one constant', () => {
  let ratio = 0;
  for (let trial = 0; trial < 20; trial++) {
    const s = Array.from({ length: 32 }, () => [Math.random() * 2 - 1, 0, 0]);
    const d = new Float32Array(64);
    matrixTransform(s, 0, d, 0);
    for (let i = 0; i < 64; i++) {
      let v = 0;
      for (let k = 0; k < 32; k++) v += Math.cos(((16 + i) * (2 * k + 1) * Math.PI) / 64) * s[k][0];
      if (Math.abs(v) < 1e-3) {
        assert.ok(Math.abs(d[i]) < 1e-2, `output ${i}: ${d[i]} where the standard gives ${v}`);
        continue;
      }
      if (ratio === 0) ratio = d[i] / v;
      assert.ok(Math.abs(d[i] / v - ratio) < 1e-3 * Math.abs(ratio), `output ${i}: ratio ${d[i] / v}, others ${ratio}`);
    }
  }
});

// fixtures/tones.mp2: one second made by ffmpeg 7.1.1 (aevalsrc, mp2 encoder, 192 kbit/s): 440 Hz
// at amplitude 0.5 on the left, 5 kHz at 0.25 on the right. The encoder lets the 5 kHz tone
// through at 0.2364: ffmpeg's own decoder reads 0.4995 and 0.2364 from the file, and this decoder
// agrees with ffmpeg's at 86.8 dB over the whole of it (checked 2026-12-22, as on a game track: 64.8
// dB, the rest being ffmpeg clipping the track's peaks at 1.0). Those levels are the reference
test('a two-tone file decodes to its tones, at ffmpeg\'s levels, each on its own side', () => {
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/tones.mp2', import.meta.url)));
  const dec = new Mp2Decoder(bytes);
  const left: number[] = [];
  const right: number[] = [];
  const l = new Float32Array(FRAME_SAMPLES);
  const r = new Float32Array(FRAME_SAMPLES);
  while (dec.next(l, r)) { left.push(...l); right.push(...r); }
  assert.equal(dec.sampleRate, 44100);
  assert.ok(left.length >= 44100 && left.length < 44100 + 3 * FRAME_SAMPLES, `${left.length} samples`);
  // Amplitude at a frequency (single-bin DFT over a whole number of cycles), away from the edges
  const at = (x: number[], hz: number) => {
    const n = 44100 / 2, start = 11025;
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * hz * i) / 44100;
      re += x[start + i] * Math.cos(a);
      im += x[start + i] * Math.sin(a);
    }
    return (2 * Math.hypot(re, im)) / n;
  };
  const near = (got: number, want: number, what: string) =>
    assert.ok(Math.abs(got - want) <= 0.005 * want, `${what}: ${got.toFixed(4)}, want ${want}`);
  near(at(left, 440), 0.4995, 'left at 440 Hz');
  near(at(right, 5000), 0.2364, 'right at 5 kHz');
  assert.ok(at(left, 5000) < 0.002 && at(right, 440) < 0.002, 'each tone stays on its own side');
});

test('bytes that hold no frame decode to nothing, without throwing', () => {
  const left = new Float32Array(FRAME_SAMPLES);
  const right = new Float32Array(FRAME_SAMPLES);
  const noise = new Uint8Array(4096).map((_, i) => (i * 37 + 11) & 0xfe); // never 0xff
  assert.equal(new Mp2Decoder(noise).next(left, right), false);
  assert.equal(new Mp2Decoder(new Uint8Array(0)).next(left, right), false);
});
