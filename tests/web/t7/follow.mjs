// Follows the game's music through a recording of what the browser gave to the sound device (multi.mjs,
// "sound"): where in its track each twentieth of a second of it comes from. Played as it should be, the
// place moves on as fast as the recording. What went wrong shows as a break in that line: a gap, a piece
// left out, a piece heard again. The game's other sounds are mixed with it and do not matter: the music is
// still in there. Besides that, stretches of nothing at all, and jumps from one sample to the next.
//
//   node follow.mjs <recording, signed 16-bit stereo> <its rate> <tracks.json: [{ at, path, file }]> [mp2.js]
import { openSync, readSync, fstatSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const LOW = 11025; // the rate the music is followed at
const HOP = 551, WINDOW = 1102; // every 50 ms, by 100 ms of it

/** Another rate, both sides mixed, by a windowed sinc below half the lower rate. */
export function resampled(at, n, from, to) {
  const out = new Float32Array(Math.floor(n * to / from));
  const step = from / to, cut = Math.min(1, to / from) * 0.92, half = Math.ceil(12 / cut);
  const PHASES = 64, table = [];
  for (let p = 0; p < PHASES; p++) table.push(Float32Array.from({ length: 2 * half }, (_, i) => {
    const x = i - half + 1 - p / PHASES, w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (half + 1));
    return (x === 0 ? cut : Math.sin(Math.PI * cut * x) / (Math.PI * x)) * w;
  }));
  for (let i = 0; i < out.length; i++) {
    const x = i * step, k = Math.floor(x), t = table[Math.floor((x - k) * PHASES)];
    let sum = 0;
    for (let j = 0; j < t.length; j++) { const q = k - half + 1 + j; if (q >= 0 && q < n) sum += at[q] * t[j]; }
    out[i] = sum;
  }
  return out;
}

/** How alike `x` from i on and `y` from k on are, 1 for the same sound at whatever loudness. */
function alike(x, i, y, k, n) {
  let xy = 0, xx = 0, yy = 0;
  for (let j = 0; j < n; j++) { const a = x[i + j] ?? 0, b = y[k + j] ?? 0; xy += a * b; xx += a * a; yy += b * b; }
  return xx < 1e-7 * n || yy < 1e-7 * n ? 0 : xy / Math.sqrt(xx * yy);
}
/** Whether the music of the next second and a half fits `by` further on better: a loud sound can hide it for a moment. */
function stays(x, i, y, place, by) {
  let more = 0;
  for (let k = 1; k <= 5; k++) { const at = i + k * 3300; if (alike(x, at, y, at + place + by, 3300) > alike(x, at, y, at + place, 3300) + 0.05) more++; }
  return more >= 4;
}
/**
 * Whether what was heard before `i` fits `by` further on as well as where it was followed. Then nothing broke: the
 * piece plays the same bars again, as "Middle Ages Horn" does for 24 seconds, and was followed at the wrong ones.
 */
function same(x, i, y, place, by, from) {
  let of = 0, fits = 0;
  for (let k = 1; k <= 5; k++) {
    const at = i - k * 2200;
    if (at < from) break;
    of++;
    const c = alike(x, at, y, at + place + by, 2200);
    if (c > 0.4 && c > alike(x, at, y, at + place, 2200) - 0.1) fits++;
  }
  return of > 0 && fits >= of * 0.6;
}
function best(x, i, y, from, to, n) {
  let at = -1, c = -1;
  for (let k = Math.max(0, from); k <= Math.min(y.length - n, to); k++) { const v = alike(x, i, y, k, n); if (v > c) { c = v; at = k; } }
  return { at, c };
}
const turns = new Map();
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  if (!turns.has(n)) turns.set(n, [Float64Array.from({ length: n / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / n)), Float64Array.from({ length: n / 2 }, (_, k) => -Math.sin((2 * Math.PI * k) / n))]);
  const [c, s] = turns.get(n);
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0, w = 0; k < half; k++, w += step) {
      const p = i + k, q = p + half, tr = re[q] * c[w] - im[q] * s[w], ti = re[q] * s[w] + im[q] * c[w];
      re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
    }
  }
}
/** As `best`, over a long stretch of y, all places at once. */
function search(x, i, y, from, to, n) {
  from = Math.max(0, Math.round(from));
  const places = Math.min(y.length - n, Math.round(to)) - from + 1;
  if (places < 1) return { at: -1, c: -1 };
  let size = 1024;
  while (size < places + n) size <<= 1;
  // One transform for both, as they are real: the piece in the real part, the stretch in the imaginary one
  const re = new Float64Array(size), im = new Float64Array(size);
  let xx = 0;
  for (let j = 0; j < n; j++) { re[j] = x[i + j] ?? 0; xx += re[j] * re[j]; }
  for (let j = 0; j < places + n - 1; j++) im[j] = y[from + j];
  fft(re, im);
  const pr = new Float64Array(size), pi = new Float64Array(size);
  for (let k = 0; k < size; k++) {
    const m = (size - k) % size;
    const ar = (re[k] + re[m]) / 2, ai = (im[k] - im[m]) / 2, br = (im[k] + im[m]) / 2, bi = (re[m] - re[k]) / 2;
    // conj(a) b, and conjugated once more so that the same transform turns it back
    pr[k] = ar * br + ai * bi; pi[k] = -(ar * bi - ai * br);
  }
  fft(pr, pi);
  let yy = 0, at = -1, c = -1;
  for (let j = 0; j < n; j++) yy += y[from + j] ** 2;
  for (let k = 0; k < places; k++) {
    const v = yy < 1e-7 * n || xx < 1e-7 * n ? 0 : pr[k] / size / Math.sqrt(xx * yy);
    if (v > c) { c = v; at = from + k; }
    yy += (y[from + k + n] ?? 0) ** 2 - y[from + k] ** 2;
  }
  return { at, c };
}
const loud = (x, i, n) => { let s = 0; for (let j = i; j < i + n && j < x.length; j++) s += x[j] * x[j]; return Math.sqrt(s / n); };

/**
 * `x`: the recording at LOW; `tracks`: [{ from, y, path }], from which second on the page played it. Every
 * break in the line, in ms: `gap`, nothing of the music was heard before it went on where it had stopped;
 * `left out`, it went on further on; `again`, further back.
 */
export function follow(x, tracks) {
  const events = [], heard = { followed: 0, silent: 0, lost: 0 };
  for (const [n, t] of tracks.entries()) {
    const end = Math.min(x.length, Math.round((tracks[n + 1]?.from ?? Infinity) * LOW));
    let place; // of the track, less that of the recording: the same as long as all is well
    let sure = 0; // the last hop it was heard at
    let begun = 0; // and the first
    let next = 0; // when to look for it all over the track again: that takes long
    for (let i = Math.max(0, Math.round((t.from - 1) * LOW)); i + WINDOW < end; i += HOP) {
      if (loud(x, i, WINDOW) < 1e-4) { heard.silent++; continue; }
      if (place === undefined) {
        // Where the track begins: its first second that is loud enough. It cannot be further than the time since
        const on = i - t.from * LOW; // where it would be had it begun at once
        const f = search(x, i, t.y, on - 30 * LOW, on + 2 * LOW, LOW);
        if (f.c > 0.55) { place = f.at - i; sure = begun = i; events.push({ at: i / LOW, kind: 'begins', path: t.path, ms: Math.round(f.at * 1000 / LOW) }); }
        else i += LOW;
        continue;
      }
      const near = best(x, i, t.y, i + place - 12, i + place + 12, WINDOW);
      if (near.c > 0.45) {
        const by = near.at - i - place;
        if (Math.abs(by) > 5 && near.c > 0.6 && stays(x, i, t.y, place, by)) {
          if (!same(x, i, t.y, place, by, begun)) events.push({ at: i / LOW, kind: by > 0 ? 'left out' : 'again', ms: +(Math.abs(by) * 1000 / LOW).toFixed(1), c: +near.c.toFixed(2) });
          place += by;
        }
        sure = i;
        heard.followed++;
        continue;
      }
      if (i + place > t.y.length - WINDOW) break;
      if (loud(t.y, i + place, WINDOW) < 1e-3) { sure = i; continue; } // a quiet place of the track
      // Under a loud sound: still there, by half a second of it?
      if (best(x, i, t.y, i + place - 5, i + place + 5, 5 * WINDOW).c > 0.4) { sure = i; heard.followed++; continue; }
      if (i < next) { heard.lost++; continue; }
      next = i + 5 * HOP;
      // Lost: is it somewhere else? By half a second of it, so that a chance likeness does not count
      const far = search(x, i, t.y, i + place - 6 * LOW, i + place + 6 * LOW, 5 * WINDOW);
      if (far.c > 0.5) {
        const by = far.at - i - place;
        if (Math.abs(by) > 5 && stays(x, i, t.y, place, by)) {
          const waited = (i - sure) * 1000 / LOW;
          if (!same(x, sure, t.y, place, by, begun)) events.push({ at: sure / LOW, kind: by > 0 ? 'left out' : Math.abs(-by * 1000 / LOW - waited) < 150 ? 'gap' : 'again', ms: +(Math.abs(by) * 1000 / LOW).toFixed(1), waited: Math.round(waited), c: +far.c.toFixed(2) });
          place += by;
        }
        else if (Math.abs(by) > 5) { heard.lost++; continue; }
        sure = i;
        heard.followed++;
      } else heard.lost++;
    }
  }
  return { events, heard };
}

/** Stretches in which both sides are exactly nothing, of a millisecond and more, while there is sound around. */
export function holes(left, right, rate) {
  const out = [];
  let from = -1, seen = false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] === 0 && right[i] === 0) { if (from < 0) from = i; continue; }
    if (from >= 0 && seen && i - from >= rate / 1000) out.push({ at: from / rate, ms: +((i - from) * 1000 / rate).toFixed(1) });
    from = -1;
    seen = true;
  }
  return out;
}

/** Samples that leave the line of those before by far more than the sound around them does: clicks. */
export function clicks(x, rate, least = 0.02) {
  const out = [], n = Math.round(rate / 200);
  let mean = 0.001, last = -Infinity;
  for (let i = 3; i < x.length; i++) {
    const d = Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]); // the bend of the curve
    if (d > least && d > 14 * mean && i - last > n) { out.push({ at: i / rate, by: +d.toFixed(3) }); last = i; }
    mean += (Math.min(d, 6 * mean + 1e-5) - mean) / n;
  }
  return out;
}

/** A recording's sides at its own rate, and mixed at LOW. */
export function recording(path, rate) {
  const f = openSync(path, 'r'), n = Math.floor(fstatSync(f).size / 4);
  const left = new Float32Array(n), right = new Float32Array(n), both = new Float32Array(n);
  const part = Buffer.alloc(4 << 20);
  for (let i = 0; i < n;) {
    const got = readSync(f, part, 0, Math.min(part.length, (n - i) * 4), i * 4) >> 2;
    for (let j = 0; j < got; j++, i++) { left[i] = part.readInt16LE(j * 4) / 32768; right[i] = part.readInt16LE(j * 4 + 2) / 32768; both[i] = (left[i] + right[i]) / 2; }
  }
  return { left, right, both, low: resampled(both, n, rate, LOW), seconds: n / rate };
}
/** An MP2 track at LOW, both sides mixed. */
export function track(bytes, { Mp2Decoder, FRAME_SAMPLES }) {
  const dec = new Mp2Decoder(bytes), l = new Float32Array(FRAME_SAMPLES), r = new Float32Array(FRAME_SAMPLES), parts = [];
  while (dec.next(l, r)) parts.push(l.map((v, i) => (v + r[i]) / 2));
  const all = new Float32Array(parts.length * FRAME_SAMPLES);
  parts.forEach((p, i) => all.set(p, i * FRAME_SAMPLES));
  return resampled(all, all.length, dec.sampleRate, LOW);
}

/** What is wrong in a recording, in words; `tracks`: [{ at, path, file }]. */
export async function judge(path, rate, tracks, mp2 = '/w/site/mp2.js') {
  const decoder = await import(pathToFileURL(mp2).href);
  const r = recording(path, rate);
  const lost = holes(r.left, r.right, rate);
  let { events, heard } = follow(r.low, tracks.map((t) => ({ from: t.at, path: t.path, y: track(readFileSync(t.file), decoder) })));
  // Where the music goes on where it had been, something else than nothing was heard: an old piece
  const nothing = (from, ms) => lost.filter((h) => h.at < from + 0.3 + ms / 1000 && h.at + h.ms / 1000 > from - 0.2).reduce((n, h) => n + h.ms, 0);
  events = events.map((e) => (e.kind === 'gap' && nothing(e.at, e.ms) < e.ms / 2 ? { ...e, kind: 'again' } : e));
  const noise = clicks(r.both, rate);
  const begins = events.filter((e) => e.kind === 'begins');
  // Nothing at all between the end of one piece and the next one's begin is a rest, not a hole
  const rest = (h) => tracks.some((t, i) => i > 0 && h.at > t.at - 1.5 && h.at < (begins.find((b) => b.path === t.path && b.at > t.at - 1)?.at ?? t.at + 1.5));
  return { seconds: +r.seconds.toFixed(1), holes: lost.filter((h) => !rest(h)), rests: lost.filter(rest), breaks: events.filter((e) => e.kind !== 'begins'), begins, clicks: noise, heard };
}
/** One line, and the places, at most `most` of each. */
export function told(j, most = 12) {
  const at = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
  const sum = (v) => +v.reduce((n, e) => n + e.ms, 0).toFixed(1);
  return [
    `${j.seconds} s recorded; ${j.holes.length} holes (${sum(j.holes)} ms), ${sum(j.rests)} ms of rest between pieces, ${j.breaks.length} breaks in the music (${sum(j.breaks)} ms), ${j.clicks.length} clicks; music followed ${(j.heard.followed / 20).toFixed(0)} s, not found ${(j.heard.lost / 20).toFixed(1)} s, silence ${(j.heard.silent / 20).toFixed(1)} s`,
    ...j.begins.map((e) => `  begins ${at(e.at)} ${e.path} at ${e.ms} ms of it`),
    ...j.holes.slice(0, most).map((e) => `  hole ${at(e.at)} ${e.ms} ms`),
    ...j.breaks.slice(0, most * 2).map((e) => `  ${e.kind} ${at(e.at)} ${e.ms} ms${e.waited === undefined ? '' : ` after ${e.waited} ms without`} (${e.c})`),
    ...(j.clicks.length ? [`  clicks ${j.clicks.slice(0, most).map((e) => `${at(e.at)} (${e.by})`).join(', ')}`] : []),
  ];
}

if (process.argv[1]?.endsWith('follow.mjs') && process.argv.length > 4) {
  const [path, rate, list, mp2] = process.argv.slice(2);
  console.log(told(await judge(path, +rate, JSON.parse(readFileSync(list, 'utf8')), mp2), 40).join('\n'));
}
