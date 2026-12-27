// What the music player (web/shell/music.ts) lets be heard, in a world of its own: a clock for the page, one
// for the sound, a decoder and a line that answer when they like. Thousands of rounds of what can come between
// them: the page's thread stands still, the sound's clock does, answers come late, the game pauses, goes on,
// fades and changes the track, the browser stops the sound and starts it again. Whatever happens, no part of a
// track may be heard twice, nor two parts at once, nor may one be left out.
//
//   MUSIC=<file> node --test tests/web/music-order.test.ts     another version of the player
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const RATE = 44100;
let now = 0, sound = 0; // ms of the page, seconds of the sound
let frozen = 0; // until when the sound's clock stands still, in ms
let events: { at: number; n: number; f: () => void }[] = [];
let count = 0;
const later = (ms: number, f: () => void) => { const e = { at: now + Math.max(0, ms), n: count++, f }; events.push(e); return e; };
const every = (ms: number, f: () => void) => { const e = later(ms, function again() { f(); e.at = now + ms; e.n = count++; events.push(e); }); return e; };
let seed = 1;
const chance = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const between = (a: number, b: number) => a + chance() * (b - a);

interface Heard { track: number; from: number; at: number; end: number }
const nodes: { track: number; first: number; length: number; at: number; offset: number; stop: number }[] = [];
class Param { value = 1; setValueAtTime() {} linearRampToValueAtTime() {} cancelScheduledValues() {} setTargetAtTime() {} }
class Node0 { gain = new Param(); connect(x: unknown) { return x; } disconnect() {} }
class FakeContext {
  state = 'running';
  destination = new Node0();
  get currentTime() { return Math.floor(sound * RATE / 128) * 128 / RATE; }
  createGain() { return new Node0(); }
  createBuffer(_: number, length: number, rate: number) {
    return { length, duration: length / rate, tag: [0, 0], copyToChannel(x: Float32Array, side: number) { if (side === 0 && x[0]) this.tag = [x[0], x[1]]; } };
  }
  createBufferSource() {
    const node = {
      buffer: undefined as any, onended: undefined as undefined | (() => void), connect() {}, disconnect() {}, mine: undefined as (typeof nodes)[0] | undefined,
      start(at: number, offset = 0, length = node.buffer.duration - offset) {
        const [track, first] = node.buffer.tag;
        nodes.push(node.mine = { track, first, length: offset + length, at: Math.max(at, ctx.currentTime), offset, stop: Infinity });
        const look = () => { if (!node.mine) return; const end = Math.min(node.mine.stop, node.mine.at + node.mine.length - offset); if (sound >= end) node.onended?.(); else later(Math.max(3, (end - sound) * 1000), look); };
        look();
      },
      stop(at = 0) { if (!node.mine) throw new Error('stopped before it was started'); node.mine.stop = Math.min(node.mine.stop, Math.max(at, ctx.currentTime)); },
    };
    return node;
  }
}
const ctx = new FakeContext();
let opened = 0;
const slow = { decoder: 5, line: 30 };
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | undefined;
  tracks = new Map<number, { track: number; left: number; place: number }>();
  free = 0;
  postMessage(m: any) {
    if (m.op === 'open') this.tracks.set(m.id, { track: ++opened, left: m.bytes[0], place: 0 });
    else if (m.op === 'close') this.tracks.delete(m.id);
    else {
      // Answers in the order they were asked for, as a worker does
      this.free = Math.max(this.free, now + slow.decoder * between(0.2, 3));
      later(this.free - now, () => {
        const t = this.tracks.get(m.id);
        if (!t) return;
        const n = Math.min(m.frames * 1152, t.left * RATE - t.place), left = new Float32Array(n);
        if (n > 0) { left[0] = t.track; left[1] = t.place / RATE; }
        t.place += n;
        this.onmessage?.({ data: { id: m.id, left, right: new Float32Array(n), sampleRate: RATE, done: n < m.frames * 1152 } });
      });
    }
  }
}
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval, performance: globalThis.performance };
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

async function round(MusicPlayer: any, n: number): Promise<{ again: string[]; lost: string[]; heard: Heard[] }> {
  seed = 1000 + n * 7919;
  now = sound = frozen = 0; events = []; nodes.length = 0; opened = 0;
  slow.decoder = chance() < 0.3 ? between(100, 3000) : 5;
  slow.line = chance() < 0.3 ? between(500, 8000) : 30;
  ctx.state = 'running';
  Object.assign(globalThis, {
    AudioContext: FakeContext, Worker: FakeWorker,
    setTimeout: (f: () => void, ms = 0) => later(ms, f), clearTimeout: (e: unknown) => { events = events.filter((x) => x !== e); },
    setInterval: (f: () => void, ms = 0) => every(ms, f), performance: { now: () => now, timeOrigin: 0 },
    fetch: () => new Promise((ok) => later(slow.line * between(0.5, 1.5), () => ok({ ok: true, arrayBuffer: async () => new Uint8Array([between(8, 60)]).buffer }))),
  });
  // The game's side (src/web/shim/bass.pas): one stream, playing or paused
  let state = 'stopped';
  const play = () => { player.apply({ op: 'musicPlay', stream: 1, path: '/kmr/Music/x.mp2', gain: 0.5, url: `/assets/${count++}` }); state = 'playing'; };
  const player = new MusicPlayer(() => ctx as never, () => later(between(1, 60), () => { if (state === 'playing') play(); }));
  play();
  const game = () => {
    const what = chance();
    if (what < 0.35 && state === 'playing') { player.apply({ op: 'musicPause', stream: 1 }); state = 'paused'; }
    else if (what < 0.75 && state === 'paused') { player.apply({ op: 'musicResume', stream: 1 }); state = 'playing'; }
    else if (what < 0.85) player.apply({ op: 'musicFade', stream: 1, gain: chance(), ms: between(0, 2000) });
    else if (what < 0.9) { player.apply({ op: 'musicStop', stream: 1 }); play(); }
    later(chance() < 0.3 ? between(0, 40) : between(100, 6000), game);
  };
  later(between(0, 3000), game);
  const trouble = () => {
    const what = chance(), ms = chance() < 0.5 ? between(5, 300) : between(300, 6000);
    if (what < 0.35) stall = ms; // the page's thread
    else if (what < 0.65) frozen = now + ms; // the device takes nothing
    else if (what < 0.75) { ctx.state = 'suspended'; frozen = Infinity; later(ms, () => { ctx.state = 'running'; frozen = 0; }); }
    later(between(50, 5000), trouble);
  };
  let stall = 0;
  if (n % 5) later(between(0, 4000), trouble);
  const pass = (ms: number) => { const from = Math.max(now, Math.min(frozen, now + ms)); sound += Math.max(0, now + ms - from) / 1000; now += ms; };
  while (now < 120000) {
    events.sort((a, b) => a.at - b.at || a.n - b.n);
    const e = events.shift()!;
    if (e.at > now) pass(e.at - now);
    e.f();
    await settle();
    if (stall) { pass(stall); stall = 0; }
  }
  const heard = nodes.map((x) => ({ track: x.track, from: x.first + x.offset, at: x.at, end: Math.min(x.stop, x.at + x.length - x.offset) }))
    .filter((x) => x.end > x.at + 0.004 && x.at < sound).sort((a, b) => a.at - b.at);
  const again: string[] = [], lost: string[] = [];
  const until = (x: Heard) => x.from + x.end - x.at; // of the track
  for (const [i, x] of heard.entries()) {
    // What fades out before a pause may overlap with what comes after it, by less than this
    for (const b of heard.slice(0, i)) {
      if (x.track === b.track && Math.min(until(x), until(b)) - Math.max(x.from, b.from) > 0.045) again.push(`round ${n}: at ${x.at.toFixed(2)} s from ${x.from.toFixed(2)} to ${until(x).toFixed(2)}, heard at ${b.at.toFixed(2)} from ${b.from.toFixed(2)} to ${until(b).toFixed(2)}`);
      if (Math.min(x.end, b.end) - x.at > 0.045) again.push(`round ${n}: at ${x.at.toFixed(2)} s two at once, until ${Math.min(x.end, b.end).toFixed(2)}`);
    }
    const before = heard.slice(0, i).filter((b) => b.track === x.track).reduce((m, b) => Math.max(m, until(b)), 0);
    if (x.from > before + 0.045) lost.push(`round ${n}: at ${x.at.toFixed(2)} s from ${x.from.toFixed(2)} on, after ${before.toFixed(2)}`);
  }
  return { again, lost, heard };
}

test('whatever comes between, no part of a track is heard twice or beside another', async () => {
  const { MusicPlayer } = await import(process.env.MUSIC ? pathToFileURL(resolve(process.env.MUSIC)).href : '../../web/shell/music.ts');
  const wrong: string[] = [], missing: string[] = [];
  let seconds = 0, pieces = 0;
  try {
    for (let n = 0; n < +(process.env.ROUNDS ?? 300); n++) {
      const { again, lost, heard } = await round(MusicPlayer, n);
      wrong.push(...again);
      missing.push(...lost);
      pieces += heard.length;
      seconds += heard.reduce((s, x) => s + x.end - x.at, 0);
    }
  } finally {
    Object.assign(globalThis, real);
  }
  assert.ok(seconds > 1000, `${seconds} s heard`);
  if (process.env.MUSIC) console.log(`${pieces} pieces, ${(seconds / 60).toFixed(0)} minutes heard, ${wrong.length} heard again, ${missing.length} left out`);
  assert.deepEqual(wrong.slice(0, 12), []);
  assert.deepEqual(missing.slice(0, 12), []);
});
