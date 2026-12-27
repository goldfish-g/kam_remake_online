// The phone's screen that stays on during a game (web/shell/screen.ts, web/worker/rest.ts), against a
// browser that lets go of it as browsers do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScreenOn } from '../../web/shell/screen.ts';
import { LONG, RestWatch } from '../../web/worker/rest.ts';

class FakeLock {
  released = false;
  private heard: (() => void)[] = [];
  addEventListener(_: string, heard: () => void): void { this.heard.push(heard); }
  async release(): Promise<void> {
    if (this.released) return;
    this.released = true;
    for (const h of this.heard) h();
  }
}
const settled = () => new Promise((ok) => setImmediate(ok));
function browser() {
  const locks: FakeLock[] = [];
  const page = {
    hidden: false, no: false,
    async request() {
      if (page.hidden || page.no) throw new Error('NotAllowedError');
      locks.push(new FakeLock());
      return locks.at(-1)!;
    },
  };
  return { page, locks, held: () => locks.filter((l) => !l.released).length };
}

test('the screen is kept on from the start of a game to its end, with one lock', async () => {
  const { page, locks, held } = browser();
  const screen = new ScreenOn(page);
  screen.again(); // a touch in the menu
  await settled();
  assert.equal(held(), 0);
  screen.want(true);
  screen.want(true);
  screen.again();
  await settled();
  assert.deepEqual([held(), locks.length, screen.on], [1, 1, true]);
  screen.want(false);
  await settled();
  assert.deepEqual([held(), screen.on], [0, false]);
});

test('it comes back after another app, and after the browser let go of it', async () => {
  const { page, locks, held } = browser();
  const screen = new ScreenOn(page);
  screen.want(true);
  await settled();
  page.hidden = true;
  await locks[0].release(); // the browser's doing
  screen.again();
  await settled();
  assert.deepEqual([held(), screen.on], [0, false]);
  page.hidden = false;
  screen.again();
  await settled();
  assert.equal(held(), 1);
  await locks[1].release(); // a low battery, for one
  page.no = true;
  screen.again();
  await settled();
  assert.deepEqual([held(), screen.counts.refused], [0, 1]);
  page.no = false;
  screen.again(); // the next touch
  await settled();
  assert.equal(held(), 1);
});

test('a game that ends while the browser still thinks leaves nothing behind', async () => {
  const { page, held } = browser();
  const screen = new ScreenOn(page);
  screen.want(true);
  screen.want(false);
  await settled();
  assert.deepEqual([held(), screen.on], [0, false]);
});

test('without the function, as at an address that is not secure, nothing happens', () => {
  const screen = new ScreenOn({ hidden: false });
  screen.want(true);
  screen.again();
  screen.want(false);
  assert.equal(screen.on, false);
});

test('the game rests when no step has come for long, and until the next one', () => {
  const told: boolean[] = [];
  const watch = new RestWatch((resting) => told.push(resting));
  watch.moved(1000);
  for (let t = 1000; t <= 1000 + LONG; t += 1000) watch.frame(t);
  assert.deepEqual(told, []);
  watch.frame(1001 + LONG);
  watch.frame(9000 + LONG);
  assert.deepEqual(told, [true]);
  watch.moved(9100 + LONG);
  watch.frame(9200 + LONG);
  assert.deepEqual(told, [true, false]);
});
