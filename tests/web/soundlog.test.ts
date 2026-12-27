// The counters of the sound (web/shell/soundlog.ts, web/worker/pace.ts), and a gain that never jumps
// (web/shell/music.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLUMNS, joined, looked } from '../../web/shell/soundlog.ts';
import { Slope } from '../../web/shell/music.ts';
import { WAYS, follows, order } from '../../web/shell/soundtest.ts';
import { PaceWatch } from '../../web/worker/pace.ts';
import type { Pace } from '../../web/worker/pace.ts';

const RATE = 44100;
const tone = (n: number) => Float32Array.from({ length: n }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 300 * i) / RATE) + 0.1 * Math.sin((2 * Math.PI * 2500 * i) / RATE));

test('music as it should be has no clicks and no silence', () => {
  assert.deepEqual(looked(tone(RATE), RATE), { silent: 0, clicks: 0 });
});

test('a stretch of nothing in it is measured, and that it breaks off is a click', () => {
  const x = tone(RATE);
  x.fill(0, 20040, 20040 + 441);
  const r = looked(x, RATE);
  assert.ok(Math.abs(r.silent - 10) < 0.1, `${r.silent} ms`);
  assert.ok(r.clicks >= 1 && r.clicks <= 2);
});

test('a piece that comes twice is a click where it is joined', () => {
  const x = tone(RATE);
  x.set(x.slice(19000, 20000), 20040);
  const { clicks } = looked(x, RATE);
  assert.ok(clicks >= 1 && clicks <= 2, `${clicks}`);
});

test('two rows become one: times and numbers add up, the longest stay the longest', () => {
  const at = (name: string) => COLUMNS.indexOf(name);
  const row = (o: Record<string, number>) => COLUMNS.map((c) => o[c] ?? 0);
  const r = joined(row({ 'from s': 10, seconds: 10, doing: 1, sounds: 5, 'music ready s': 19, 'output latency': 90, tick: 100 }),
    row({ 'from s': 20, seconds: 10, doing: 2, sounds: 7, 'music ready s': 3, 'output latency': 40, tick: 200 }));
  assert.deepEqual([r[at('from s')], r[at('seconds')], r[at('doing')], r[at('sounds')], r[at('music ready s')], r[at('output latency')], r[at('tick')]],
    [10, 20, 3, 12, 3, 90, 200]);
  assert.equal(new Set(COLUMNS).size < COLUMNS.length, true); // "longest" twice: places, not names, tell them apart
  assert.equal(r.length, COLUMNS.length);
});

test('the sound test plays each way twice, none always first', () => {
  const firsts = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const parts = order().map((w) => w.name);
    for (const w of WAYS) assert.equal(parts.filter((n) => n === w.name).length, 2);
    firsts.add(parts[0]);
  }
  assert.equal(firsts.size, WAYS.length);
});

test('the samples that come next are found, wherever the browser is', () => {
  const x = tone(5000);
  assert.equal(follows(x.slice(936, 1000), x.slice(500, 4000), 500 + 128), 500);
  assert.equal(follows(x.slice(936, 1000), x.slice(500, 4000), 500 - 128), 500);
  assert.equal(follows(x.slice(936, 1000), x.slice(936, 1000), 64), 64); // nothing new
  assert.equal(follows(x.slice(36, 100), Float32Array.from(x.slice(500, 4000), (v) => v + 1), 0), -1);
});

test('the game tells its longest waits, and the time without a step', () => {
  const told: Pace[] = [];
  const watch = new PaceWatch((p) => told.push(p), 0);
  for (let t = 16; t <= 5008; t += 16) {
    if (t < 1000 || t > 3000) { if (t % 96 === 0) watch.step(t, t + 4); }
    watch.frame(t);
  }
  assert.equal(told.length, 1);
  assert.equal(told[0].frames, 313);
  assert.equal(told[0].wait, 16);
  assert.equal(told[0].step, 4);
  assert.ok(told[0].still > 2000 && told[0].still < 2200, `${told[0].still}`);
});

test('a gain goes on from where it is when it is told anew in the middle of a fade', () => {
  const said: [string, number, number?][] = [];
  const ctx = { createGain: () => ({ gain: {
    value: 1,
    cancelScheduledValues: (t: number) => said.push(['cancel', t]),
    setValueAtTime: (v: number, t: number) => said.push(['set', v, t]),
    linearRampToValueAtTime: (v: number, t: number) => said.push(['ramp', v, t]),
  } }) } as unknown as BaseAudioContext;
  const s = new Slope(ctx, 1);
  s.to(0, 10, 2);
  assert.equal(s.at(11), 0.5);
  s.to(1, 11, 1);
  assert.deepEqual(said.slice(3), [['cancel', 11], ['set', 0.5, 11], ['ramp', 1, 12]]);
  assert.equal(s.at(11.5), 0.75);
  assert.equal(s.at(99), 1);
});
