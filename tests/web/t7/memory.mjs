// How much memory the page takes while it downloads and unpacks the game's files (work package P8.2):
// a first visit to the menu, in the menu while the later files come, in the first mission (the
// tutorial), and a second visit. Counted are all the browser's processes (each shared page once), less
// what the empty browser takes, five times a second; "at the end" is the lowest of the last three seconds,
// "in use" what is left once Chromium has cleared away what nothing uses any more.
//
// Usage: memory.mjs [--mbit <n>] [browser ...]    (--mbit: the line's speed; default: as fast as it goes)
import { LAUNCH, engines, line, load, processes, reports, serve, sleep } from './lib.mjs';

const args = process.argv.slice(2);
const mbit = args[0] === '--mbit' ? Number(args.splice(0, 2)[1]) : 0;
if (mbit) line(mbit, 8081, 8080);
const server = await serve();
// Which of the browser's processes have how much, at the last look and at the highest one
let kinds = {}, highest = {};
const memory = (name) => {
  kinds = {};
  for (const p of processes(name === 'firefox' ? /firefox/ : /chrom/)) {
    const kind = /--type=([\w-]+)/.exec(p.args)?.[1] ?? / (tab|rdd|socket|gpu|utility)$/.exec(p.args)?.[1] ?? 'browser';
    kinds[kind] = (kinds[kind] ?? 0) + p.pssMB;
  }
  return Object.values(kinds).reduce((n, mb) => n + mb, 0);
};
const inWords = (k) => Object.entries(k).filter(([, mb]) => mb > 30).map(([kind, mb]) => `${kind} ${mb}`).join(', ');
for (const name of args.length > 0 ? args : ['chromium', 'firefox']) {
  const context = await engines[name].launchPersistentContext(`/tmp/memory-${name}`, {
    ...LAUNCH[name], ...(name === 'chromium' ? { args: [...LAUNCH.chromium.args, '--js-flags=--expose-gc'] } : {}), viewport: { width: 1024, height: 768 },
  });
  const page = context.pages()[0] ?? await context.newPage();
  await sleep(2000);
  const empty = memory(name);
  let samples = [];
  let going = true;
  const old = new Set();
  const sampling = (async () => {
    while (going) {
      const mb = memory(name) - empty;
      if (mb > Math.max(0, ...samples)) highest = kinds;
      samples.push(mb);
      await sleep(200);
    }
  })();
  const part = async (what, go) => {
    samples = [];
    const from = Date.now();
    await go();
    const last = samples.slice(-12);
    const most = Math.max(...samples);
    // Chromium can be told to clear away at once what nothing uses any more
    let cleared = '';
    if (name === 'chromium') {
      for (let i = 0; i < 2; i++) for (const w of [page, ...page.workers()]) await w.evaluate(() => globalThis.gc?.()).catch(() => {});
      await sleep(1500);
      cleared = `   in use ${String(memory(name) - empty).padStart(5)} MB`;
    }
    const report = (await reports()).sort((a, b) => (a.minutes < b.minutes ? -1 : 1)).filter((r) => !old.has(r.session)).pop();
    if (report) cleared += `   the game itself ${report.memoryMB} MB`;
    if (/second|first visit/.test(what)) for (const r of await reports()) old.add(r.session);
    console.log(`${name} ${what.padEnd(34)} ${((Date.now() - from) / 1000).toFixed(1).padStart(5)} s   most ${String(most).padStart(5)} MB   at the end ${String(Math.min(...last)).padStart(5)} MB${cleared}   (all of it at the most: ${inWords(highest)}; now: ${inWords(kinds)})`);
  };
  const menu = () => page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 240000, polling: 100 });
  await part('first visit, to the menu', async () => { await page.goto(`http://127.0.0.1:${mbit ? 8081 : 8080}/?stats`); await menu(); });
  await part('in the menu, until all is here', async () => {
    const coming = (some) => page.waitForFunction((s) => !!document.getElementById('coming')?.textContent === s, some, { timeout: some ? 5000 : 240000, polling: 50 });
    await coming(true).then(() => coming(false), () => {}); // the site of before has nothing to come
    await sleep(8000);
  });
  await part('into the first mission', async () => {
    await page.mouse.click(512, 354);
    await sleep(2000);
    await page.mouse.click(512, 354);
    await sleep(12000);
  });
  await page.screenshot({ path: `/out/${name}-memory.png` });
  await part('second visit, to the menu', async () => { await page.reload(); await menu(); await sleep(5000); });
  going = false;
  await sampling;
  await context.close();
}
console.log(`load ${await load()}`);
server.stop();
process.exit(0);
