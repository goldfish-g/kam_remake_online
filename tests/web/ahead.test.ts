// Pictures drawn before their time (web/worker/ahead.ts): which one is drawn next, played through
// against a display that shows one every 16.7 ms and a game whose every sixth picture has a long step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextStep, Slots } from '../../web/worker/ahead.ts';
import { FrameStats } from '../../web/worker/stats.ts';

const PERIOD = 1000 / 60;

/** Plays `pictures` display frames; a picture takes `draw` ms, every sixth `step` ms more. */
function play(spare: number, draw: number, step: number, frames = 600) {
  const slots = new Slots(spare);
  const drawn: { slot: number; ready: number }[] = [];
  let now = 0, shown = 0, n = 0;
  for (let f = 0; f < frames; f++) {
    const at = f * PERIOD;
    // The display's message waits while a picture is drawn; only the last one counts then
    slots.shown(at, PERIOD);
    now = Math.max(now, at);
    for (let slot; now < at + PERIOD && (slot = slots.next(now)) !== undefined;) {
      now += draw + (n++ % 6 === 0 ? step : 0);
      slots.drew(draw);
      drawn.push({ slot, ready: now });
    }
  }
  const missed = drawn.filter((d) => d.ready > d.slot).length;
  for (const d of drawn) if (d.ready <= d.slot) shown++;
  return { drawn, missed, shown };
}

test('two pictures ahead hide a step of 28 ms, none ahead do not', () => {
  assert.ok(play(2, 5, 28).missed <= 1);
  assert.ok(play(2, 5, 40).missed <= 1);
  assert.ok(play(0, 5, 28).missed > 50);
});

test('every slot gets one picture, in order, and none is drawn for the past', () => {
  const { drawn } = play(2, 5, 28);
  // The first one, with nothing ready before it, comes too late, and slots pass meanwhile
  for (let i = 2; i < drawn.length; i++) assert.ok(Math.abs(drawn[i].slot - drawn[i - 1].slot - PERIOD) < 0.01, `picture ${i}`);
  assert.ok(drawn.length >= 597);
});

test('no more are drawn than were asked for', () => {
  const slots = new Slots(2);
  assert.equal(slots.next(0), undefined); // the display has not been heard of
  slots.shown(100, 10);
  assert.deepEqual([101, 101, 101, 101].map((t) => slots.next(t)), [110, 120, 130, undefined]);
  slots.shown(110, 10);
  assert.deepEqual([111, 111].map((t) => slots.next(t)), [140, undefined]);
});

test('after a long stop it goes on with the next picture instead of catching up', () => {
  const slots = new Slots(2);
  slots.shown(0, 10);
  slots.next(1);
  assert.equal(slots.next(995), 1000);
});

test('the next step is expected as long after the last as that after the one before', () => {
  const next = new NextStep();
  for (let i = 0; i < 60; i++) { next.begin(i * 50); next.end(i * 50 + 20); }
  assert.ok(Math.abs(next.due! - (59 * 50 + 50)) < 1);
  const quick = new NextStep();
  for (let i = 0; i < 60; i++) { quick.begin(i * 100); quick.end(i * 100 + 2); }
  assert.equal(quick.due, undefined); // no help needed
});

test('pictures drawn ahead are counted when they are shown', () => {
  const s = new FrameStats(0);
  for (let i = 0; i < 60; i++) {
    s.frame({ start: i * 16, end: i * 16 + 4, drawn: true, calls: 3, saved: false, ahead: true });
    if (i % 2 === 0) s.shown(i * 16 + 30);
  }
  s.spun(96);
  const r = s.begin('next', 960);
  assert.equal(r.frames, 30);
  assert.equal(r.interval.avg, 32);
  assert.equal(r.work.avg, 4);
  assert.equal(r.busy, 0.35);
  assert.equal(r.spun, 0.1);
});
