// Games saved with the version before, played on with this one (Docs/WebPort/UPSTREAM-MERGE.md): one of a map, those of
// campaigns, with and without a script, and how far a campaign is. The version before saves each game, plays on for
// 1,000 ticks and saves again. This one, opened at the same address by the same browser, loads the first save, plays
// the same 1,000 ticks and saves: both must have come to the same game, to the last bit. The campaign's map, which
// shows how far the player is, must be the same picture.
//
//   WITH=<dir with the version before as site-before> SITE=<this one> tools/web.sh t7 kept <out> [chromium|firefox] [<text> <map>...]
//
// With maps ("Maps/x/x.dat", "MapsMP/x/x.dat=advanced") it takes these instead, and says whether <text>, a piece of their
// script, is in the saves: in those of before, in those played on, and in a new game of this version.
//
// <out> gets all saves, for tools/replays.sh. A game with others: multi.mjs, parts "keep" and "saved".
import { mkdirSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { LAUNCH, OUT, engines, pastFilms, serve, sleep, until } from './lib.mjs';

const [name = 'chromium', text, ...maps] = process.argv.slice(2);
const GAMES = maps.length ? Object.fromEntries(maps.map((m, i) => { const [map, ai] = m.split('='); return [`map${i + 1}`, `map "${map}" -1 ${ai ?? 'none'}`]; })) : {
  map: 'map "Maps/Town Defence/Town Defence.dat"',
  campaign: 'campaign TSK 3',
  scripted: 'campaign TBK 2', // takes on what the script of its first mission has kept
};
const FIRST = 3000, MORE = 1000;
let failures = 0;
const check = (ok, text, more = '') => { console.log(`${ok ? 'ok   ' : 'FAILS'} ${name} ${text}${more ? ` (${more})` : ''}`); if (!ok) failures++; return ok; };
const browser = await engines[name].launch(LAUNCH[name]);
const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
let server, page, log;

async function visit(site) {
  await page?.close();
  await server?.stop();
  server = await serve(8080, site);
  page = await context.newPage();
  log = [];
  page.on('console', (m) => log.push(m.text()));
  page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.addInitScript(() => { const W = globalThis.Worker; globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } }; });
  await page.goto('http://127.0.0.1:8080/?trace');
  await page.waitForFunction(() => !!globalThis.theWorker && !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
  await sleep(700);
  await pastFilms(page);
}
const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
  const take = (e) => { if (e.data.type === 'sceneDone') { theWorker.removeEventListener('message', take); ok(e.data); } };
  theWorker.addEventListener('message', take);
  theWorker.postMessage({ type: 'scene', steps });
}), steps);
/** What the game said of a step that failed. */
const said = () => log.filter((l) => /scene|step/.test(l)).slice(-2).join(' | ');
/**
 * The game's state in a save: its last part, which a second worker compresses once the save is made (web/worker/compress.ts).
 * What stands before that is the time, the save's name, and a small map of what was last drawn.
 */
function state(sav) {
  for (let i = sav.indexOf(0x78); i >= 0; i = sav.indexOf(0x78, i + 1)) {
    if ((sav[i] * 256 + sav[i + 1]) % 31 !== 0) continue; // not the beginning of anything compressed
    try { const all = inflateSync(sav.subarray(i)); if (all.length > 100000) return all; } catch { /* nor here */ }
  }
  return undefined;
}
/** What the browser keeps of a save, once it is there and compressed. */
const kept = (save) => until(async () => {
  const files = await page.evaluate(async (save) => {
    const db = await new Promise((ok) => { const o = indexedDB.open('kmr-fs'); o.onsuccess = () => ok(o.result); });
    const all = await new Promise((ok) => { const r = db.transaction('files').objectStore('files').getAll(); r.onsuccess = () => ok(r.result); });
    db.close();
    return all.filter((r) => r.key.startsWith(`/kmr/saves/${save}/`)).map((r) => {
      let text = '';
      for (let i = 0; i < r.data.length; i += 32768) text += String.fromCharCode(...r.data.subarray(i, i + 32768));
      return [r.key.split('.').at(-1), btoa(text)];
    });
  }, save);
  const by = Object.fromEntries(files.map(([kind, data]) => [kind, Buffer.from(data, 'base64')]));
  return by.sav && by.bas && by.rpl && state(by.sav) && by;
}, 60000, 1000);
const keep = (save, files) => {
  mkdirSync(`${OUT}/${save}`, { recursive: true });
  for (const [kind, data] of Object.entries(files)) writeFileSync(`${OUT}/${save}/${save}.${kind}`, data);
};
/** How far the campaign is, as its map shows it. */
async function campaignMap(site, shot) {
  await visit(site);
  const r = await scene('page gpCampaign TSK; idle 1');
  await sleep(1000);
  await pastFilms(page); // the campaign's own
  // Its picture is loaded when it is first shown
  let last = Buffer.alloc(0), picture;
  const there = await until(async () => {
    [last, picture] = [picture ?? last, await page.screenshot({ path: `${OUT}/${name}-campaign-${shot}.png` })];
    return picture.length > 1000000 && picture.equals(last);
  }, 60000, 1000);
  return [r.ok && !!there, picture];
}

const BEFORE = '/with/site-before', NOW = '/w/site';
const [, fresh] = maps.length ? [] : await campaignMap(BEFORE, 'fresh');
await visit(BEFORE);
const before = {};
for (const id of maps.length ? [] : ['TSK', 'TBK']) {
  check((await scene(`campaign ${id} 1; ticks 100; win; end 50`)).ok, `before: the first mission of ${id} is won`, said());
  await sleep(1000);
  await page.mouse.click(512, 439); // "Victory!", which is when the game writes it down
  await sleep(2000);
  await pastFilms(page);
  await page.screenshot({ path: `${OUT}/${name}-won-${id}.png` });
}
for (const [game, start] of Object.entries(GAMES)) {
  const r = await scene(`${start}; ticks ${FIRST}; save ${game}; ticks ${MORE}; save ${game}-before`);
  before[game] = [await kept(game), await kept(`${game}-before`)];
  if (check(r.ok && before[game].every(Boolean), `before: ${game} is saved at ${FIRST} and ${FIRST + MORE}`, `${r.ms} ms`)) {
    keep(game, before[game][0]);
    keep(`${game}-before`, before[game][1]);
  }
}
const [was, old] = maps.length ? [] : await campaignMap(BEFORE, 'before');
if (old) check(was && !old.equals(fresh), 'before: the campaign\'s map shows the next mission', `${old.length} bytes`);

await visit(NOW);
const after = {};
for (const game of Object.keys(GAMES)) {
  const r = await scene(`load ${game}; ticks ${MORE}; save ${game}-after`);
  after[game] = await kept(`${game}-after`);
  if (!check(r.ok && !!after[game] && !!before[game][1], `now: ${game} is opened and played on`, `${r.ms} ms`)) continue;
  keep(`${game}-after`, after[game]);
  const [a, b] = [state(before[game][1].sav), state(after[game].sav)];
  check(a.equals(b), `now: ${game} is the same game to the last bit`, `${a.length} and ${b.length} bytes of state`);
}
if (text) for (const [game, start] of Object.entries(GAMES)) {
  const has = (save) => state(save.sav).includes(text) ? 'has the script' : 'has no script';
  const saved = [before[game][1], after[game]].map((s) => s ? has(s) : 'is missing');
  const r = await scene(`${start}; ticks ${FIRST}; save ${game}-new`);
  const anew = await kept(`${game}-new`);
  if (anew) keep(`${game}-new`, anew);
  await page.screenshot({ path: `${OUT}/${name}-${game}-new.png` });
  check(r.ok && !!anew && has(anew) === 'has the script', `now: ${start} started anew has its script`, `the save of before ${saved[0]}, played on it ${saved[1]}`);
}
const [there, now] = maps.length ? [] : await campaignMap(NOW, 'after');
if (now) check(there && old.equals(now), 'now: the campaign is as far as it was', `${old.length} and ${now.length} bytes`);
const bad = log.filter((l) => /PAGE ERROR|exception|crash/i.test(l));
check(bad.length === 0, 'no errors', bad.slice(0, 3).join(' | '));
await browser.close();
await server.stop();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
