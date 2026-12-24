// Pictures of what the speed test shows (T7 item f), drawn by the software renderer: the town and
// the whole map in view. Usage: views.mjs [browser ...]
import { LAUNCH, OUT, engines, reports, serve, sleep } from './lib.mjs';

const server = await serve();
for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium']) {
  const browser = await engines[name].launch(LAUNCH[name]);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto('http://127.0.0.1:8080/?bench=auto,quick');
  let last = '';
  for (let t = 0; t < 180 && !(await page.evaluate(() => document.body.dataset.bench)); t++) {
    const now = await page.evaluate(() => document.querySelector('.bench-progress')?.textContent ?? '');
    if (now !== last && now) {
      last = now;
      await sleep(3000);
      const file = now.replace(/^Speed test: /, '').replace(/[^a-z0-9]+/gi, '-');
      await page.screenshot({ path: `${OUT}/${name}-${file}.png` });
      console.log(`${name}: ${file}`);
    }
    await sleep(500);
  }
  await browser.close();
}
for (const r of await reports())
  for (const s of r.bench?.results ?? []) console.log(`${s.name.padEnd(10)} ${s.fps} fps, work avg ${s.work.avg} max ${s.work.max}, calls ${s.drawCalls}`);
server.stop();
