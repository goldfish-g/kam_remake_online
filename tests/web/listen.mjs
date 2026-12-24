// Listens to a recording of what a browser played (tests/web/check.mjs, flows with "record"; work
// package P6.2). Two questions: when, how loud and on which side a tone of a known pitch sounds,
// for the test map's sounds; and which of the game's files is heard, for the units' voices and the
// OGG sounds of the release's maps.

/** A recording: interleaved stereo, signed 16-bit, as parec writes it. */
export function fromS16(bytes, rate) {
  const n = Math.floor(bytes.length / 4);
  const left = new Float32Array(n), right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = bytes.readInt16LE(i * 4) / 32768;
    right[i] = bytes.readInt16LE(i * 4 + 2) / 32768;
  }
  return { left, right, rate };
}

/** Signed 16-bit samples as a WAV file: the recording, to listen to by ear. */
export function toWav(bytes, rate, channels = 2) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(bytes.length, 40);
  return Buffer.concat([h, bytes]);
}

// The amplitude of one pitch in a stretch of samples (a single-bin DFT under a Hann window)
function amplitude(x, from, n, hz, rate) {
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) {
    const w = 1 - Math.cos((2 * Math.PI * (i + 0.5)) / n);
    const a = (2 * Math.PI * hz * i) / rate;
    re += x[from + i] * w * Math.cos(a);
    im += x[from + i] * w * Math.sin(a);
  }
  return (2 * Math.hypot(re, im)) / n;
}

/** When a pitch sounds: { from, to } in seconds with its median amplitude left and right. */
export function heard({ left, right, rate }, hz, floor = 0.01) {
  const step = Math.round(rate * 0.025), n = step * 2;
  const out = [];
  let run;
  for (let at = 0; at + n <= left.length; at += step) {
    const l = amplitude(left, at, n, hz, rate), r = amplitude(right, at, n, hz, rate);
    if (Math.max(l, r) >= floor) {
      if (!run) out.push((run = { from: at / rate, to: 0, l: [], r: [] }));
      run.to = (at + n) / rate;
      run.l.push(l);
      run.r.push(r);
    } else run = undefined;
  }
  const mid = (v) => +v.sort((a, b) => a - b)[v.length >> 1].toFixed(4);
  // Shorter than a tenth of a second is a click's spectrum, not a tone
  return out.filter((s) => s.to - s.from > 0.1).map((s) => ({ from: +s.from.toFixed(2), to: +s.to.toFixed(2), left: mid(s.l), right: mid(s.r) }));
}

const turns = new Map(); // cosines and sines by stage, kept: every file takes a transform of one size
function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, key = inverse ? len : -len;
    if (!turns.has(key)) {
      const a = (2 * Math.PI) / key;
      turns.set(key, [Float64Array.from({ length: half }, (_, k) => Math.cos(a * k)), Float64Array.from({ length: half }, (_, k) => Math.sin(a * k))]);
    }
    const [c, s] = turns.get(key);
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < half; k++) {
        const p = i + k, q = p + half;
        const tr = re[q] * c[k] - im[q] * s[k], ti = re[q] * s[k] + im[q] * c[k];
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
      }
  }
}

// An 8- or 16-bit mono WAV file's samples
function wavSamples(b) {
  let at = 12, rate = 0, bits = 0;
  while (at + 8 <= b.length) {
    const id = b.toString('latin1', at, at + 4), size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') { rate = b.readUInt32LE(at + 12); bits = b.readUInt16LE(at + 22); }
    if (id === 'data') {
      const d = b.subarray(at + 8, at + 8 + size);
      return { rate, x: bits === 8 ? Float64Array.from(d, (v) => (v - 128) / 128) : Float64Array.from({ length: d.length >> 1 }, (_, i) => d.readInt16LE(i * 2) / 32768) };
    }
    at += 8 + size + (size & 1);
  }
  return undefined;
}

// The best correlation at the recording's own rate within a few milliseconds of a place
function closer({ left, right, rate }, wav, near) {
  const m = Math.floor((wav.x.length * rate) / wav.rate);
  const y = Float64Array.from({ length: m }, (_, i) => {
    const at = (i * wav.rate) / rate, k = Math.floor(at);
    return wav.x[k] + (at - k) * ((wav.x[k + 1] ?? 0) - wav.x[k]);
  });
  const own = y.reduce((sum, v) => sum + v * v, 0);
  let best = 0;
  for (let from = Math.max(0, near - 24); from <= near + 24 && from + m <= left.length; from++) {
    let both = 0, there = 0;
    for (let i = 0; i < m; i++) {
      const v = (left[from + i] + right[from + i]) / 2;
      both += v * y[i];
      there += v * v;
    }
    best = Math.max(best, both / Math.sqrt(there * own || 1));
  }
  return best;
}

/**
 * Where in the recording each file is heard best, and how surely: the correlation of the file
 * with the stretch it covers, 1 for the very same sound. All files are placed at a low rate, the
 * best ten then compared at the recording's own. files: [{ path, bytes }], of mono WAV files.
 */
export function voices(recording, files) {
  const RATE = 5512.5; // enough to tell voices apart
  const hop = recording.rate / RATE; // 8 at 44.1 kHz
  const n = Math.floor(recording.left.length / hop);
  let size = 1;
  while (size < n * 2) size <<= 1;
  const x = new Float64Array(size);
  for (let i = 0; i < n; i++) for (let k = 0; k < hop; k++) x[i] += (recording.left[i * hop + k] + recording.right[i * hop + k]) / (2 * hop);
  const energy = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) energy[i + 1] = energy[i] + x[i] * x[i];
  const xr = x.slice(), xi = new Float64Array(size);
  fft(xr, xi);
  const out = [];
  for (const { path, bytes } of files) {
    const wav = wavSamples(bytes);
    if (!wav) continue;
    const m = Math.floor((wav.x.length * RATE) / wav.rate);
    if (m < RATE / 10 || m > n) continue;
    const yr = new Float64Array(size), yi = new Float64Array(size);
    let own = 0;
    for (let i = 0; i < m; i++) {
      const a = Math.floor((i * wav.rate) / RATE), b = Math.max(a + 1, Math.floor(((i + 1) * wav.rate) / RATE));
      for (let k = a; k < b; k++) yr[i] += (wav.x[k] ?? 0) / (b - a);
      own += yr[i] * yr[i];
    }
    fft(yr, yi);
    for (let i = 0; i < size; i++) {
      const re = xr[i] * yr[i] + xi[i] * yi[i], im = xi[i] * yr[i] - xr[i] * yi[i];
      yr[i] = re; yi[i] = im;
    }
    fft(yr, yi, true);
    let best = 0, at = 0;
    for (let i = 0; i + m <= n; i++) {
      const there = energy[i + m] - energy[i];
      if (there < own * 1e-4) continue;
      const c = yr[i] / size / Math.sqrt(there * own);
      if (c > best) { best = c; at = i; }
    }
    out.push({ path, at: at / RATE, match: best, wav });
  }
  const order = (a, b) => b.match - a.match;
  out.sort(order);
  for (const v of out.slice(0, 10)) v.match = closer(recording, v.wav, Math.round(v.at * recording.rate));
  return out.sort(order).map((v) => ({ path: v.path, at: +v.at.toFixed(2), match: +v.match.toFixed(3) }));
}
