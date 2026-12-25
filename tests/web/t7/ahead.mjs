// Pictures drawn before their time (web/worker/ahead.ts, web/shell/pictures.ts), looked at on the
// heavy save with steps as long as the phone's (?bench=slow): what is seen is the game, input, pause
// and a new window size work, and switching it off leaves nothing behind.
//
// Usage: ahead.mjs [chromium|firefox] [pictures ahead] [dry]
//   dry: draw calls left out, to count pictures without a graphics card; without it, to look at them.
//   With a limit on processors, use fixed ones (--cpuset-cpus): a quota stops all threads at once
import { LAUNCH, OUT, engines, load, serve, sleep } from './lib.mjs';

const [name = 'chromium', spare = '2', dry] = process.argv.slice(2);
const server = await serve();
const browser = await engines[name].launch(LAUNCH[name]);
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const log = [];
page.on('console', (m) => log.push(m.text()));
page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
let failures = 0;
const check = (what, ok, more = '') => { if (!ok) failures++; console.log(`${ok ? 'ok   ' : 'FAILS'} ${name}: ${what}${more ? ` (${more})` : ''}`); };
const shot = (n) => page.screenshot({ path: `${OUT}/${name}-${n}.png` });
const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
  const take = (e) => { if (e.data.type === 'sceneDone') { kmrWorker.removeEventListener('message', take); ok(e.data.ok); } };
  kmrWorker.addEventListener('message', take);
  kmrWorker.postMessage({ type: 'scene', steps });
}), steps);
/** A stretch of play, with its counters. */
const measured = (during) => page.evaluate(() => new Promise((ok) => {
  const take = (e) => { if (e.data.type === 'segmentDone') { kmrWorker.removeEventListener('message', take); ok(); } };
  kmrWorker.addEventListener('message', take);
  kmrWorker.postMessage({ type: 'segment', name: 'x' });
})).then(during).then(() => page.evaluate(() => new Promise((ok) => {
  const take = (e) => { if (e.data.type === 'segmentDone') { kmrWorker.removeEventListener('message', take); ok(e.data.summary); } };
  kmrWorker.addEventListener('message', take);
  kmrWorker.postMessage({ type: 'segment', name: 'y' });
})));
const line = (s) => `${s.fps} fps, longest wait ${s.interval.max} ms, step ${s.step.avg} ms`;
const canvases = () => page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => `${c.className || c.id} ${c.width}x${c.height}`).join(', '));

await page.goto('http://127.0.0.1:8080/?bench=auto,hold,slow' + (dry ? ',dry' : ''));
await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 120000 });
await scene('reveal; view 125 91; zoom 1');
await sleep(1500);
console.log(`       load ${await load()}; as it is: ${line(await measured(() => sleep(4000)))}`);
await shot('1-as-it-is');

await page.evaluate((n) => kmrPictures.ahead(+n), spare);
await sleep(1000);
const ahead = await measured(() => sleep(4000));
check(`${spare} pictures ahead`, !dry || (ahead.fps > 58.5 && ahead.interval.max < 40), line(ahead));
check('the pictures are shown over the game', /pictures 1280x900/.test(await canvases()), await canvases());
await shot('2-ahead');

// Input: the arrow key moves the view as long as it is held
const before = await page.screenshot();
await page.keyboard.down('ArrowRight'); await sleep(1500); await page.keyboard.up('ArrowRight'); await sleep(300);
await shot('3-moved');
check('the view moves with the arrow key', Buffer.compare(before, await page.screenshot()) !== 0);
await page.mouse.click(103, 385); await sleep(500); // a button of the side bar
await shot('4-clicked');

await page.setViewportSize({ width: 1100, height: 800 }); await sleep(1500);
check('a new window size', /pictures 1100x800/.test(await canvases()), await canvases());
await shot('5-smaller');

// Paused: no step comes, the game is still drawn
await page.keyboard.press('p'); await sleep(1000);
const paused = await measured(() => sleep(2000));
check('paused, the game is still drawn', paused.frames > (dry ? 110 : 0) && paused.step.ticks === 0, `${paused.fps} fps, ${paused.step.ticks} ticks`);
await page.keyboard.press('p'); await sleep(1000);
const on = await measured(() => sleep(2000));
check('and plays on', on.step.ticks >= 18 && on.step.ticks <= 23, `${on.step.ticks} ticks in 2 s`);

await page.evaluate(() => kmrPictures.ahead(0)); await sleep(800);
check('switched off, only the game\'s own canvas is left', !/pictures/.test(await canvases()), await canvases());
const off = await measured(() => sleep(2000));
check('and is drawn on', off.frames > (dry ? 90 : 0) && off.step.ticks >= 18, line(off));
await shot('6-off');
check('no errors', !log.some((l) => /PAGE ERROR|crash|error/i.test(l)), log.filter((l) => /PAGE ERROR|crash|error/i.test(l)).slice(0, 3).join(' | '));
await browser.close();
server.stop();
process.exit(failures ? 1 : 0);
