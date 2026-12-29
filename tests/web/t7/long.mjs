// Does a long session need more and more memory? (work package P6.12.) A mission of three hours of the
// game at ten times the speed, drawn, heard and saved by itself as always, and after it many missions
// started and left. Every minute, and after every mission: the memory of all the browser's processes
// (each shared page once) after a clearing up, the game's own memory and its textures.
//
//   tools/web.sh t7 long <out> [chromium|firefox] [hours of the game] [missions] [clock]
//
// With "clock" the mission runs at normal speed, so that its hours are hours of the clock as well, with 60 pictures a
// second. Of these only the ones of six seconds in every minute are drawn, ten a second, as the processor has to do it
// here; for the others the draw calls are left out.
//
// Without it the run takes six minutes for an hour of the game. Give it an end from outside that leaves room.
import { LAUNCH, OUT, display, engines, load, processes, reports, serve, sleep, undrawn } from './lib.mjs';

const [name = 'chromium', hours = '3', missions = '12', speed] = process.argv.slice(2);
const server = await serve();
const browser = await engines[name].launch({ ...LAUNCH[name], ...(name === 'chromium' ? { args: [...LAUNCH.chromium.args, '--js-flags=--expose-gc'] } : {}) });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const log = [];
page.on('console', (m) => log.push(m.text()));
page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
page.on('dialog', (d) => d.accept());
await page.addInitScript(() => {
  const W = globalThis.Worker;
  globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } };
});
const clock = speed === 'clock';
if (clock) await display(page, 10, 60);
await page.goto('http://127.0.0.1:8080/?stats&trace');
await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
// The counters as the game's thread sends them, every second while it draws
await page.evaluate(() => theWorker.addEventListener('message', (e) => { if (e.data.type === 'stats') { globalThis.counters = e.data; globalThis.countersAt = performance.now(); } }));
await sleep(20000); // what comes while the menu is there

const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
  const take = (e) => { if (e.data.type === 'sceneDone') { theWorker.removeEventListener('message', take); ok(e.data.ok); } };
  theWorker.addEventListener('message', take);
  theWorker.postMessage({ type: 'scene', steps });
}), steps);
let failures = 0;
let ticks = 0; // the game's steps by the clock since the page began, ten for a second at normal speed
const check = (ok, text) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}`); if (!ok) failures++; };
async function look(what) {
  if (name === 'chromium') for (const at of [page, ...page.workers()]) await at.evaluate(() => { globalThis.gc?.(); }).catch(() => {});
  await sleep(1500);
  const own = processes(name === 'firefox' ? /firefox/ : /chrom/), all = own.reduce((n, p) => n + p.pssMB, 0), swap = own.reduce((n, p) => n + p.swapMB, 0);
  const r = await page.evaluate(() => ({ memoryMB: counters.memoryMB, texturesMB: counters.texturesMB, fps: counters.second?.fps ?? 0, ticks: [...counters.done, counters.current].reduce((n, s) => n + s.step.ticks, 0), old: (performance.now() - countersAt) / 1000 }));
  ticks = r.ticks;
  const report = (await reports()).at(-1);
  console.log(`${what.padEnd(28)} ${String(all).padStart(5)} MB in all, ${swap} of it swapped out; the game ${r.memoryMB} MB, textures ${r.texturesMB} MB; ${r.fps.toFixed(1)} frames a second; load ${(await load()).split(' ')[0]}; the last report at ${report?.minutes} min`);
  if (r.old > 15) check(false, `the game's thread has not drawn for ${r.old.toFixed(0)} s`);
  return all;
}
const mean = (a) => a.reduce((n, x) => n + x, 0) / a.length;

await look('the menu');
check(await scene('map "Maps/An Age-Old Rivalry/An Age-Old Rivalry.dat" -1 Classic; reveal'), 'a mission begins');
await sleep(3000);
if (!clock) await page.keyboard.press('F8', { delay: 80 }); // ten times the speed
const course = [];
const from = ticks;
const played = () => (ticks - from) / 36000; // hours of the game
const most = Math.ceil(clock ? +hours * 60 * 1.1 : +hours * 6 * 1.5); // a busy machine may not keep up
for (let i = 1; i <= most && played() < +hours; i++) {
  if (clock) await undrawn(page, false);
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) { await page.keyboard.down(key); await sleep(1500); await page.keyboard.up(key); }
  if (clock) await undrawn(page, true);
  await sleep(52500);
  course.push(await look(`minute ${i}`));
  if (i % (clock ? 30 : 5) === 1) {
    if (clock) { await undrawn(page, false); await sleep(1000); }
    await page.screenshot({ path: `${OUT}/${name}-minute-${i}.png` });
  }
  console.log(`  ${played().toFixed(2)} hours of the game`);
}
check(played() >= +hours, `${played().toFixed(2)} hours of the game played in ${course.length} minutes`);
// The first third holds what a game brings up first: the sounds, the replay's save points, the automatic saves
const third = Math.floor(course.length / 3);
if (third > 0) {
  const [middle, last] = [mean(course.slice(third, 2 * third)), mean(course.slice(-third))];
  check(last < middle * 1.05, `the last third of the game takes ${last.toFixed(0)} MB, the one before ${middle.toFixed(0)}`);
}
const after = [];
for (let i = 1; i <= +missions; i++) {
  const map = ['Town Defence', 'A Farmers Wish', 'Barbarians'][i % 3];
  if (!await scene(`map "Maps/${map}/${map}.dat" -1 Classic; ticks 3000; save long-${i % 3}; load long-${i % 3}; ticks 300`)) check(false, `mission ${i}: ${map}`);
  await sleep(4000);
  after.push(await look(`mission ${i}: ${map}`));
}
if (after.length > 5) {
  const half = Math.floor(after.length / 2);
  const [first, second] = [mean(after.slice(0, half)), mean(after.slice(-half))];
  check(second < first * 1.05, `the later half of the missions takes ${second.toFixed(0)} MB, the one before ${first.toFixed(0)}`);
}
const bad = log.filter((l) => /PAGE ERROR|\[err\]|stopped with an error/.test(l));
check(bad.length === 0, `no errors${bad.length ? `: ${bad.slice(0, 3).join(' | ')}` : ''}`);
console.log(`the server: ${server.log.filter((l) => !l.startsWith('REPORT')).join(' | ')}`);
await browser.close();
process.exit(failures ? 1 : 0);
