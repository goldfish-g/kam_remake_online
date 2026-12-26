// The points a replay can go back to, which the game makes every fifteen minutes (WORK.md P6.4), in the
// speed test's saved game, a long battle on a large map with seven computer players:
//   speed   how long the picture stands still for one, with the automatic save that comes a tick after it:
//           compressed in the game's step, as it was, and beside the game; early in a game, and with the
//           12 points of three hours and the 30 that are the most. Draw calls left out, 1920 x 1080
//   large   the same with twelve computer players, the most there can be, on another map of the largest size
//   same    the files of both ways hold the same bytes, and the replay goes on from such a point
//   closed  the page is closed before a point is compressed: the next visit has it, and compresses it when
//           the game is loaded or saved to a file
//   fails   the second worker does not come: the game compresses the points itself
//   cut     the page is left or closed in the middle of storing automatic saves: no saved game is stored in
//           part, and the newest that is there can be loaded
//
//   tools/web.sh t7 points <out> [chromium|firefox] [speed|large|same|closed|fails|cut ...]
import { LAUNCH, engines, load, serve, sleep, until } from './lib.mjs';

const [name = 'chromium', ...parts] = process.argv.slice(2);
const wanted = (part) => parts.length === 0 || parts.includes(part);
const server = await serve();
const browser = await engines[name].launch(LAUNCH[name]);
let bad = 0;
const check = (ok, text) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}`); if (!ok) bad++; return ok; };

/** The speed test's saved game, loaded and held, or the menu. `packer`: the second worker never answers, or fails. */
async function visit(context, packer, search = '?bench=auto,dry,hold') {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const W = globalThis.Worker;
    globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } };
  });
  if (packer) await page.route('**/worker/worker.js', async (route) => {
    const r = await route.fetch();
    const code = `{ const W = self.Worker; self.Worker = class {
      constructor(url, options) { if (!String(url).includes('compress-worker')) return new W(url, options); ${packer === 'fails' ? "setTimeout(() => this.onerror({ message: 'not allowed' }), 0);" : ''} }
      postMessage() {} terminate() {} }; }\n`;
    await route.fulfill({ response: r, body: code + await r.text() });
  });
  const log = [];
  page.on('console', (m) => { if (log.at(-1) !== m.text()) log.push(m.text()); }); // a worker's come twice
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.goto(`http://127.0.0.1:8080/${search}`);
  await page.waitForFunction((bench) => (bench ? document.body.dataset.bench : !document.getElementById('status')), search.includes('bench'), { timeout: 180000 });
  const ask = (request, answer) => page.evaluate(([request, answer]) => new Promise((ok) => {
    const take = (e) => { if (e.data.type === answer) { theWorker.removeEventListener('message', take); ok(e.data); } };
    theWorker.addEventListener('message', take);
    theWorker.postMessage(request);
  }), [request, answer]);
  const scene = async (steps) => { const r = await ask({ type: 'scene', steps }, 'sceneDone'); if (!r.ok) check(false, `${steps}: ${log.filter((l) => /scene/.test(l)).at(-1)}`); return r; };
  const segment = async (what) => (await ask({ type: 'segment', name: what }, 'segmentDone')).summary;
  /** A .spt file as the browser keeps it: its size, the tick it was saved at, and what comes after that. */
  const kept = (path) => page.evaluate(async ([path, name]) => {
    const open = indexedDB.open(name);
    const db = await new Promise((ok) => { open.onsuccess = () => ok(open.result); });
    const data = await new Promise((ok) => { const r = db.transaction('files').objectStore('files').get(path); r.onsuccess = () => ok(r.result?.data); });
    db.close();
    if (!data) return undefined;
    const at = String.fromCharCode(...data.subarray(0, 64)).indexOf('SavePoints') + 'SavePoints'.length;
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data.slice(at + 4)))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
    return { size: data.length, tick: new DataView(data.buffer, data.byteOffset).getUint32(at, true), hash };
  }, [path, search.includes('bench') ? 'kmr-fs-bench' : 'kmr-fs']);
  return { page, log, scene, segment, kept };
}
const spt = (save) => `/kmr/saves/${save.toLowerCase()}/${save.toLowerCase()}.spt`;
const packed = (log) => log.filter((l) => l.includes('compressed a point')).length;

/** Points as they were and beside the game, after so many that were made before. */
async function speed(hads, before) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const { page, log, scene, segment } = await visit(context);
  if (before) await scene(before);
  console.log(`load ${await load()}`);
  let has = 0;
  for (const had of hads) {
    if (had > has) await scene(`points ${had - has} atonce`);
    has = had + 4; // with those made while measuring
    for (const way of ['atonce', '']) {
      await sleep(3000);
      await segment('points');
      for (let i = 0; i < 2; i++) { await scene(`point ${way} autosave`); await sleep(3000); }
      const s = await segment('between');
      const held = s.longest.slice(0, 5).map((l) => `${l.intervalMs.toFixed(0)} (work ${l.workMs.toFixed(0)}${l.saved ? ', saves' : ''})`).join(', ');
      console.log(`${name} ${way ? 'as it was      ' : 'beside the game'} ${String(had).padStart(2)} points before: the longest pictures ${held} ms; over 50 ms ${s.over50ms}; ${s.fps} frames a second`);
    }
  }
  console.log(log.filter((l) => /compressed a point/.test(l)).slice(-2).join('\n'));
  console.log(`load ${await load()}`);
  await page.close();
  await context.close();
}
if (wanted('speed')) await speed([0, 12, 26]);
if (wanted('large')) await speed([0, 12], 'map "MapsMP/W12/W12.dat" -1 Advanced; ticks 18000; reveal; view 128 128; zoom 1');

if (wanted('same')) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const { page, log, scene, kept } = await visit(context);
  await scene('load "Speed test"; points 3 atonce; ticks 300; save One');
  await scene('load "Speed test"; points 3; ticks 300; save Two');
  const now = packed(log);
  await until(() => packed(log) >= 3, 20000);
  await sleep(4500); // written back
  const [one, two] = [await kept(spt('One')), await kept(spt('Two'))];
  check(one && two && one.hash === two.hash, `the same file both ways: ${JSON.stringify([one, two])}, ${now} of 3 points compressed when it was saved`);
  for (const save of ['One', 'Two']) {
    const r = await scene(`replay "Saves/${save}/${save}.sav"; back 99999; ticks 200`);
    const at = log.filter((l) => l.includes('back at tick')).at(-1);
    check(r.ok && !await page.$('.question'), `the replay of ${save} goes on from its point (${at})`);
  }
  await page.close();
  await context.close();
}

if (wanted('closed')) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  let v = await visit(context, 'never', '?stats');
  await v.scene('map "Maps/An Age-Old Rivalry/An Age-Old Rivalry.dat" -1 Classic; ticks 1000; points 2; ticks 300; save Raw');
  await sleep(4500); // written back
  const raw = await v.kept(spt('Raw'));
  await v.page.close();
  v = await visit(context, undefined, '?stats');
  let r = await v.scene('replay "Saves/Raw/Raw.sav"; back 99999; ticks 200');
  check(r.ok && !await v.page.$('.question'), `closed before they were compressed: the next visit's replay goes on from such a point (${v.log.filter((l) => l.includes('back at tick')).at(-1)})`);
  await v.scene('load Raw; save Again');
  await until(() => packed(v.log) >= 4, 20000); // the replay had them too
  await sleep(4500);
  const again = await v.kept(spt('Again'));
  check(raw?.size > 2 * again?.size, `and the game played on compresses them: ${JSON.stringify([raw, again])}`);
  r = await v.scene('replay "Saves/Again/Again.sav"; back 99999; ticks 200');
  check(r.ok && !await v.page.$('.question'), 'and that replay goes on from them too');
  await v.page.close();
  v = await visit(context, undefined, '?stats');
  for (const [x, y, ms] of [[512, 354, 900], [512, 563, 1500], [200, 118, 900]]) { await v.page.mouse.click(x, y); await sleep(ms); } // the list of saved games, and one of them
  const [file] = await Promise.all([v.page.waitForEvent('download', { timeout: 30000 }), v.page.mouse.click(285, 650)]);
  await sleep(4500);
  const taken = await v.kept(spt('Raw'));
  check(taken?.hash === again.hash, `one that was never loaded is compressed before it is saved to a file: ${file.suggestedFilename()}, ${JSON.stringify(taken)}`);
  await v.page.close();
  await context.close();
}

if (wanted('fails')) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const { page, log, scene, kept } = await visit(context, 'fails');
  await scene('load "Speed test"; points 2 atonce; ticks 300; save One');
  await scene('load "Speed test"; points 2; ticks 300; save Early');
  await until(() => log.filter((l) => l.includes('compresses a point itself')).length >= 2, 20000);
  await scene('save Two');
  await sleep(4500);
  const [one, early, two] = [await kept(spt('One')), await kept(spt('Early')), await kept(spt('Two'))];
  check(early?.size > one?.size && two?.size === one?.size && two?.hash === one?.hash, `without the second worker the game does it: ${JSON.stringify([one, early, two])}`);
  const r = await scene('replay "Saves/Early/Early.sav"; back 99999; ticks 200');
  check(r.ok && !await page.$('.question'), 'and the file saved before that can be used');
  await page.close();
  await context.close();
}

if (wanted('cut')) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const looks = await context.newPage();
  await looks.goto('http://127.0.0.1:8080/manifest.json');
  // The files of each automatic save the browser has, and the milliseconds between them. The .bas is a copy of
  // the game's beginning and as old as that
  const stored = () => looks.evaluate(async () => {
    const open = indexedDB.open('kmr-fs');
    const db = await new Promise((ok) => { open.onsuccess = () => ok(open.result); });
    const files = db.transaction('files').objectStore('files');
    const saves = {};
    await new Promise((ok) => {
      files.openCursor().onsuccess = ({ target: { result: at } }) => {
        if (!at) return ok();
        const [, , , folder, file] = at.key.split('/');
        if (/^autosave/.test(folder ?? '') && at.value.data) (saves[folder] ??= []).push({ file: file.replace(folder, ''), when: at.value.mtimeMs });
        at.continue();
      };
    });
    db.close();
    return Object.entries(saves).map(([folder, list]) => {
      const times = list.filter((l) => l.file !== '.bas').map((l) => l.when);
      return { folder, files: list.map((l) => l.file).sort().join(' '), apart: Math.max(...times) - Math.min(...times) };
    });
  });
  for (const [i, after] of [1950, 2050, 2150, 2300, 150, 2500].entries()) {
    const { page, scene, log } = await visit(context, undefined, '?stats');
    // A long game on a large map with four automatic saves; then a fifth, whose storing is cut
    if (i === 0) {
      await scene('map "MapsMP/W12/W12.dat" -1 Advanced; ticks 3000; points 12 atonce; ticks 30; save Long');
      for (let n = 0; n < 4; n++) { await scene('point autosave'); await sleep(2500); }
      await sleep(3000);
    } else await scene('load Long; ticks 30');
    await scene('point autosave');
    await until(() => log.some((l) => l.includes('compressed a point')), 20000);
    await sleep(Math.max(0, after - 500));
    if (i % 2) await page.close(); else await page.goto('about:blank');
    await sleep(1500);
    if (i % 2 === 0) await page.close();
    const saves = await stored();
    check(saves.length >= 4 && saves.every((s) => s.files === '.bas .rpl .sav .spt' && s.apart < 2000), `cut ${after} ms after a save: ${saves.length} saves, all whole (${saves.map((s) => `${s.folder} ${s.files}, ${s.apart} ms apart`).join('; ')})`);
  }
  const { page, scene } = await visit(context, undefined, '?stats');
  const r = await scene('load autosave01; ticks 200');
  check(r.ok, 'and the newest is loaded and played on');
  await page.close();
  await context.close();
}

await browser.close();
server.stop();
process.exit(bad ? 1 : 0);
