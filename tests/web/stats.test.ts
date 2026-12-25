// The frame counters (web/worker/stats.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameStats, Histogram } from '../../web/worker/stats.ts';

const play = (s: FrameStats, from: number, n: number, every: number, work = 4) => {
  for (let i = 0; i < n; i++) s.frame({ start: from + i * every, end: from + i * every + work, drawn: true, calls: 100, saved: false });
  return from + n * every;
};

test('histogram: percentiles, maximum and counts above a limit', () => {
  const h = new Histogram();
  for (let i = 1; i <= 100; i++) h.add(i);
  assert.equal(h.at(0.5), 50);
  assert.equal(h.at(0.99), 99);
  assert.equal(h.above(50), 50);
  assert.equal(h.above(100), 0);
  assert.equal(h.summary().avg, 50.5);
  h.add(5000);
  assert.equal(h.max, 5000);
  assert.equal(h.above(50), 51);
});

test('an even 50 frames a second', () => {
  const s = new FrameStats(0);
  play(s, 0, 101, 20);
  const r = s.summary().current;
  assert.equal(r.frames, 101);
  assert.ok(Math.abs(r.fps - 50.4) < 0.5, `${r.fps}`);
  assert.deepEqual([r.interval.p50, r.interval.max, r.over50ms], [20, 20, 0]);
  assert.equal(r.work.avg, 4);
  assert.equal(r.drawCalls, 100);
});

test('the game\'s step is counted apart from the rest of the frame', () => {
  const s = new FrameStats(0);
  for (let i = 0; i < 60; i++) {
    const step = i % 6 === 0 ? { ms: 10, ticks: i === 0 ? 2 : 1 } : undefined;
    s.frame({ start: i * 16, end: i * 16 + (step ? 12 : 2), drawn: i !== 6, calls: 1, saved: false, step });
  }
  const r = s.summary().current;
  assert.deepEqual([r.step.frames, r.step.ticks, r.step.avg, r.step.max], [10, 11, 10, 10]);
  assert.deepEqual([r.rest.avg, r.rest.max], [2, 2]);
  assert.equal(r.work.max, 12);
});

test('a save that holds up the next frame is found, with its work', () => {
  const s = new FrameStats(0);
  let t = play(s, 0, 10, 16);
  s.frame({ start: t, end: t + 120, drawn: true, calls: 100, saved: true });
  t = play(s, t + 128, 10, 16);
  const r = s.summary().current;
  assert.equal(r.over50ms, 1);
  assert.deepEqual(r.saves, [{ at: 160, workMs: 120, intervalMs: 128 }]);
  assert.deepEqual(r.longest[0], { at: 160, workMs: 120, intervalMs: 128, saved: true });
  assert.equal(r.longest.length, 12);
});

test('frames the game does not draw count as time, not as frames', () => {
  const s = new FrameStats(0);
  for (let i = 0; i < 100; i++) s.frame({ start: i * 10, end: i * 10 + 1, drawn: i % 2 === 0, calls: 1, saved: false });
  const r = s.summary().current;
  assert.equal(r.frames, 50);
  assert.equal(r.undrawn, 50);
  assert.equal(r.interval.p50, 20);
});

test('hidden time is counted apart, minute by minute, and makes no long frame', () => {
  const s = new FrameStats(0);
  play(s, 0, 60, 16);
  s.setVisible(false, 1000);
  for (let t = 1020; t <= 151000; t += 20) s.frame({ start: t, end: t + 1, drawn: false, calls: 0, saved: false });
  s.setVisible(true, 151010);
  play(s, 151020, 60, 16);
  const r = s.summary();
  assert.equal(r.current.over50ms, 0);
  assert.ok(Math.abs(r.current.seconds - 2) < 0.1, `${r.current.seconds}`);
  assert.equal(r.hidden.length, 1);
  assert.equal(r.hidden[0].minutes.length, 3);
  assert.equal(r.hidden[0].minutes[0].perSecond, 50);
  assert.equal(r.hidden[0].longestGapMs, 20);
});

test('segments are kept apart, and the change between them is in neither', () => {
  const s = new FrameStats(0, 'one');
  play(s, 0, 50, 20);
  s.begin('two', 9000);
  play(s, 9000, 50, 40);
  const r = s.summary();
  assert.equal(r.done.length, 1);
  assert.equal(r.done[0].name, 'one');
  assert.equal(r.current.name, 'two');
  assert.equal(r.current.interval.max, 40);
});

test('the last second', () => {
  const s = new FrameStats(0);
  play(s, 0, 30, 33);
  assert.equal(s.takeSecond(999), undefined);
  assert.deepEqual(s.takeSecond(1000), { fps: 30, worst: 33 });
  assert.equal(s.takeSecond(1500), undefined);
});
