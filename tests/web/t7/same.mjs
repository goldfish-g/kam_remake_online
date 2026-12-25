// The site's own program against the desktop build (P8.2): plays maps in a real browser as fast as it
// can and saves every so many ticks. tools/replays.sh then replays the same game with HeadlessSim,
// which must come to the same state at every save. The other comparisons (T2, T4, T5) run HeadlessSim
// as WebAssembly, the same source built as another program. Draw calls are left out.
//
// Usage: same.mjs <chromium|firefox> [--ticks <n>] [--every <n>] [--ahead <n>] <map.dat>[=<kind of AI>] ...
//   a map's path is relative to the game folder; the AI (none, classic, advanced) takes the free places
//   --ahead: after that the game plays on by the clock at five times the speed, with so many pictures
//            drawn before their time (web/worker/ahead.ts), and is saved four times, 12 s apart
//   writes /out/<browser>-<map>/Saves/<tick>/<tick>.sav, .bas and .rpl
// Needs the speed test's saved games in the site (tools/web.sh bench), whose page has the hooks.
import { mkdirSync, writeFileSync } from 'node:fs';
import { LAUNCH, OUT, engines, serve, sleep } from './lib.mjs';

const args = process.argv.slice(2);
const option = (name, or) => { const i = args.indexOf(`--${name}`); return i < 0 ? or : Number(args.splice(i, 2)[1]); };
const ticks = option('ticks', 36000), every = option('every', 3000), ahead = option('ahead', 0);
const [name, ...maps] = args;
const server = await serve();
let bad = 0;
for (const m of maps) {
  const [map, ai = 'none'] = m.split('=');
  const title = map.replace(/.*\/|\.dat$/g, '');
  const browser = await engines[name].launch(LAUNCH[name]);
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const log = [];
  page.on('pageerror', (e) => log.push(e.message));
  page.on('console', (l) => log.push(l.text()));
  await page.goto('http://127.0.0.1:8080/?bench=auto,dry,hold');
  await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 300000 });
  let steps = `map "${map}" -1 ${ai}`;
  for (let t = every; t <= ticks; t += every) steps += `; ticks ${every}; save ${String(t).padStart(6, '0')}`;
  const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
    const take = (e) => { if (e.data.type === 'sceneDone') { kmrWorker.removeEventListener('message', take); ok(e.data); } };
    kmrWorker.addEventListener('message', take);
    kmrWorker.postMessage({ type: 'scene', steps });
  }), steps);
  const done = await scene(steps);
  if (ahead > 0) {
    await page.evaluate((spare) => kmrWorker.postMessage({ type: 'ahead', spare }), ahead);
    await scene('key 118');
    for (let i = 1; i <= 4; i++) {
      await sleep(12000);
      done.ok &&= (await scene(`save 9${i}`)).ok;
    }
    await page.evaluate(() => kmrWorker.postMessage({ type: 'ahead', spare: 0 }));
  }
  // The saves are compressed, then written back (persist.ts)
  const wanted = 3 * (Math.floor(ticks / every) + (ahead > 0 ? 4 : 0));
  let files = [];
  for (let last = -1, tries = 0; tries < 30 && (files.length < wanted || files.length !== last); tries++) {
    last = files.length;
    await sleep(6000);
    files = await page.evaluate(async () => {
      const open = indexedDB.open('kmr-fs-bench');
      const db = await new Promise((ok) => { open.onsuccess = () => ok(open.result); });
      const ask = (r) => new Promise((ok) => { r.onsuccess = () => ok(r.result); });
      const keys = (await ask(db.transaction('files').objectStore('files').getAllKeys())).filter((k) => /^\/kmr\/saves\/\d+\/\d+\.(sav|bas|rpl)$/.test(k));
      const all = [];
      for (const k of keys) {
        const { data } = await ask(db.transaction('files').objectStore('files').get(k));
        let text = '';
        for (let i = 0; i < data.length; i += 32768) text += String.fromCharCode(...data.subarray(i, i + 32768));
        all.push([k, btoa(text)]);
      }
      return all;
    });
  }
  for (const [path, data] of files) {
    const to = `${OUT}/${name}-${title}/Saves/${path.slice('/kmr/saves/'.length)}`;
    mkdirSync(to.replace(/\/[^/]*$/, ''), { recursive: true });
    writeFileSync(to, Buffer.from(data, 'base64'));
  }
  const saves = files.filter(([p]) => p.endsWith('.sav')).length;
  const ok = done.ok && files.length === wanted;
  if (!ok) { bad++; console.log(log.slice(-8).join('\n')); }
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${name}, ${title}: ${ticks} ticks in ${(done.ms / 1000).toFixed(0)} s, ${saves} saves`);
  await browser.close();
}
server.stop();
process.exit(bad ? 1 : 0);
