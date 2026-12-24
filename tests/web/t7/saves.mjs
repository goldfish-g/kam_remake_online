// Saves compressed beside the game (web/worker/compress.ts; T7 item f, work package P6.4): in the
// speed test's saved game, one save made each way at the same moment (the name "paused" is the
// lobby's, compressed at once) must hold the same bytes, and the game must load what it saved.
//
// Usage: saves.mjs [browser ...]
import { LAUNCH, OUT, engines, serve, sleep } from './lib.mjs';

const server = await serve();
let bad = 0;
const check = (ok, text) => { console.log(`  ${ok ? 'ok   ' : 'FAILS'} ${text}`); if (!ok) bad++; };
for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox']) {
  console.log(name);
  const browser = await engines[name].launch(LAUNCH[name]);
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const log = [];
  page.on('console', (m) => { if (log.at(-1) !== m.text()) log.push(m.text()); }); // a worker's come twice
  await page.goto('http://127.0.0.1:8080/?bench=auto,dry,hold');
  await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 180000 });
  const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
    const take = (e) => { if (e.data.type === 'sceneDone') { kmrWorker.removeEventListener('message', take); ok(e.data); } };
    kmrWorker.addEventListener('message', take);
    kmrWorker.postMessage({ type: 'scene', steps });
  }), steps);
  const now = await scene('save paused');
  const later = await scene('save "Speed test later"; save paused');
  check(now.ok && later.ok, `saved; at once ${now.ms} ms, both ${later.ms} ms`);
  await sleep(6000); // compressed, then written back (persist.ts)
  // What the browser keeps, as the next visit would find it
  const kept = await page.evaluate(async () => {
    const open = indexedDB.open('kmr-fs-bench');
    const db = await new Promise((ok) => { open.onsuccess = () => ok(open.result); });
    const get = (key) => new Promise((ok) => { const r = db.transaction('files').objectStore('files').get(key); r.onsuccess = () => ok(r.result?.data); });
    const a = await get('/kmr/saves/speed test later/speed test later.sav');
    const b = await get('/kmr/saves/paused/paused.sav');
    if (!a || !b) return { missing: [!!a, !!b] };
    // They differ in the head alone: its time of saving. The compressed part is most of the file
    let same = 0;
    while (same < Math.min(a.length, b.length) && a[a.length - 1 - same] === b[b.length - 1 - same]) same++;
    let differ = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differ++;
    return { sizes: [a.length, b.length], sameFromEnd: same, differ };
  });
  check(kept.sizes && kept.sizes[0] === kept.sizes[1] && kept.sameFromEnd > kept.sizes[0] * 0.95, `the same bytes both ways: ${JSON.stringify(kept)}`);
  const again = await scene('load "Speed test later"; ticks 50');
  check(again.ok, `loaded again and played on (${again.ms} ms)`);
  // The next save must find the second worker still at hand
  await scene('save "Speed test later"');
  await sleep(4000);
  const lines = log.filter((l) => /compress/.test(l));
  check(lines.filter((l) => l.includes('Speed test later')).length === 2 && !log.some((l) => /stays uncompressed|scene failed/.test(l)), lines.join(' | ') || 'no word of compressing');
  await page.screenshot({ path: `${OUT}/${name}-saves.png` });
  await browser.close();
}
server.stop();
process.exit(bad ? 1 : 0);
