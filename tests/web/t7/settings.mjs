// What a player sets is there on the next visit, also when the tab is closed without a word, and
// every language and its fonts load (work package P6.7).
//
//   tools/web.sh t7 settings <out> [chromium|firefox] [languages]
//
// With "languages" it goes through all of them and leaves a picture of each; otherwise it changes
// options and keys, in the menu and in a mission, closes the page and looks again.
import { LAUNCH, OUT, allHere, below, engines, pastFilms, serve, sleep, until } from './lib.mjs';

const [name = 'chromium', what = 'settings'] = process.argv.slice(2);
const SITE = 'http://127.0.0.1:8080/?trace';
let failures = 0;
const check = (ok, text) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}`); if (!ok) failures++; };

await serve();
const browser = await engines[name].launch(LAUNCH[name]);
const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
const log = [];
let page;

async function visit() {
  page = await context.newPage();
  page.on('console', (m) => log.push(m.text()));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.goto(SITE);
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
  await sleep(1000);
  await pastFilms(page);
}
const click = async (x, y, ms = 600) => { await page.mouse.click(x, y); await sleep(ms); };
const shot = (file) => page.screenshot({ path: `${OUT}/${file}.png` });
const OPTIONS = [512, below(474)];

// The settings file as the browser keeps it, read by a page of the site that runs no game
const reader = await context.newPage();
await reader.goto('http://127.0.0.1:8080/manifest.json');
const kept = () => reader.evaluate(async () => {
  const db = await new Promise((ok, no) => { const o = indexedDB.open('kmr-fs'); o.onsuccess = () => ok(o.result); o.onerror = () => no(o.error); });
  const all = await new Promise((ok) => { const r = db.transaction('files').objectStore('files').getAll(); r.onsuccess = () => ok(r.result); });
  db.close();
  const f = all.find((r) => /Remake Settings\.xml$/i.test(r.path));
  return f ? new TextDecoder().decode(f.data) : '';
});
const value = (xml, node, attribute) => new RegExp(`<${node}\\b[^>]*\\b${attribute}="([^"]*)"`).exec(xml)?.[1];
const OF_INTEREST = [['SFX', 'Volume'], ['Music', 'Volume'], ['Music', 'Shuffle'], ['Speed', 'ScrollSpeed'], ['GFX', 'AlphaShadows'], ['Autosave', 'OnGameEnd'], ['kfScrollLeft', 'Key'], ['GameCommon', 'Locale']];
const said = (xml) => Object.fromEntries(OF_INTEREST.map(([n, a]) => [`${n}.${a}`, value(xml, n, a)]));
const hide = () => page.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));
});

if (what === 'languages') {
  await visit();
  await allHere(page);
  await click(...OPTIONS);
  const count = 27, first = 87, step = 20;
  const locales = [];
  for (let i = 0; i < count; i++) {
    if (i === 6) continue; // English, which it speaks
    const from = Date.now(), lines = log.length;
    await page.mouse.click(706, first + i * step);
    // The game says when it begins, and the settings are kept once it is through and draws again
    const locale = await until(() => /Toggle to locale (\w+)/.exec(log.slice(lines).join('\n'))?.[1], 5000, 100)
      ?? await until(async () => { const l = value(await kept(), 'GameCommon', 'Locale'); return l !== locales.at(-1) && l; }, 60000, 300);
    await until(async () => value(await kept(), 'GameCommon', 'Locale') === locale, 60000, 300);
    const ms = Date.now() - from;
    await sleep(500);
    await shot(`lang-${String(i + 1).padStart(2, '0')}`);
    locales.push(locale);
    console.log(`${String(i + 1).padStart(2)} ${locale} ${ms} ms`);
  }
  check(new Set(locales.filter(Boolean)).size === count - 1, `all languages were spoken (${new Set(locales).size + 1})`);
  await page.mouse.click(706, first + 3 * step); // Chinese, which needs the large fonts
  await sleep(3000);
  await page.close();
  await visit();
  check(value(await kept(), 'GameCommon', 'Locale') === 'chn', 'the next visit speaks Chinese');
  await shot('lang-next-visit');
} else {
  await visit();
  const before = said(await until(kept, 15000, 250)); // written soon after the first start
  await click(...OPTIONS);
  // Sound, scrolling and two boxes; and off without going back to the menu
  await click(600, 109, 100); await click(560, 159, 100); await click(600, 302, 100);
  await click(400, 195, 100); await click(396, 440, 100);
  await shot('options-set');
  await sleep(1500);
  await page.close();
  const after = said(await kept());
  console.log(JSON.stringify({ before, after }));
  const changed = Object.keys(after).filter((k) => before[k] !== undefined && after[k] !== before[k]);
  check(['SFX.Volume', 'Music.Volume', 'Speed.ScrollSpeed'].every((k) => changed.includes(k)), `closing the page with the options open keeps them (${changed.join(', ')})`);

  await visit();
  await click(...OPTIONS);
  await shot('options-next-visit');
  // A key of its own for a function: a line of the list, the key, OK
  await click(512, 336);
  await click(277, 227, 300);
  await page.keyboard.press('J');
  await sleep(300);
  await shot('keys-set');
  await click(508, 687, 1500);
  await page.close();
  const keys = said(await kept());
  check(keys['kfScrollLeft.Key'] === '74', `a key set by the player is kept (${keys['kfScrollLeft.Key']})`);
  check(['SFX.Volume', 'Music.Volume', 'Speed.ScrollSpeed'].every((k) => keys[k] === after[k]), 'the options are still as set');

  // In a mission: the options of the game's own menu, and the page hidden as the browser does
  // before it puts it away
  await visit();
  await click(512, 354); await click(512, 354);
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 60000 });
  await sleep(6000);
  await shot('mission');
  const at = said(await kept());
  await page.keyboard.press('F11'); // no function: the game goes on
  await page.keyboard.press('NumpadSubtract'); await page.keyboard.press('NumpadSubtract'); // sounds softer
  await sleep(1500);
  const during = said(await kept());
  await hide();
  await sleep(1000);
  const hidden = said(await kept());
  check(during['SFX.Volume'] === at['SFX.Volume'] && hidden['SFX.Volume'] !== at['SFX.Volume'], `what is set during a mission is kept when the page is hidden (${at['SFX.Volume']}, ${hidden['SFX.Volume']})`);
  await page.close();
}
const bad = log.filter((l) => /exception|crash|not implemented|unimplemented/i.test(l));
check(bad.length === 0, `no errors in the log${bad.length ? `: ${bad.slice(0, 5).join(' | ')}` : ''}`);
console.log(failures === 0 ? 'all passed' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
