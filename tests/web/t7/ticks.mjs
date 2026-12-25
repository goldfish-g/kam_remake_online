// Is one site's program slower than another's? The speed test's big battle, played from the saved game
// by both programs in turns, in one browser: the same ticks each time, so for every stretch of them the
// fastest pass counts. That is what the program needs; a busy machine only adds to it, now to the one
// and now to the other, which makes the ordinary speed test (bench.mjs) of little use there.
//
// WITH=<site before> SITE=<site now> tools/web.sh t7 ticks <out dir> [browser] [rounds]
// Both sites need the speed test's saved games (tools/web.sh bench). Fails if the new one is more than
// 5% slower.
import { writeFile } from 'node:fs/promises';
import { LAUNCH, OUT, engines, load, serve } from './lib.mjs';

const [name = 'chromium', rounds = '8'] = process.argv.slice(2);
const STRETCHES = 8, TICKS = 25;
const servers = [await serve(8080, '/with'), await serve(8081)];
const browser = await engines[name].launch(LAUNCH[name]);
console.log(`${name}, load ${await load()}`);

const programs = [];
for (const [what, port] of [['before', 8080], ['now', 8081]]) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await page.goto(`http://127.0.0.1:${port}/?bench=auto,dry,hold`);
  await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 300000 });
  const scene = async (steps) => {
    const r = await page.evaluate((steps) => new Promise((ok) => {
      const take = (e) => { if (e.data.type === 'sceneDone') { kmrWorker.removeEventListener('message', take); ok(e.data); } };
      kmrWorker.addEventListener('message', take);
      kmrWorker.postMessage({ type: 'scene', steps });
    }), steps);
    if (!r.ok) throw new Error(`${what}: ${steps}`);
    return r.ms;
  };
  programs.push({ what, scene, best: new Array(STRETCHES).fill(Infinity) });
}
for (let round = 0; round < +rounds; round++) {
  const line = [];
  for (const p of round % 2 ? [...programs].reverse() : programs) {
    await p.scene('load "Speed test"');
    let all = 0;
    for (let i = 0; i < STRETCHES; i++) {
      const ms = await p.scene(`ticks ${TICKS}`);
      p.best[i] = Math.min(p.best[i], ms);
      all += ms;
    }
    line.push(`${p.what} ${(all / STRETCHES / TICKS).toFixed(2)}`);
  }
  console.log(`  round ${round + 1}: ${line.sort().join(', ')} ms a tick`);
}
const [before, now] = programs.map((p) => p.best.reduce((a, b) => a + b) / STRETCHES / TICKS);
const slower = now / before - 1;
const text = `${name}: ${before.toFixed(2)} ms a tick before, ${now.toFixed(2)} now, ${slower >= 0 ? '+' : ''}${(100 * slower).toFixed(1)}%`;
console.log(`${text}; load ${await load()}`);
await writeFile(`${OUT}/${name}-ticks.txt`, `${text}\n`);
await browser.close();
for (const s of servers) s.stop();
process.exit(slower > 0.05 ? 1 : 0);
