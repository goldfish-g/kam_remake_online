// Drawing ahead switches itself on and off (web/worker/ahead.ts, Need), and nobody is to see it:
// around each change every picture of the display is looked at. Draw calls are left out (?bench=dry),
// and each picture is a colour instead, which is its number (gl.ts, mark), so that a missing one, an
// old one and an empty canvas are all told apart, without a graphics card.
//
// Usage: switch.mjs [chromium|firefox|webkit] [times]
//   With a limit on processors, use fixed ones (--cpuset-cpus): a quota stops all threads at once
import { LAUNCH, engines, load, serve, sleep } from './lib.mjs';

const [name = 'chromium', times = '6'] = process.argv.slice(2);
const server = await serve();
const browser = await engines[name].launch(LAUNCH[name]);
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const log = [];
page.on('console', (m) => log.push(m.text()));
page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
let failures = 0;
const check = (what, ok, more = '') => { if (!ok) failures++; console.log(`${ok ? 'ok   ' : 'FAILS'} ${name}: ${what}${more ? ` (${more})` : ''}`); };
const send = (m) => page.evaluate((m) => kmrWorker.postMessage(m), m);
const isOn = () => page.evaluate(() => !!document.querySelector('.pictures'));

await page.goto('http://127.0.0.1:8080/?bench=auto,hold,slow,dry');
await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 120000 });
// What is on the display at each of its pictures: the colour of the canvas that is on top
await page.evaluate(() => {
  const small = document.createElement('canvas');
  small.width = small.height = 1;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  globalThis.seen = [];
  const look = (t) => {
    requestAnimationFrame(look);
    const over = document.querySelector('.pictures');
    ctx.clearRect(0, 0, 1, 1);
    ctx.drawImage(over ?? document.querySelector('canvas'), 10, 10, 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    seen.push({ t, over: !!over, n: b === 255 && a === 255 ? r + 256 * g : -1 });
  };
  requestAnimationFrame(look);
});
/** What was seen from `ms` before to `ms` after each change, and as much of quiet play. */
const looked = () => page.evaluate(() => {
  const all = seen.splice(0), changes = [];
  for (let i = 40; i < all.length - 40; i++) if (all[i].over !== all[i - 1].over) changes.push({ on: all[i].over, seen: all.slice(i - 12, i + 13) });
  return { all, changes };
});
const describe = (s) => {
  const steps = s.slice(1).map((v, i) => v.n - s[i].n);
  return { empty: s.filter((v) => v.n < 0).length, back: steps.filter((d) => d < 0).length, still: steps.filter((d) => d === 0).length, longest: Math.max(...s.slice(1).map((v, i) => v.t - s[i].t)) };
};

// By itself: this game's steps take 28 ms
let after = 0;
for (; after < 15000 && !(await isOn()); after += 100) await sleep(100);
check('it switches itself on in a heavy game', await isOn(), `after ${after} ms, load ${await load()}`);
await sleep(5000);
check('and stays on', await isOn());
await send({ type: 'slow', ms: 0 });
let off = 0;
for (; off < 15000 && (await isOn()); off += 100) await sleep(100);
check('and off when the steps are short', !(await isOn()), `after ${off} ms`);
await sleep(1000);

// Again and again
await send({ type: 'slow', ms: 28 });
await send({ type: 'ahead', spare: 0 });
await sleep(1500);
await looked();
await sleep(4000);
const plain = describe((await looked()).all);
console.log(`       not ahead, 4 s: ${JSON.stringify(plain)}`);
await sleep(1000);
for (let i = 0; i < +times; i++) {
  await send({ type: 'ahead', spare: 2 }); await sleep(1500 + 37 * i);
  await send({ type: 'ahead', spare: 0 }); await sleep(1500 + 53 * i);
}
await sleep(1000);
const { changes } = await looked();
check('each change was seen', changes.length === 2 * times, `${changes.length}`);
for (const on of [true, false]) {
  const d = changes.filter((c) => c.on === on).map((c) => describe(c.seen));
  const sum = (k) => d.reduce((a, b) => a + b[k], 0);
  console.log(`       ${on ? 'on ' : 'off'}: ${JSON.stringify(d.map((x) => x.still))} pictures seen twice in the 25 around each`);
  check(`${on ? 'on' : 'off'}: never an empty canvas`, sum('empty') === 0, `${sum('empty')}`);
  check(`${on ? 'on' : 'off'}: never an older picture`, sum('back') === 0, `${sum('back')}`);
}
for (const c of changes.slice(0, 4)) console.log(`       ${c.on ? 'on ' : 'off'} ${c.seen.map((v) => `${v.over ? 'a' : 'd'}${v.n - c.seen[0].n}`).join(' ')}`);
check('no errors', !log.some((l) => /PAGE ERROR|crash/i.test(l)), log.filter((l) => /PAGE ERROR|crash/i.test(l)).slice(0, 3).join(' | '));
await browser.close();
server.stop();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
