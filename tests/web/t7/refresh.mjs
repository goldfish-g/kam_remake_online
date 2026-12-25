// Drawing ahead on displays of other speeds (web/worker/ahead.ts, web/shell/pictures.ts): the heavy save
// with steps about as long as a picture is shown, as on the owner's PC, and draw calls left out. It must
// switch itself on, show every picture, and stay on when the page stands still for a moment.
//
// Usage: refresh.mjs [ms a step] [hz ...]
import { LAUNCH, engines, display, load, serve, sleep } from './lib.mjs';

const [step = '17', ...rates] = process.argv.slice(2);
const server = await serve();
let failures = 0;
for (const hz of (rates.length ? rates : ['60', '90', '120', '144']).map(Number)) {
  const browser = await engines.chromium.launch(LAUNCH.chromium);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const check = (what, ok, more = '') => { if (!ok) failures++; console.log(`${ok ? 'ok   ' : 'FAILS'} ${hz} Hz: ${what}${more ? ` (${more})` : ''}`); };
  const ask = (type, request) => page.evaluate(([type, request]) => new Promise((ok) => {
    const take = (e) => { if (e.data.type === type) { kmrWorker.removeEventListener('message', take); ok(e.data); } };
    kmrWorker.addEventListener('message', take);
    kmrWorker.postMessage(request);
  }), [type, request]);
  const measured = async (ms) => {
    await ask('segmentDone', { type: 'segment', name: 'x' });
    await sleep(ms);
    return (await ask('segmentDone', { type: 'segment', name: 'y' })).summary;
  };
  const isOn = () => page.evaluate(() => !!document.querySelector('.pictures'));
  const line = (s) => `${s.fps} fps, 99 % within ${s.interval.p99} ms, longest ${s.interval.max}, step ${s.step.avg}, ahead ${Math.round(100 * s.ahead)} %, undrawn ${s.undrawn}`;

  await display(page, hz);
  await page.goto('http://127.0.0.1:8080/?bench=auto,hold,dry');
  await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 120000 });
  await sleep(3000); // the first steps after loading are long
  const quick = await measured(3000);
  const pictures = hz / Math.ceil(8.8 / (1000 / hz));
  console.log(`       ${hz} Hz: short steps: ${line(quick)}; load ${await load()}`);
  await page.evaluate((ms) => kmrWorker.postMessage({ type: 'slow', ms }), +step);
  let after = 0;
  for (; after < 10000 && !(await isOn()); after += 100) await sleep(100);
  // The page is held up as the display takes over: not a reason to give up
  await page.evaluate(async () => {
    for (let i = 0; i < 4; i++) {
      const from = performance.now();
      while (performance.now() - from < 130);
      await new Promise((ok) => setTimeout(ok, 250));
    }
  });
  await sleep(1000);
  const on = await measured(8000);
  check('it switches itself on, stays on, and shows every picture', on.ahead > 0.99 && on.fps > pictures * 0.97, `after ${after} ms; ${line(on)}`);
  console.log(`       ${hz} Hz: ${JSON.stringify(on.longest.slice(0, 4))}`);
  await browser.close();
}
server.stop();
process.exit(failures ? 1 : 0);
