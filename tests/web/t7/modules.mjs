// Compares builds of the game module on the speed test's saved game (T7 item f), draw calls left
// out: the game's own time for a frame that plays no tick (the median: ticks fall on fewer than
// half the frames) and for one that does (the 95th percentile). The builds are the site's
// modules/<name>.wasm; they take turns, so that the machine's other load falls on all of them.
//
// Usage: modules.mjs [rounds] [browser ...]
import { copyFile, readdir, rm } from 'node:fs/promises';
import { LAUNCH, engines, load, serve, sleep } from './lib.mjs';

const [rounds = '2', ...names] = process.argv.slice(2);
const SITE = '/w/site';
const builds = (await readdir(`${SITE}/modules`)).filter((f) => f.endsWith('.wasm')).sort();
await rm(`${SITE}/kmr.wasm.gz`, { force: true });
const server = await serve();
const VIEWS = { town: 'reveal; view 125 91; zoom 1', half: 'view 125 91; zoom 0.5', map: 'view 125 91; zoom 0.1' };
const results = {};
for (const name of names.length ? names : ['chromium'])
  for (let round = 1; round <= Number(rounds); round++)
    for (const build of builds) {
      await copyFile(`${SITE}/modules/${build}`, `${SITE}/kmr.wasm`);
      const browser = await engines[name].launch(LAUNCH[name]);
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      await page.goto('http://127.0.0.1:8080/?bench=auto,dry,hold');
      await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 180000 });
      const line = [];
      for (const [view, steps] of Object.entries(VIEWS)) {
        const s = await page.evaluate(async (steps) => {
          const ask = (type, message) => new Promise((ok) => {
            const take = (e) => { if (e.data.type === type) { kmrWorker.removeEventListener('message', take); ok(e.data); } };
            kmrWorker.addEventListener('message', take);
            kmrWorker.postMessage(message);
          });
          const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
          await ask('sceneDone', { type: 'scene', steps });
          await wait(3000);
          await ask('segmentDone', { type: 'segment', name: 'view' });
          await wait(5000);
          return (await ask('segmentDone', { type: 'segment', name: 'between' })).summary;
        }, steps);
        line.push(`${view} ${s.fps} fps (${s.undrawn} not drawn), ${s.work.p50}/${s.work.p95} ms`);
        (results[`${name} ${build} ${view}`] ??= []).push([s.work.p50, s.work.p95]);
      }
      console.log(`${name} round ${round} ${build.padEnd(16)} ${line.join('   ')}   load ${await load()}`);
      await browser.close();
      await sleep(500);
    }
const best = (v, i) => Math.min(...v.map((x) => x[i])).toFixed(1);
console.log('\nbest of the rounds, without a tick / with one');
for (const [key, v] of Object.entries(results)) console.log(`${key.padEnd(40)} ${best(v, 0)} / ${best(v, 1)} ms`);
server.stop();
