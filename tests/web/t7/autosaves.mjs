// T7 item f: the automatic saves of the speed test's saved game at the game's normal speed, one for
// each minute of the game: how long each held the picture, and how long the game worked on it. Draw
// calls left out, 1920 x 1080. The speed test itself has them at three times the speed.
//
// Usage: autosaves.mjs [seconds] [browser ...]
import { LAUNCH, engines, load, reports, serve, sleep } from './lib.mjs';

const [seconds = '200', ...names] = process.argv.slice(2);
const server = await serve();
for (const name of names.length ? names : ['chromium', 'firefox']) {
  const known = new Set((await reports()).map((r) => r.session));
  const before = await load();
  const browser = await engines[name].launch(LAUNCH[name]);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto('http://127.0.0.1:8080/?bench=auto,dry,hold');
  await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 180000 });
  await sleep(Number(seconds) * 1000 + 16000); // the page reports every fifteen seconds
  await browser.close();
  const report = (await reports()).find((r) => !known.has(r.session));
  const s = report.segments[report.segments.length - 1];
  console.log(`${name}: ${s.seconds} s at ${s.fps} fps; work avg ${s.work.avg} p95 ${s.work.p95} max ${s.work.max}; interval max ${s.interval.max}, over 50 ms ${s.over50ms}; `
    + `saves (work/picture held, ms) ${s.saves.map((x) => `${x.workMs}/${x.intervalMs}`).join(' ') || '-'}; load ${before} to ${await load()}`);
}
server.stop();
