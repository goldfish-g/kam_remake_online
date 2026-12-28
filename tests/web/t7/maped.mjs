// A map made in the browser, as a player does it (work package P6.9): created, painted and built on,
// saved, there again on the next visit and just as it was, saved to a file, played from within the
// editor and from the list of maps, renamed and deleted.
//
//   tools/web.sh t7 maped <out> [chromium|firefox]
import { readFile } from 'node:fs/promises';
import { LAUNCH, OUT, below, engines, pastFilms, serve, sleep, until } from './lib.mjs';
import { readZip } from '/w/site/worker/zip.js';

const [name = 'chromium'] = process.argv.slice(2);
const SITE = 'http://127.0.0.1:8080/?trace';
let failures = 0;
const check = (ok, text, more = '') => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}${more ? ` (${more})` : ''}`); if (!ok) failures++; return ok; };

await serve();
const browser = await engines[name].launch(LAUNCH[name]);
const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, acceptDownloads: true });
const log = [];
let page;
async function visit() {
  await page?.close();
  page = await context.newPage();
  page.on('console', (m) => log.push(m.text()));
  page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.goto(SITE);
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
  await sleep(1000);
  await pastFilms(page);
}
const click = async (x, y, ms = 700) => { await page.mouse.click(x, y); await sleep(ms); };
const shot = (n) => page.screenshot({ path: `${OUT}/${name}-${n}.png` });
// The ground and the house, without the flag, which waves
const view = async () => Buffer.concat([
  await page.screenshot({ clip: { x: 300, y: 100, width: 700, height: 210 } }),
  await page.screenshot({ clip: { x: 300, y: 350, width: 700, height: 350 } }),
]);
async function write(text) {
  for (let i = 0; i < 40; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type(text, { delay: 40 });
  await sleep(300);
}

/** What the browser keeps of the maps: path and size. */
const reader = await context.newPage();
await reader.goto('http://127.0.0.1:8080/manifest.json');
const maps = () => reader.evaluate(async () => {
  const db = await new Promise((ok, no) => { const o = indexedDB.open('kmr-fs'); o.onsuccess = () => ok(o.result); o.onerror = () => no(o.error); });
  const all = await new Promise((ok) => { const r = db.transaction('files').objectStore('files').getAll(); r.onsuccess = () => ok(r.result); });
  db.close();
  return all.filter((f) => /^\/kmr\/maps(mp)?\//i.test(f.path) && !f.path.endsWith('.mi')).map((f) => `${f.path} ${f.data?.byteLength ?? 0}`).sort();
});
const has = (list, map) => ['dat', 'map', 'script'].filter((e) => list.some((f) => f.toLowerCase().startsWith(`/kmr/maps/${map}/${map}.${e} `.toLowerCase())));
const running = () => log.filter((l) => l.startsWith('leave warning')).pop() === 'leave warning true';
const started = async () => { const ok = await until(running, 60000, 200); await sleep(3000); return ok; };

// Places on a screen of 1024 x 768
const EDITOR = [512, below(394)], MINE = [500, 123], CREATE = [170, 687], LOAD = [525, 651], RENAME = [525, 687], DELETE = [525, 723], TO_FILE = [412, 615];
const TAB = (n) => [9 + 41 * n + 20, 280];
const MENU = { quickPlay: [125, 372], load: [125, 432], save: [125, 472], quit: [125, 572] };

await visit();
await click(...EDITOR, 2500);
await click(...CREATE, 0);
check(await started(), 'a new map opens');
await shot('1-new');

const bare = await view();
await click(...TAB(0));
await click(64, 460); // a brush
await shot('2-brush');
await page.mouse.move(420, 250);
await page.mouse.down();
for (let i = 0; i <= 20; i++) { await page.mouse.move(420 + i * 20, 250 + (i % 5) * 12); await sleep(30); }
await page.mouse.up();
await sleep(500);
const painted = await view();
check(!painted.equals(bare), 'the ground is painted');
await click(...TAB(1));
await click(35, 435); // the first house
await page.mouse.move(560, 480);
await sleep(300);
await click(560, 480);
await page.mouse.click(35, 380, { button: 'right' });
await sleep(300);
await page.mouse.move(150, 740);
await sleep(700);
await shot('3-made');
check(!(await view()).equals(painted), 'and built on');

await click(...TAB(4));
await click(...MENU.save);
await click(125, 397, 300); // the name
await write('Acht Eichen');
await shot('4-save');
await click(125, 472, 2500);
await page.mouse.move(150, 740);
await sleep(700);
await shot('5-saved');
const made = await view();
check(has(await maps(), 'Acht Eichen').length === 3, 'the map is saved', (await maps()).filter((f) => /acht/i.test(f)).join(', '));

await visit();
await click(...EDITOR, 6000); // all maps are looked through first
await click(...MINE);
await shot('6-list');
const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }).catch(() => null), click(...TO_FILE)]);
if (check(d, 'the map goes to a file from the list', d?.suggestedFilename())) {
  await d.saveAs(`${OUT}/${name}-map.zip`);
  const files = (await readZip(new Blob([await readFile(`${OUT}/${name}-map.zip`)]))).map((e) => e.path);
  check(['dat', 'map'].every((e) => files.includes(`Maps/Acht Eichen/Acht Eichen.${e}`)), 'and is the one just made', files.join(', '));
}
await click(...LOAD, 0);
check(await started(), 'it opens again on the next visit');
await click(...TAB(4));
await page.mouse.move(150, 740);
await sleep(700);
await shot('7-again');
check((await view()).equals(made), 'and looks as it did');

await click(...MENU.quickPlay, 1000);
await shot('8-quick-play');
log.length = 0;
await click(512, 520, 0); // Start without saving
await until(() => log.some((l) => /leave warning|Loading mission|Gameplay/i.test(l)), 20000, 200);
await sleep(6000);
await shot('9-played');

await visit();
await click(512, 354); await click(512, 514, 2500);
await click(642, 200, 300); // into the list
await page.keyboard.type('acht', { delay: 80 });
await sleep(1000);
await shot('10-single');
await click(372, 709, 0);
check(await started(), 'it is played from the list of maps');
await shot('11-mission');

await visit();
await click(...EDITOR, 6000); // all maps are looked through first
await click(...MINE);
await click(...RENAME);
await shot('12-rename');
await write('Neun Eichen');
await click(425, 455, 1500);
await shot('13-renamed');
// Files are kept a moment later (web/worker/store.ts)
let left;
await until(async () => { left = await maps(); return !has(left, 'Acht Eichen').length; }, 15000, 500);
check(has(left, 'Neun Eichen').length === 3 && has(left, 'Acht Eichen').length === 0, 'it can be renamed', left.filter((f) => /eichen/i.test(f)).join(', '));
await click(...DELETE);
await shot('14-delete');
await click(410, 455, 1500);
await until(async () => { left = await maps(); return !left.some((f) => /eichen/i.test(f)); }, 15000, 500);
check(!left.some((f) => /eichen/i.test(f)), 'and deleted, with all its files', left.filter((f) => /eichen/i.test(f)).join(', '));
await shot('15-deleted');
const bad = log.filter((l) => /PAGE ERROR|game crashed|could not run|Assert/i.test(l));
check(bad.length === 0, 'no errors', bad.join(' | ').slice(0, 300));
await browser.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
