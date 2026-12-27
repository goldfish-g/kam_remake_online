// The language of a first visit is the browser's (web/worker/language.ts; work package P6.7): the first
// of its list the game has. What the player has chosen stays, and so do the settings of those who have
// been here before.
//
// Usage: firstlang.mjs [chromium|firefox]
import { LAUNCH, OUT, below, engines, pastFilms, serve, sleep, until } from './lib.mjs';

const [name = 'chromium'] = process.argv.slice(2);
let failures = 0;
const check = (ok, text) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}`); if (!ok) failures++; };
const server = await serve();

/** A browser whose owner reads these languages, over a profile that lasts. */
async function open(languages, profile) {
  const options = name === 'firefox'
    ? { ...LAUNCH.firefox, firefoxUserPrefs: { 'intl.accept_languages': languages, 'intl.locale.requested': languages.split(',')[0] } }
    : { ...LAUNCH.chromium, args: [...LAUNCH.chromium.args, `--accept-lang=${languages}`] };
  const context = await engines[name].launchPersistentContext(`/tmp/${name}-${profile}`, { ...options, locale: undefined, viewport: { width: 1024, height: 768 } });
  const reader = await context.newPage();
  await reader.goto('http://127.0.0.1:8080/manifest.json');
  const says = await reader.evaluate(() => navigator.languages.join());
  const visit = async (shot, during = async () => {}) => {
    const page = await context.newPage();
    page.on('dialog', (d) => d.accept().catch(() => {}));
    const from = Date.now();
    await page.goto('http://127.0.0.1:8080/?trace');
    await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
    const ms = Date.now() - from;
    await sleep(1500);
    await pastFilms(page);
    if (shot) await page.screenshot({ path: `${OUT}/${name}-${shot}.png` });
    await during(page);
    await page.close();
    await sleep(500);
    return ms;
  };
  const locale = () => reader.evaluate(async () => {
    const db = await new Promise((ok, no) => { const o = indexedDB.open('kmr-fs'); o.onsuccess = () => ok(o.result); o.onerror = () => no(o.error); });
    const all = await new Promise((ok) => { const r = db.transaction('files').objectStore('files').getAll(); r.onsuccess = () => ok(r.result); });
    db.close();
    const f = all.find((r) => /Remake Settings\.xml$/i.test(r.path));
    return f ? /<GameCommon\b[^>]*\bLocale="([^"]*)"/.exec(new TextDecoder().decode(f.data))?.[1] : undefined;
  });
  return { context, says, visit, locale };
}
const choose = (y) => async (page) => { // a language in the options
  await page.mouse.click(512, below(474));
  await sleep(800);
  await page.mouse.click(706, y);
  await sleep(4000);
};
const ENGLISH = 87 + 6 * 20;

for (const [languages, wanted] of [['de-DE,de,en', 'ger'], ['zh-TW,zh,en', 'chn'], ['pt-PT,pt,en', 'ptb'], ['da,en', 'eng'], ['el', 'eng']]) {
  const b = await open(languages, wanted + languages.length);
  const ms = await b.visit(`first-${languages.split(',')[0]}`);
  const got = await until(b.locale, 10000); // kept once the menu has been there for a moment
  check(got === wanted, `a first visit with ${b.says} speaks ${got} (menu after ${ms} ms)`);
  if (wanted === 'ger') {
    await b.visit('', choose(ENGLISH));
    check(await b.locale() === 'eng', 'the player chooses English');
    await b.visit('next');
    check(await b.locale() === 'eng', 'and the next visit speaks English');
  }
  await b.context.close();
}
const was = await open('en-US,en', 'moved');
await was.visit();
await was.context.close();
const now = await open('fr-FR,fr,en', 'moved');
await now.visit('moved');
check(await now.locale() === 'eng', `who has been here before keeps the language, now with ${now.says}`);
await now.context.close();
server.stop();
console.log(failures === 0 ? 'all passed' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
