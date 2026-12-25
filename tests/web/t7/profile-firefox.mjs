// As profile.mjs, in Firefox (T7 item f): Firefox's own profiler, switched on by its environment,
// writes a profile as the browser closes; the last seconds of the game's worker are read from it.
//
// Usage: profile-firefox.mjs [scene steps] [seconds]
import { readFile, rm } from 'node:fs/promises';
import { LAUNCH, OUT, engines, load, serve, sleep } from './lib.mjs';

const [steps = 'reveal; view 125 91; zoom 0.1', seconds = '10'] = process.argv.slice(2);
const FILE = `${OUT}/firefox-profile.json`;
const server = await serve();
const browser = await engines.firefox.launch({
  ...LAUNCH.firefox,
  env: {
    ...process.env, MOZ_PROFILER_STARTUP: '1', MOZ_PROFILER_STARTUP_INTERVAL: '1', MOZ_PROFILER_STARTUP_ENTRIES: '16777216',
    MOZ_PROFILER_STARTUP_FEATURES: 'js', MOZ_PROFILER_STARTUP_FILTERS: 'DOM Worker', MOZ_PROFILER_SHUTDOWN: FILE,
  },
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto('http://127.0.0.1:8080/?bench=auto,dry,hold');
await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 180000 });
await page.evaluate((s) => new Promise((ok, no) => {
  kmrWorker.addEventListener('message', (e) => { if (e.data.type === 'sceneDone') e.data.ok ? ok() : no(new Error('scene failed')); });
  kmrWorker.postMessage({ type: 'scene', steps: s });
}), steps);
await sleep(6000 + Number(seconds) * 1000);
const at = await load();
await browser.close();
server.stop();

const threads = [];
const collect = (p) => { threads.push(...p.threads ?? []); for (const q of p.processes ?? []) collect(typeof q === 'string' ? JSON.parse(q) : q); };
collect(JSON.parse(await readFile(FILE, 'utf8')));
await rm(FILE);
// The game's worker is the one with the most samples of the module
const names = (t) => {
  const { stackTable, frameTable, stringTable } = t;
  const location = frameTable.schema.location, frame = stackTable.schema.frame, prefix = stackTable.schema.prefix;
  const clean = (s) => s.replace(/ \(https?:[^)]*\/([^/)]*)\)$/, ' ($1)').replace(/ \(kmr\.wasm:.*$/, '');
  return (stack) => {
    const out = [];
    for (let s = stack; s !== null && s !== undefined; s = stackTable.data[s][prefix]) out.push(clean(stringTable[frameTable.data[stackTable.data[s][frame]][location]]));
    return out;
  };
};
let best;
for (const t of threads) {
  if (!t.samples?.data?.length) continue;
  const { stack, time } = t.samples.schema;
  const end = t.samples.data[t.samples.data.length - 1][time];
  const last = t.samples.data.filter((s) => s[time] > end - Number(seconds) * 1000);
  const read = names(t);
  const stacks = last.map((s) => read(s[stack]));
  const game = stacks.filter((s) => s.some((f) => /KMR_FRAME|kmr_frame/i.test(f))).length;
  if (!best || game > best.game) best = { game, stacks, last, time, name: t.name };
}
const span = best.last[best.last.length - 1][best.time] - best.last[0][best.time];
console.log(`${steps}: ${best.name}, ${(span / 1000).toFixed(1)} s, ${best.stacks.length} samples, in the game ${(100 * best.game / best.stacks.length).toFixed(0)}%; load ${at}`);
const self = new Map(), total = new Map();
for (const s of best.stacks) {
  self.set(s[0], (self.get(s[0]) ?? 0) + 1);
  for (const f of new Set(s)) total.set(f, (total.get(f) ?? 0) + 1);
}
for (const [title, map, n] of [['self', self, 32], ['total', total, 60]]) {
  console.log(`-- ${title}, ms a second`);
  for (const [f, c] of [...map].sort((a, b) => b[1] - a[1]).slice(0, n)) console.log(`${(c * 1000 / best.stacks.length).toFixed(1).padStart(7)}  ${String(f).slice(0, 130)}`);
}
