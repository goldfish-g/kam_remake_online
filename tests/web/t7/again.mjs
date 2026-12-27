// The next visit: the site is opened, something is chosen or made, the page is closed, and opened again.
// Then the menu has to come. (On 2026-12-25 it did not for whoever had looked at a campaign.)
//
//   tools/web.sh t7 again <out> [chromium|firefox]
//   WITH=<dir> tools/web.sh t7 again <out> [browser] update [deed [times]]     the first visits, and the
//                          next one, are to the site of a version before, in <dir>/site-before; only the
//                          deeds whose names hold the word, each done so many times
import { LAUNCH, OUT, below, engines, load, pastFilms, serve, sleep, until } from './lib.mjs';

const [name = 'chromium', update = '', only = '', times = '1'] = process.argv.slice(2);
const SITE = 'http://127.0.0.1:8080/?trace';
let failures = 0;
const check = (ok, text, more = '') => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}${more ? ` (${more})` : ''}`); if (!ok) failures++; return ok; };
let server;
const site = async (before) => { await server?.stop(); server = await serve(8080, before ? '/with/site-before' : '/w/site'); };
const OPTIONS = [512, below(474)];

const browser = await engines[name].launch(LAUNCH[name]);
let context, page, log, opened;

/** Opens the site; whether the menu comes: drawn, and the game's thread answers. */
async function open(shot) {
  await page?.close();
  page = await context.newPage();
  log = [];
  page.on('console', (m) => log.push(m.text()));
  page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.goto(SITE);
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
  await pastFilms(page);
  // The game's thread says what it takes in. One that hangs also takes more and more memory, so the wait
  // for it has an end; but a busy machine is slow without hanging
  const from = Date.now();
  let x = 300, answered = 0;
  const bytes = []; // of each picture until there is more on it than a plain colour
  const comes = await until(async () => {
    await page.mouse.move(++x, 700);
    if (!answered && log.some((l) => l.startsWith('input '))) { answered = Date.now(); await sleep(700); }
    if (!answered) return false;
    bytes.push((await page.screenshot(shot ? { path: `${OUT}/${name}-${shot}.png` } : {})).length);
    return bytes.at(-1) > 100000;
  }, 25000, 250);
  opened = `${answered ? `an answer after ${((answered - from) / 1000).toFixed(1)} s` : 'no answer'}, pictures of ${bytes.join(', ')} bytes, the last after ${((Date.now() - from) / 1000).toFixed(1)} s`;
  return !!comes;
}
const click = async (x, y, ms = 900) => { await page.mouse.click(x, y); await sleep(ms); };
const running = () => log.filter((l) => l.startsWith('leave warning')).pop() === 'leave warning true';
const played = async () => { const ok = await until(running, 60000, 200); await sleep(3000); return ok; };
const reader = async (text) => page.evaluate(async (what) => {
  const db = await new Promise((ok, no) => { const o = indexedDB.open('kmr-fs'); o.onsuccess = () => ok(o.result); o.onerror = () => no(o.error); });
  const all = await new Promise((ok) => { const r = db.transaction('files').objectStore('files').getAll(); r.onsuccess = () => ok(r.result); });
  db.close();
  const f = all.find((r) => new RegExp(what[0], 'i').test(r.path));
  return f && (what[1] ? new RegExp(what[1]).exec(new TextDecoder().decode(f.data))?.[1] ?? '' : 'there');
}, text);
const SETTINGS = 'Remake Settings\\.xml$';
const chosen = () => reader([SETTINGS, '\\bCampaignName="([^"]*)"']);

const campaigns = async () => { await click(512, 354); await click(512, 454, 2500); };
// The picture beside the list: more than a plain colour
const pictured = async () => (await page.screenshot({ clip: { x: 604, y: 95, width: 334, height: 250 } })).length > 40000;
const DEEDS = {
  async 'a campaign was looked at'() {
    await campaigns();
    await click(200, 184, 2500);
    check(await pictured(), 'its picture is there');
    return [await until(chosen, 8000), async () => {
      await campaigns();
      return check(await pictured(), 'and the campaign\'s picture when the list is opened');
    }];
  },
  async 'a campaign\'s mission was played'() {
    await campaigns();
    await click(200, 124, 2500);
    await click(760, 695, 3000);
    await pastFilms(page); // the campaign's own
    await page.screenshot({ path: `${OUT}/${name}-campaign.png` });
    await click(...START_MISSION, 0);
    if (!check(await played(), 'it is played')) return [false];
    return [await until(chosen, 8000), async () => {
      await campaigns();
      return check(await pictured(), 'and the campaign\'s picture when the list is opened');
    }];
  },
  async 'a campaign was chosen and then another language'(before) {
    await campaigns();
    await click(200, 184, 2500);
    if (!before) { // one that hangs could not go on
      await sleep(1500);
      check(await open(), 'the next visit');
      await click(...OPTIONS);
      await click(706, 87 + 9 * 20);
      const locale = () => reader([SETTINGS, '\\bLocale="([^"]*)"']);
      check(await until(async () => await locale() !== 'eng', 20000), 'the game goes on in it', await locale());
    }
    return [await until(chosen, 8000)];
  },
  async 'a single map was played'() {
    await click(512, 354); await click(512, 514, 2500);
    await click(642, 250, 1500);
    await click(372, 709, 0);
    return [await played()];
  },
  async 'a game was saved'() {
    await click(512, 354); await click(512, 354, 0);
    if (!await played()) return [false];
    await page.keyboard.press('F4'); await sleep(1000);
    await click(98, 487);
    await page.keyboard.press('Control+A'); await page.keyboard.type('Again', { delay: 60 });
    await click(100, 727, 1500);
    return [await until(() => reader(['/saves/Again/Again\\.sav$']), 10000), async () => {
      await click(512, 354); await click(512, 563, 1500);
      await click(200, 118); await click(374, 568, 0);
      return check(await played(), 'and the save plays on');
    }];
  },
  async 'settings were changed'(before) {
    const was = await reader([SETTINGS, '<SFX\\b[^>]*\\bVolume="([^"]*)"']);
    await click(...OPTIONS);
    await click(600, 109, 2000);
    const is = await reader([SETTINGS, '<SFX\\b[^>]*\\bVolume="([^"]*)"']);
    return [is !== was, async () => check(await reader([SETTINGS, '<SFX\\b[^>]*\\bVolume="([^"]*)"']) === is, 'and they are as set', is)];
  },
};
const START_MISSION = [894, 733]; // on the campaign's own page

for (const [what, deed] of Object.entries(DEEDS).filter(([what]) => what.includes(only)).flatMap((d) => Array(+times).fill(d))) {
  console.log(`-- ${what}`);
  context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  page = undefined;
  if (update || !server) await site(!!update);
  if (!check(await open(), 'the first visit')) continue;
  const [done, then] = await deed(!!update);
  check(done, what, typeof done === 'string' ? done : '');
  await sleep(1000);
  const n = Object.keys(DEEDS).indexOf(what) + 1;
  if (update) {
    const comes = await open(`${n}-before`);
    console.log(`       the next visit to the site before: ${comes ? 'the menu comes' : 'IT HANGS'} (${opened}; load ${(await load()).split(' ')[0]})`);
    if (!comes) {
      console.log(log.slice(-25).map((l) => `         ${l.slice(0, 200)}`).join('\n'));
      await page.screenshot({ path: `${OUT}/${name}-hangs-${Date.now()}.png` });
    }
    await page.close(); page = undefined;
    await site(false);
  }
  if (check(await open(`${n}-next`), 'on the next visit the menu comes')) await then?.();
  const bad = log.filter((l) => /PAGE ERROR|game crashed|could not run|Assert/i.test(l));
  check(bad.length === 0, 'no errors', bad.join(' | ').slice(0, 300));
  await context.close();
}
await browser.close();
server.stop();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
