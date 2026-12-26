// What does the processor need for one picture, and is it still the same picture? Two sites' programs
// draw the views of the speed test's big battle, in turns, in one browser without a graphics card's
// work (?bench=dry). For every view: the fastest of the rounds, for a picture that shows the tick the
// one before showed, and for the first picture after a tick, which has the ground to make anew. Then
// both draw each view once in earnest: a sum over all they send to WebGL (which may differ, if the
// program sends the same in another way), and one over the picture's pixels, which must be equal.
//
// WITH=<site before> SITE=<site now> tools/web.sh t7 drawing <out dir> [browser] [rounds]
// Both sites need the speed test's saved games (tools/web.sh bench) and the harness's step "pictures".
import { writeFile } from 'node:fs/promises';
import { LAUNCH, OUT, engines, load, serve } from './lib.mjs';

const [name = 'chromium', rounds = '6'] = process.argv.slice(2);
const VIEWS = {
  town: 'view 125 91; zoom 1',
  'whole map': 'view 125 91; zoom 0.1',
  'the map, half as far': 'view 125 91; zoom 0.6',
  'own fog': 'hand 0; zoom 0.1',
};
const N = 40, FRESH = 20;
const servers = [await serve(8080, '/with'), await serve(8081)];
const browser = await engines[name].launch(LAUNCH[name]);
const lines = [];
const say = (t) => { console.log(t); lines.push(t); };
say(`${name}, load ${await load()}`);

// In the game's worker: a sum over the calls that make the picture. -0 counts as 0, and a batch's bytes
// count by themselves, whatever buffer they come in
const listen = () => {
  const P = WebGL2RenderingContext.prototype;
  let sum = 0, calls = 0, sent = 0, seen;
  const add = (n) => { sum = (Math.imul(sum ^ n, 0x01000193) + 0x9e3779b9) | 0; };
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  for (const k of ['drawArrays', 'drawElements', 'clear', 'uniform1i', 'uniform1f', 'uniform4f', 'uniformMatrix4fv', 'bufferData',
    'enable', 'disable', 'blendFunc', 'depthFunc', 'stencilFunc', 'stencilOp', 'colorMask', 'scissor', 'cullFace', 'activeTexture']) {
    const was = P[k];
    P[k] = function (...a) {
      calls++;
      seen = this;
      for (const c of k) add(c.charCodeAt(0));
      for (const v of a) {
        if (typeof v === 'number') { f32[0] = v + 0; add(u32[0]); }
        else if (typeof v === 'boolean') add(v ? 1 : 0);
        else if (v && v.BYTES_PER_ELEMENT) {
          sent += v.byteLength;
          const w = new Uint32Array(v.buffer.slice(v.byteOffset, v.byteOffset + (v.byteLength & ~3)));
          for (let i = 0; i < w.length; i++) add(w[i] === 0x80000000 ? 0 : w[i]);
        }
      }
      return was.apply(this, a);
    };
  }
  self.pictureSum = (pixels) => {
    const r = { sum: sum >>> 0, calls, sent };
    sum = calls = sent = 0;
    if (pixels) {
      const data = new Uint32Array(seen.drawingBufferWidth * seen.drawingBufferHeight);
      seen.readPixels(0, 0, seen.drawingBufferWidth, seen.drawingBufferHeight, seen.RGBA, seen.UNSIGNED_BYTE, new Uint8Array(data.buffer));
      for (const v of data) add(v);
      r.pixels = sum >>> 0;
      r.colours = new Set(data).size;
      const bytes = new Uint8Array(data.buffer), parts = [];
      for (let i = 0; i < bytes.length; i += 32768) parts.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
      r.picture = btoa(parts.join(''));
      sum = 0;
    }
    return r;
  };
};

const open = async (what, port, options) => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`http://127.0.0.1:${port}/?bench=auto,hold${options}`);
  await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 300000 });
  const scene = async (steps) => {
    const r = await page.evaluate((steps) => new Promise((ok) => {
      const take = (e) => { if (e.data.type === 'sceneDone') { kmrWorker.removeEventListener('message', take); ok(e.data); } };
      kmrWorker.addEventListener('message', take);
      kmrWorker.postMessage({ type: 'scene', steps });
    }), steps);
    if (!r.ok) throw new Error(`${what}: ${steps}`);
    return r.ms;
  };
  return { what, page, scene, same: {}, fresh: {} };
};
let programs = [await open('before', 8080, ',dry'), await open('now', 8081, ',dry')];
// The clock of the game stands while a scene runs, but between two of them the game goes on: a view is
// always seen from the same tick
const steps = (view) => `load "Speed test"; ticks 30; ${view === 'own fog' ? '' : 'reveal; '}${VIEWS[view]}; pictures 2`;
for (const view of Object.keys(VIEWS)) {
  for (let round = 0; round < +rounds; round++) {
    for (const p of round % 2 ? [...programs].reverse() : programs) {
      await p.scene(steps(view));
      const same = await p.scene(`pictures ${N}`) / N;
      const one = 'ticks 1; '.repeat(FRESH);
      const ticks = await p.scene(one);
      const both = await p.scene('ticks 1; pictures 1; '.repeat(FRESH));
      p.same[view] = Math.min(p.same[view] ?? Infinity, same);
      p.fresh[view] = Math.min(p.fresh[view] ?? Infinity, (both - ticks) / FRESH);
    }
  }
  const [a, b] = programs;
  say(`${view}: a picture ${a.same[view].toFixed(2)} ms before, ${b.same[view].toFixed(2)} now (${(100 * (b.same[view] / a.same[view] - 1)).toFixed(0)}%); after a tick ${a.fresh[view].toFixed(2)} before, ${b.fresh[view].toFixed(2)} now`);
}
let bad = 0;
// How many pixels are not the same, and how far apart the colours are at the most, of 255
const apart = (a, b) => {
  const [x, y] = [a, b].map((g) => Buffer.from(g.picture, 'base64'));
  let pixels = 0, most = 0;
  for (let i = 0; i < x.length; i += 4) {
    const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]));
    if (d) pixels++;
    most = Math.max(most, d);
  }
  return `${pixels} of ${x.length / 4}, up to ${most} apart`;
};
if (name === 'chromium') {
  for (const p of programs) await p.page.close();
  programs = [];
  for (const [what, port] of [['before', 8080], ['now', 8081]]) {
    const p = await open(what, port, '');
    const worker = p.page.workers().find((x) => /worker\/worker\.js/.test(x.url()));
    await worker.evaluate(listen);
    p.got = {};
    for (const view of Object.keys(VIEWS)) {
      await p.scene(steps(view));
      // All in one message, so that no picture of the running game comes between
      p.got[view] = await worker.evaluate((steps) => new Promise((ok) => {
        const was = self.postMessage;
        self.postMessage = (m, t) => { if (m.type === 'sceneDone') { self.postMessage = was; ok(self.pictureSum(true)); } else was.call(self, m, t); };
        self.pictureSum();
        self.onmessage({ data: { type: 'scene', steps } });
      }), `${steps(view)}; ticks 1; pictures 1`);
    }
    await p.page.close();
    programs.push(p);
  }
  for (const view of Object.keys(VIEWS)) {
    const [a, b] = programs.map((p) => p.got[view]);
    if (a.pixels !== b.pixels) bad++;
    say(`${view}: ${a.pixels === b.pixels ? 'the same pixels' : `OTHER PIXELS (${apart(a, b)})`}, ${a.sum === b.sum ? 'made in the same way' : 'made in another way'} (${[a, b].map((g) => `${g.calls} calls, ${(g.sent / 1e6).toFixed(1)} MB, ${g.colours} colours`).join(' / ')})`);
  }
}
say(`load ${await load()}`);
await writeFile(`${OUT}/${name}-drawing.txt`, `${lines.join('\n')}\n`);
await browser.close();
for (const s of servers) s.stop();
process.exit(bad ? 1 : 0);
