// The game without a connection (Docs/WebPort/DESIGN.md 7.5; web/shell/sw.ts), for who has been there once:
//   away      the server is gone: the menu comes, a mission is played and saved, and at the next visit,
//             still without a connection, loaded again
//   trouble   a server that does not answer, and one that says it is out of order: the menu comes too
//   update    a new version of the site: the next visit with a connection has it, and so has the one after
//             it without; nobody gets half of each
//   password  the site is behind a password: a browser started anew asks for it as it always has, and
//             the game starts without a connection all the same. With browsers as players have them
//
//   tools/web.sh t7 away <out> [chromium|firefox] [away|trouble|update|password ...]
import { execFileSync } from 'node:child_process';
import { createServer, request } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { LAUNCH, OUT, engines, load, pastFilms, realBrowser, screenshot, serve, sleep, until, xdo } from './lib.mjs';

const [name = 'chromium', ...parts] = process.argv.slice(2);
const wanted = (part) => parts.length === 0 || parts.includes(part);
let failures = 0;
const from = Date.now();
const check = (ok, text, more = '') => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${((Date.now() - from) / 1000).toFixed(0)}s: ${text}${more ? ` (${more})` : ''}`); if (!ok) failures++; return ok; };

// What stands between the browser and the site, as on the internet
const door = { how: 'open', password: '', seen: [], server: undefined };
const NAME = 'player', PASSWORD = 'open sesame';
const behind = (port) => createServer((req, res) => {
  const seen = { url: req.url, mode: req.headers['sec-fetch-mode'], told: !!req.headers.authorization, status: 0 };
  door.seen.push(seen);
  const say = (status, headers = {}, body = '') => { seen.status = status; res.writeHead(status, headers).end(body); };
  if (door.how === 'silent') return;
  if (door.how === 'out of order') return say(502, {}, 'Bad gateway');
  if (door.password && req.headers.authorization !== `Basic ${Buffer.from(`${NAME}:${door.password}`).toString('base64')}`)
    return say(401, { 'www-authenticate': 'Basic realm="Games"', 'content-type': 'text/html' }, '<title>401</title><h1>401 Authorization Required</h1>');
  const on = request({ port, method: req.method, path: req.url, headers: { ...req.headers, authorization: '' } }, (r) => { seen.status = r.statusCode; res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  on.on('error', () => res.destroy());
  req.pipe(on);
});
const open = async (how = 'open') => {
  door.how = how;
  door.seen = [];
  if (door.server) return;
  door.server = behind(8080);
  await new Promise((ok) => door.server.listen(8090, '127.0.0.1', ok));
};
const shut = async () => { const s = door.server; door.server = undefined; if (s) { s.closeAllConnections(); await new Promise((ok) => s.close(ok)); } };
const HERE = 'http://127.0.0.1:8090/';

// "update" changes files of the site, which may be mounted for reading only: it is served from a folder of links
const SITE = '/tmp/site';
execFileSync('cp', ['-rs', '/w/site', SITE]);
const server = await serve(8080, SITE);
await open();
console.log(`load ${await load()}`);

/** A visit; whether the menu comes, and how soon. */
async function visit(context, search = '?trace') {
  const page = await context.newPage();
  const v = { page, log: [] };
  page.on('console', (m) => v.log.push(m.text()));
  page.on('pageerror', (e) => v.log.push(`PAGE ERROR ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  const at = Date.now();
  await page.goto(HERE + search).catch((e) => v.log.push(`PAGE ERROR ${e.message.split('\n')[0]}`));
  v.menu = !!await page.waitForFunction(() => document.getElementById('game') && !document.getElementById('status'), null, { timeout: 60000, polling: 50 }).catch(() => undefined);
  v.took = ((Date.now() - at) / 1000).toFixed(1);
  // One that was left in the middle of the opening films gets them again
  await sleep(500);
  if (v.menu) await pastFilms(page);
  v.version = () => page.evaluate(() => document.querySelector('meta[name=test]')?.content ?? '');
  v.click = async ([x, y], ms = 1200) => { await page.mouse.click(x, y); await sleep(ms); };
  v.shot = (n) => page.screenshot({ path: `${OUT}/${name}-${n}.png` });
  v.said = () => page.evaluate(() => document.getElementById('notices')?.textContent ?? '');
  v.fine = () => !v.log.some((l) => /PAGE ERROR|game crashed|stopped with an error/.test(l));
  // The page as it is kept, whole
  v.kept = () => until(() => page.evaluate(async () => (await (await caches.open('kmr-shells')).match('next'))?.text()).catch(() => ''), 40000, 200);
  v.playing = () => until(() => v.log.filter((l) => l.startsWith('leave warning')).pop() === 'leave warning true', 60000, 200);
  return v;
}
const profile = (n) => engines[name].launchPersistentContext(`/tmp/away-${name}-${n}`, { ...LAUNCH[name], viewport: { width: 1024, height: 768 } });
const SINGLE_PLAYER = [512, 354], TUTORIAL = [512, 354];
const trouble = (v) => v.log.filter((l) => /ERROR|crashed|fail|could not/i.test(l)).slice(0, 4).join(' | ');

if (wanted('away')) {
  const context = await profile('away');
  let v = await visit(context);
  check(v.menu, 'the first visit', `${v.took} s`);
  check(await v.kept(), 'the page is kept');
  // The rest of the game's files come behind the menu, with a line that says so
  const coming = () => v.page.evaluate(() => document.getElementById('coming')?.textContent);
  await until(coming, 20000);
  check(await until(async () => !(await coming()), 120000), 'the rest of the game has come', await v.page.evaluate(async () => {
    const { usage, usageDetails } = await navigator.storage.estimate();
    return `the browser counts ${(usage / 1e6).toFixed(0)} MB${usageDetails ? `: ${Object.entries(usageDetails).map(([k, b]) => `${k} ${(b / 1e6).toFixed(0)}`).join(', ')}` : ''}`;
  }));
  await sleep(1500);
  await v.page.close();
  await shut();
  v = await visit(context);
  check(v.menu, 'without a server the menu comes', `${v.took} s; ${trouble(v)}`);
  await v.shot('away-menu');
  await v.click(SINGLE_PLAYER);
  await v.click(TUTORIAL, 0);
  check(await v.playing(), 'a mission is played');
  await sleep(3000);
  await v.shot('away-mission');
  check(await v.said() === '', 'without a word', await v.said());
  check(v.fine(), 'no errors', trouble(v));
  await v.page.keyboard.press('F4');
  await sleep(700);
  await v.click([98, 487], 900);
  await v.page.keyboard.press('Control+A');
  await v.page.keyboard.type('On the train', { delay: 40 });
  await v.click([100, 727], 0);
  const saves = () => v.page.evaluate(async () => {
    const db = await new Promise((ok) => { const o = indexedDB.open('kmr-fs'); o.onsuccess = () => ok(o.result); });
    const keys = await new Promise((ok) => { const r = db.transaction('files').objectStore('files').getAllKeys(); r.onsuccess = () => ok(r.result); });
    db.close();
    return keys.filter((k) => /\/saves\/.*\.sav$/i.test(k));
  });
  check(!!await until(async () => (await saves()).length > 0, 15000), 'and saved');
  await v.shot('away-saved');
  await v.page.close();
  v = await visit(context);
  check(v.menu && (await saves()).length === 1, 'at the next visit, still without a server, the save is there', (await saves()).join(', '));
  await v.click(SINGLE_PLAYER);
  await v.click([512, 563], 1500); // Load
  await v.click([200, 118]);
  await v.shot('away-load');
  await v.click([374, 568], 0);
  check(await v.playing(), 'it is loaded and played on');
  await sleep(2000);
  await v.shot('away-plays-on');
  check(v.fine() && await v.said() === '', 'still without a word', `${await v.said()} ${trouble(v)}`);
  await context.close();
  await open();
}

if (wanted('trouble')) {
  const context = await profile('trouble');
  let v = await visit(context);
  check(v.menu && await v.kept(), 'the first visit', `${v.took} s`);
  await v.page.close();
  for (const [how, most] of [['out of order', 15], ['silent', 25]]) {
    await open(how);
    v = await visit(context);
    check(v.menu && v.took < most, `a server that is ${how}: the menu comes`, `${v.took} s; ${trouble(v)}`);
    await v.page.close();
    await shut();
    await open();
  }
  await context.close();
}

if (wanted('update')) {
  const context = await profile('update');
  let v = await visit(context);
  check(v.menu && await v.kept(), 'the first visit', `${v.took} s`);
  const before = await v.kept();
  await v.page.close();
  // The next version: another page, another part of it, and the list of both
  const put = async (file, change) => {
    const text = change(await readFile(`${SITE}/${file}`, 'utf8'));
    for (const e of ['', '.gz', '.br']) await rm(`${SITE}/${file}${e}`, { force: true });
    await writeFile(`${SITE}/${file}`, text);
    return createHash('sha256').update(text).digest('hex');
  };
  const files = {
    'index.html': await put('index.html', (s) => s.replace('<head>', '<head><meta name="test" content="new">')),
    'main.js': await put('main.js', (s) => `${s}\nconsole.log('the new page');\n`),
  };
  await put('shell.json', (s) => { const l = JSON.parse(s); return JSON.stringify({ version: 'the-next-one', files: { ...l.files, ...files } }); });
  const isNew = async () => [await v.version(), v.log.includes('the new page')].join();
  // Without a connection it is the version from before, whole
  await shut();
  v = await visit(context);
  check(v.menu && await isNew() === ',false', 'without a server: the version from before, all of it', await isNew());
  await v.page.close();
  await open();
  v = await visit(context);
  check(v.menu && await isNew() === 'new,true', 'with it: the new one at once', await isNew());
  check(await until(async () => await v.kept() !== before, 20000), 'and that is kept', await v.kept());
  check((await v.page.evaluate(() => caches.keys())).filter((k) => k.startsWith('kmr-shell-')).length === 1, 'the old one is gone');
  await v.page.close();
  await shut();
  v = await visit(context);
  check(v.menu && await isNew() === 'new,true', 'without a server again: the new one', await isNew());
  await context.close();
  await open();
}

if (wanted('password')) {
  door.password = PASSWORD;
  const type = async () => { await sleep(1500); xdo('type', '--delay', '30', NAME); xdo('key', 'Tab'); xdo('type', '--delay', '30', PASSWORD); xdo('key', 'Return'); };
  const asked = () => door.seen.filter((s) => s.mode === 'navigate').map((s) => `${s.status}${s.told ? ' with' : ' without'}`).join(', ');
  const start = async (shot, answer) => {
    door.seen = [];
    const b = await realBrowser(name, HERE);
    await until(() => door.seen.some((s) => s.status === 401) || !door.server, 20000, 100);
    await sleep(4000);
    b.focus();
    await screenshot(`${OUT}/${name}-password-${shot}.png`);
    if (answer) await type();
    return b;
  };
  const played = () => until(() => door.seen.some((s) => /worker\.js/.test(s.url) && s.status < 400), 30000);
  let b = await start('first', true);
  check(await played(), 'the first visit asks and lets in', asked());
  check(await until(() => door.seen.some((s) => /shell\.json/.test(s.url) && s.status === 200), 60000), 'the page is kept');
  await sleep(15000);
  await screenshot(`${OUT}/${name}-password-first-menu.png`);
  await b.close();
  b = await start('again', true);
  check(await played(), 'the browser started anew asks again, and lets in', asked());
  await sleep(12000);
  await screenshot(`${OUT}/${name}-password-again-menu.png`);
  await b.close();
  await shut();
  b = await start('away', false);
  await sleep(15000);
  await screenshot(`${OUT}/${name}-password-away-menu.png`); // to be looked at
  await b.close();
  door.password = '';
  await open();
}

console.log(`load ${await load()}`);
await shut();
await server.stop();
process.exit(failures ? 1 : 0);
