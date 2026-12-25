// Pictures drawn before their time (web/worker/ahead.ts): which one is drawn next, played through
// against a display that shows one every 16.7 ms and a game whose every sixth picture has a long step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Need, NextStep, Slots } from '../../web/worker/ahead.ts';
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

/**
 * Seconds of play on a device: `steps` a second of `step(i)` ms, pictures of `draw` ms at most every
 * `period` ms, as the display gives them. Returns the seconds in which pictures were drawn ahead.
 */
function device(need: Need, from: number, seconds: number, d: { steps?: number; step: (i: number) => number; draw?: number; period?: number; shown?: number }): string {
  const { steps = 10, draw = 4, period = PERIOD } = d;
  let t = from * 1000, due = t, n = 0, states = '';
  for (let s = from; s < from + seconds; s++) {
    while (t < (s + 1) * 1000) {
      const step = t >= due ? d.step(n++) : undefined;
      if (step !== undefined) due += 1000 / steps;
      need.played(t, draw, step, true);
      need.judge(t);
      // Ahead, the display has a picture each time, or as many as it is said
      if (need.on) for (let k = 0; k < (d.shown ?? 60) / 60; k++) if (d.shown === undefined || Math.random() * 60 < d.shown) need.shown();
      const work = draw + (step ?? 0);
      t += need.on ? period : Math.max(1, Math.ceil(work / period)) * period;
    }
    states += need.on ? 'A' : '.';
  }
  return states;
}

test('a phone in a big battle gets pictures ahead within three seconds, and keeps them', () => {
  const s = device(new Need(), 0, 60, { step: (i) => 15 + (i * 7) % 25 });
  assert.match(s, /^\.{1,3}A+$/);
});

test('ordinary missions do not, nor do they for a long step now and then', () => {
  assert.match(device(new Need(), 0, 60, { step: () => 8 }), /^\.+$/);
  assert.match(device(new Need(), 0, 60, { step: (i) => (i % 5 === 0 ? 30 : 4) }), /^\.+$/);
  assert.match(device(new Need(), 0, 60, { steps: 60, step: () => 3 }), /^\.+$/); // six times the speed
});

test('nor does the menu, or a device whose graphics card is the slow part, or one that has no time left', () => {
  assert.match(device(new Need(), 0, 20, { steps: 0.001, step: () => 0 }), /^\.+$/);
  assert.match(device(new Need(), 0, 20, { step: () => 30, period: 90 }), /^\.+$/);
  assert.match(device(new Need(), 0, 20, { steps: 10, step: () => 95 }), /^\.+$/);
});

test('it ends some seconds after the steps have become short, and begins again with long ones', () => {
  const need = new Need();
  device(need, 0, 10, { step: () => 28 });
  assert.match(device(need, 10, 20, { step: () => 5 }), /^A{4,6}\.+$/);
  assert.match(device(need, 30, 20, { step: () => 28 }), /^\.{1,3}A+$/);
});

test('steps around the limit do not switch it on and off all the time', () => {
  const s = device(new Need(), 0, 300, { step: (i) => 6 + (i * 37) % 13 });
  assert.ok((s.match(/\.A|A\./g) ?? []).length <= 2, s);
});

test('where it shows fewer pictures than not to, it ends, and is tried again ever later', () => {
  const s = device(new Need(), 0, 240, { step: () => 28, shown: 25 });
  const runs = s.match(/A+/g)!;
  assert.ok(runs.every((r) => r.length <= 3), s);
  assert.ok(runs.length <= 4, s);
});

test('a saved game being loaded, or a page that was hidden, tells it nothing', () => {
  const need = new Need();
  device(need, 0, 1, { step: () => 28 });
  assert.equal(need.judge(9000), false);
  need.forget(20000);
  assert.equal(need.on, false);
});

test('pictures drawn ahead are counted when they are shown', () => {
  const s = new FrameStats(0);
  for (let i = 0; i < 60; i++) {
    s.frame({ start: i * 16, end: i * 16 + 4, drawn: true, calls: 3, saved: false, ahead: true });
    if (i % 2 === 0) s.shown(i * 16 + 30, true);
  }
  s.spun(96);
  const r = s.begin('next', 960);
  assert.equal(r.frames, 30);
  assert.equal(r.ahead, 1);
  assert.equal(r.interval.avg, 32);
  assert.equal(r.work.avg, 4);
  assert.equal(r.busy, 0.35);
  assert.equal(r.spun, 0.1);
});
