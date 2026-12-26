// The game fails while it is played, by an exception and by a fault of the processor: the page says so
// in one sentence, and the report names the Pascal function (work package P6.10).
//
//   tools/web.sh t7 crash <out> [chromium|firefox]
import { readFile } from 'node:fs/promises';
import { LAUNCH, OUT, engines, serve, sleep, until } from './lib.mjs';

const [name = 'chromium'] = process.argv.slice(2);
let failures = 0;
const check = (ok, text, more = '') => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}${more ? ` (${more})` : ''}`); if (!ok) failures++; return ok; };

await serve();
const browser = await engines[name].launch(LAUNCH[name]);
const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, acceptDownloads: true });
const log = [];
let asked = 0;
page.on('console', (m) => log.push(m.text()));
page.on('dialog', (d) => { asked++; void d.accept(); });
await page.addInitScript(() => {
  // The page's worker, to give it the steps of a scene
  const W = globalThis.Worker;
  globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } };
});
const load = () => page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
await page.goto('http://127.0.0.1:8080/?trace');

for (const [how, what, where] of [
  ['exception', /^EScene: asked to fail$/m, /KM_WEBAPP\.KMR_FRAME/],
  ['fault', /^(RuntimeError: )?.*(divide|division) by zero$/m, /KM_WEBAPP\.KMR_FRAME/],
]) {
  await load();
  await sleep(1000);
  await page.mouse.click(512, 354); await sleep(700);
  await page.mouse.click(512, 354); // the tutorial
  check(await until(() => log.some((l) => l === 'leave warning true'), 60000, 200), `${how}: a mission is played`);
  await sleep(2000);
  await page.evaluate((steps) => globalThis.theWorker.postMessage({ type: 'scene', steps }), `fail ${how}`);
  const notice = page.locator('.notice');
  await notice.waitFor({ timeout: 10000 }).catch(() => {});
  const said = (await notice.allInnerTexts()).join(' / ').replace(/\s+/g, ' ');
  check(said === 'The game stopped with an error. Save report Reload', 'the page says it in one sentence', said);
  await page.screenshot({ path: `${OUT}/${name}-${how}.png` });
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }).catch(() => null), page.click('text=Save report')]);
  if (!check(d, 'the report is saved', d?.suggestedFilename())) continue;
  await d.saveAs(`${OUT}/${name}-${how}.txt`);
  const text = await readFile(`${OUT}/${name}-${how}.txt`, 'utf8');
  check(what.test(text), 'it names the error', what.exec(text)?.[0]);
  check(where.test(text) && /KM_WEBAPP\.KMR_FRAME/.test(text), 'and the functions it came from', where.exec(text)?.[0]);
  check(/^Version r\d+/m.test(text) && /The end of the game's log:\n[^]*\n.+\n.+/.test(text), 'and has the version and the log', `${text.length} characters`);
  log.length = 0;
  await Promise.all([page.waitForNavigation(), page.click('text=Reload')]);
  check(asked === 0, 'the page loads again without a question');
}
await load();
check(true, 'and the game is there again');
await browser.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
