// T7 item g: how long the page takes to start on a first visit, on a reload and after a browser
// restart, step by step as its worker marks them, and the memory of all the browser's processes
// (each shared page counted once) in the menu and with the speed test's saved game running.
//
// Usage: loading.mjs [browser ...]
import { LAUNCH, engines, load, processes, reports, serve, sleep, until } from './lib.mjs';

const server = await serve();
// The report of the visit under way: one not seen before
const seen = new Set();
const newReport = () => until(async () => {
  const r = (await reports()).find((x) => !seen.has(x.session));
  if (r) seen.add(r.session);
  return r;
}, 40000);
const memory = (name) => processes(name === 'firefox' ? /firefox/ : /chrom/).reduce((n, p) => n + p.pssMB, 0);
for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox']) {
  const profile = `/tmp/loading-${name}`;
  let context = await engines[name].launchPersistentContext(profile, { ...LAUNCH[name], viewport: { width: 1920, height: 1080 } });
  const empty = memory(name);
  const visit = async (what, go) => {
    const page = context.pages()[0] ?? await context.newPage();
    const from = Date.now();
    await go(page);
    await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 240000, polling: 100 });
    const seconds = (Date.now() - from) / 1000;
    let peak = 0;
    for (let i = 0; i < 6; i++) { await sleep(500); peak = Math.max(peak, memory(name)); }
    const known = await newReport();
    console.log(`${name} ${what.padEnd(17)} ${seconds.toFixed(1).padStart(5)} s to the menu; ${known ? known.start.map((s) => `${s.step} ${(s.ms / 1000).toFixed(1)}`).join(', ') : 'no report'}; ${peak - empty} MB more than the empty browser; load ${await load()}`);
  };
  await visit('first visit', (p) => p.goto('http://127.0.0.1:8080/?stats'));
  await visit('reload', (p) => p.reload());
  await context.close();
  context = await engines[name].launchPersistentContext(profile, { ...LAUNCH[name], viewport: { width: 1920, height: 1080 } });
  await visit('after a restart', (p) => p.goto('http://127.0.0.1:8080/?stats'));
  const page = context.pages()[0];
  await page.goto('http://127.0.0.1:8080/?bench=auto,hold');
  await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 240000 });
  let peak = 0;
  for (let i = 0; i < 20; i++) { await sleep(1000); peak = Math.max(peak, memory(name)); }
  const { session } = (await newReport()) ?? {};
  await sleep(16000);
  const r = (await reports()).find((x) => x.session === session);
  console.log(`${name} heavy saved game: ${peak} MB for all processes at the most (${empty} MB empty); of that the game's memory ${r.memoryMB} MB, textures ${r.texturesMB} MB`);
  await context.close();
}
server.stop();
process.exit(0);
