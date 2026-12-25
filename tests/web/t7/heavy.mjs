// A heavy game as it is played, with pictures drawn ahead because its steps are long (?bench=slow; web/
// worker/ahead.ts, Need): the speeds, pause, saving, loading and leaving the mission; then an ordinary
// mission, where nothing is drawn ahead. Draw calls are left out, so that a graphics card is not needed.
//
// Usage: heavy.mjs [chromium|webkit]
//   With a limit on processors, use fixed ones (--cpuset-cpus): a quota stops all threads at once
import { LAUNCH, engines, load, serve, sleep, until } from './lib.mjs';

const [name = 'chromium'] = process.argv.slice(2);
const server = await serve();
const browser = await engines[name].launch(LAUNCH[name]);
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const log = [];
page.on('console', (m) => log.push(m.text()));
page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
let failures = 0;
const check = (what, ok, more = '') => { if (!ok) failures++; console.log(`${ok ? 'ok   ' : 'FAILS'} ${name}: ${what}${more ? ` (${more})` : ''}`); };
const ask = (type, request) => page.evaluate(([type, request]) => new Promise((ok) => {
  const take = (e) => { if (e.data.type === type) { kmrWorker.removeEventListener('message', take); ok(e.data); } };
  kmrWorker.addEventListener('message', take);
  kmrWorker.postMessage(request);
}), [type, request]);
const scene = async (steps) => (await ask('sceneDone', { type: 'scene', steps })).ok;
const measured = async (ms) => {
  await ask('segmentDone', { type: 'segment', name: 'x' });
  await sleep(ms);
  return (await ask('segmentDone', { type: 'segment', name: 'y' })).summary;
};
const isOn = () => page.evaluate(() => !!document.querySelector('.pictures'));
const line = (s) => `${s.fps} fps, longest wait ${s.interval.max} ms, ${s.step.ticks} ticks, ahead ${Math.round(100 * s.ahead)} %`;
const key = async (k) => { await page.keyboard.press(k); await sleep(300); };

await page.goto('http://127.0.0.1:8080/?bench=auto,hold,slow,dry');
await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 120000 });
check('a heavy game: pictures are drawn ahead', await until(isOn, 10000, 100), `load ${await load()}`);
await sleep(1000);
let s = await measured(5000);
check('and it is smooth', s.fps > 58.5 && s.interval.max < 40 && s.ahead > 0.99 && Math.abs(s.step.ticks - 50) <= 2, line(s));

// F5 to F8: once, three, six and ten times the speed. A step takes 28 ms here, so more than thirty a
// second leave no time
await key('F6');
s = await measured(5000);
check('three times the speed', s.step.ticks > 100, line(s));
await key('F5');
s = await measured(4000);
check('and once again', s.step.ticks >= 37 && s.step.ticks <= 44, line(s));
await until(isOn, 10000, 100);

await key('p');
s = await measured(2000);
check('paused', s.step.ticks === 0 && s.fps > 55, line(s));
await sleep(5000);
check('a long pause ends drawing ahead', !(await isOn()));
await key('p');
s = await measured(2000);
check('and played on', s.step.ticks >= 18 && s.step.ticks <= 23, line(s));
check('and drawn ahead again', await until(isOn, 10000, 100));

await sleep(1000);
check('saved while it is on', await scene('save ahead'));
s = await measured(3000);
check('and played on', s.step.ticks >= 26, line(s));
check('loaded while it is on', await scene('load ahead'));
s = await measured(3000);
check('and played on', s.step.ticks >= 26, line(s));
check('still drawn ahead', await until(isOn, 10000, 100));
s = await measured(4000);
check('and smooth', s.fps > 58.5 && s.interval.max < 40, line(s));

// Leaving: the last of the four tabs, leave, yes, and back to the menu from the results. The page is
// told when there is no game to lose
await page.evaluate(() => kmrWorker.addEventListener('message', (e) => { if (e.data.type === 'leaveWarning') globalThis.inGame = e.data.enable; }));
await page.mouse.click(168, 386); await sleep(700);
await page.mouse.click(105, 583); await sleep(700);
await page.mouse.click(105, 523); await sleep(2000);
await page.mouse.click(265, 692);
check('left while it is on', await until(() => page.evaluate(() => globalThis.inGame === false), 10000, 100));
await sleep(8000);
check('nothing is drawn ahead in the menu', !(await isOn()), line(await measured(2000)));

// An ordinary mission: the same page, and steps as they are
await page.evaluate(() => kmrWorker.postMessage({ type: 'slow', ms: 0 }));
check('an ordinary mission starts', await scene('campaign TSK 1'));
await sleep(6000);
s = await measured(15000);
check('there nothing is drawn ahead', s.ahead === 0 && !(await isOn()), line(s));
check('no errors', !log.some((l) => /PAGE ERROR|crash|exception/i.test(l)), log.filter((l) => /PAGE ERROR|crash|exception/i.test(l)).slice(0, 3).join(' | '));
await browser.close();
server.stop();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
