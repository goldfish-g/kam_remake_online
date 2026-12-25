// What a visit downloads, part by part (work package P8.2): a first visit to the menu, on into the
// first mission (the tutorial), a second visit, and one after an update of the site. The site is
// served through a line of a given speed, so the times are those a player on it sees. Counted are
// the bytes of the answers' bodies as sent.
//
// Usage: download.mjs [--mbit <n>] [--secure] [--hurry | --old] [--update <what>] [chromium|firefox ...]
//   --mbit    the line's speed; default 0: as fast as it goes
//   --secure  as an HTTPS address (127.0.0.1, which browsers treat as one), where browsers take brotli;
//             otherwise a plain one, as in a home network
//   --hurry   the player starts the first mission as soon as the menu is there, while files are still
//             coming, and nothing else is looked at: when the mission runs, and what the page says until then
//   --old     the player has been on the site in WITH=<site dir>, the one before, until everything was
//             there, and comes back when this one is in its place
//   --update  code (the page's code and the module rewritten, their contents the same), text (one
//             text file of the pack "core" changed) or map (one multiplayer map changed); default all
import { createServer, connect } from 'node:net';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { LAUNCH, engines, load, serve, sleep } from './lib.mjs';

const SITE = '/w/site';
const args = process.argv.slice(2);
const option = (name, or) => { const i = args.indexOf(`--${name}`); return i < 0 ? or : args.splice(i, 2)[1]; };
const secure = args.includes('--secure') && !!args.splice(args.indexOf('--secure'), 1);
const hurry = args.includes('--hurry') && !!args.splice(args.indexOf('--hurry'), 1);
const old = args.includes('--old') && !!args.splice(args.indexOf('--old'), 1);
const mbit = Number(option('mbit', 0));
const updates = option('update', 'code,text,map').split(',').filter((u) => u !== 'none');
const browsers = args.length > 0 ? args : ['chromium'];

// Packs that do not hold up the start: some may come before this check has noticed the menu
const LATER = 'comes later: ';
const readManifest = () => JSON.parse(readFileSync(join(SITE, 'manifest.json'), 'utf8'));
let partOf = new Map();
const nameParts = () => {
  const m = readManifest();
  for (const p of m.packs) partOf.set(p.sha256, `${p.later ? LATER : 'game files: '}${p.id}`);
  for (const f of m.lazy) if (!partOf.has(f.sha256))
    partOf.set(f.sha256, /^music\//i.test(f.path) ? 'music' : /speech/i.test(f.path) ? 'voices' : `on demand: ${f.path}`);
};
const partFor = (path) => {
  if (path.startsWith('/assets/')) return partOf.get(path.slice(8).replace(/\/.*/, '')) ?? 'game files: ?';
  if (path === '/kmr.wasm') return 'program';
  if (path === '/manifest.json') return 'list of files';
  return 'page';
};

/** A line of `mbit` Mbit/s and 30 ms each way between browser and server, shared by all connections. */
function line(port, to) {
  const perMs = (mbit * 1e6) / 8 / 1000;
  let free = 0; // when the line has sent what it was given
  return createServer((browser) => {
    const server = connect(to, '127.0.0.1');
    browser.setNoDelay(true);
    for (const s of [browser, server]) s.on('error', () => { browser.destroy(); server.destroy(); });
    browser.on('data', (d) => setTimeout(() => server.write(d), 30));
    browser.on('end', () => server.end());
    browser.on('close', () => server.destroy()); // called off: nothing more of it takes up the line
    server.on('data', (d) => {
      if (browser.destroyed) return;
      free = Math.max(free, performance.now()) + d.length / perMs;
      // What is on its way at most: a quarter of a second of the line
      if (free - performance.now() > 250) { server.pause(); setTimeout(() => server.resume(), free - performance.now() - 200); }
      setTimeout(() => browser.write(d), free - performance.now() + 30);
    });
    server.on('end', () => setTimeout(() => browser.end(), Math.max(0, free - performance.now()) + 60));
  }).listen(port, '127.0.0.1');
}

let server = await serve(8080, old ? '/with' : SITE);
if (mbit) line(8081, 8080);
const address = `http://${secure ? '127.0.0.1' : 'kmr-server'}:${mbit ? 8081 : 8080}/`;
nameParts();

// The answers since the last call, by part. The server's log: GET <path> <address> <status> <bytes>
function taken() {
  const parts = new Map();
  for (const l of server.requests.splice(0)) {
    const [, path, , status, bytes] = l.split(' ');
    const part = partFor(path);
    const p = parts.get(part) ?? { bytes: 0, sent: 0, unchanged: 0 };
    if (status === '304') p.unchanged++;
    else { p.sent++; p.bytes += Number(bytes); }
    parts.set(part, p);
  }
  return parts;
}
const mb = (n) => (n / 1e6).toFixed(2);
function show(what, seconds) {
  const parts = taken();
  const later = [...parts].reduce((n, [name, p]) => n + (name.startsWith(LATER) && / to the menu/.test(what) ? p.bytes : 0), 0);
  const all = [...parts.values()].reduce((n, p) => n + p.bytes, 0) - later;
  console.log(`${what}: ${mb(all)} MB${later > 0 ? `, and ${mb(later)} MB that come later` : ''}${seconds === undefined ? '' : ` in ${seconds.toFixed(1)} s`}; at 10 Mbit/s ${(all * 8 / 10e6).toFixed(0)} s, at 2 Mbit/s ${(all * 8 / 2e6).toFixed(0)} s`);
  for (const [name, p] of [...parts].sort((a, b) => b[1].bytes - a[1].bytes))
    if (p.bytes > 0) console.log(`    ${name.padEnd(34)} ${mb(p.bytes).padStart(7)} MB  ${p.sent} file(s)`);
  return all;
}

// Rewrites part of the site as an update would
function update(what) {
  const put = (file, data) => { writeFileSync(file, data); if (existsSync(`${file}.gz`)) writeFileSync(`${file}.gz`, gzipSync(data)); };
  if (what === 'code') {
    const now = new Date();
    for (const dir of ['', 'worker', 'wasi'])
      for (const n of readdirSync(join(SITE, dir))) if (/\.(js|wasm|html)(\.gz)?$/.test(n)) utimesSync(join(SITE, dir, n), now, now);
    return;
  }
  const m = readManifest();
  const [id, wanted] = what === 'text' ? ['text', /^data\/text\/text\.eng\.libx$/i] : ['maps-mp/00', /\.dat$/i];
  const pack = m.packs.find((p) => p.id === id);
  const file = pack.files.find((f) => wanted.test(f.path));
  const data = readFileSync(join(SITE, 'assets', pack.sha256));
  // The last byte is an end of line or a last command's end; another white space keeps the file whole
  data[file.offset + file.size - 1] = data[file.offset + file.size - 1] === 10 ? 32 : 10;
  const sha = (d) => createHash('sha256').update(d).digest('hex');
  file.sha256 = sha(data.subarray(file.offset, file.offset + file.size));
  pack.sha256 = sha(data);
  writeFileSync(join(SITE, 'assets', pack.sha256), data);
  writeFileSync(join(SITE, 'assets', `${pack.sha256}.gz`), gzipSync(data));
  put(join(SITE, 'manifest.json'), JSON.stringify(m));
  nameParts();
  console.log(`(changed: ${file.path}, ${file.size} bytes, in the pack ${id})`);
}

for (const name of browsers) {
  const context = await engines[name].launchPersistentContext(`/tmp/download-${name}`, { ...LAUNCH[name], viewport: { width: 1024, height: 768 }, firefoxUserPrefs: { 'network.dns.localDomains': 'kmr-server' } });
  const page = context.pages()[0] ?? await context.newPage();
  const notes = [];
  page.on('worker', (w) => w.on('console', (m) => { if (/\[(assets|start)\]/.test(m.text())) notes.push(m.text()); }));
  page.on('console', (m) => { if (/\[(assets|start)\]/.test(m.text())) notes.push(m.text()); });
  const visit = async (what, go) => {
    notes.length = 0;
    taken();
    const from = Date.now();
    await go();
    await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 900000, polling: 100 });
    const seconds = (Date.now() - from) / 1000;
    show(`${name}, ${what}, to the menu`, seconds);
    // What follows by itself, until nothing has come for a while
    let last = -1;
    while (last !== server.requests.length) { last = server.requests.length; await sleep(mbit ? 8000 : 4000); }
    if (last > 0) show(`${name}, ${what}, in the menu`);
    if (process.env.VERBOSE) console.log(notes.join("\n"));
  };
  if (hurry) {
    // With ?trace the page says when a mission begins: from then on it warns before it is left
    let runs = false;
    page.on('console', (m) => { if (/leave warning true/.test(m.text())) runs = true; });
    const from = Date.now();
    await page.goto(`${address}?trace`);
    await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 900000, polling: 100 });
    const menu = Date.now();
    show(`${name}, first visit, to the menu`, (menu - from) / 1000);
    await sleep(1000);
    const said = new Map();
    let clicks = 0;
    for (let next = 0; !runs && Date.now() - menu < 600000;) {
      const text = await page.evaluate(() => document.getElementById('waiting')?.textContent ?? '');
      if (text) {
        if (!said.has(text)) { said.set(text, Date.now()); await page.screenshot({ path: `/out/${name}-waiting-${said.size}.png` }); }
      } else if (clicks < 2 && Date.now() > next) { await page.mouse.click(512, 354); clicks++; next = Date.now() + 2000; }
      await sleep(100);
    }
    for (const [text, at] of said) console.log(`    after ${((at - menu) / 1000).toFixed(1)} s the page says: ${text}`);
    show(`${name}, from the menu into the first mission${runs ? '' : ' (IT DOES NOT START)'}`, (Date.now() - menu) / 1000);
    await sleep(3000);
    await page.screenshot({ path: `/out/${name}-hurry.png` });
    console.log(notes.join('\n'));
    await context.close();
    continue;
  }
  await visit(old ? 'the site before' : 'first visit', () => page.goto(address));
  if (old) {
    server.stop();
    server = await serve(8080, SITE);
    await visit('this one after it', () => page.reload());
    await page.mouse.click(512, 354);
    await sleep(2000);
    await page.mouse.click(512, 354);
    await sleep(8000);
    await page.screenshot({ path: `/out/${name}-old.png` });
    show(`${name}, into the first mission`);
    await visit('once more', () => page.reload());
    await context.close();
    server.stop();
    server = await serve(8080, '/with');
    continue;
  }
  // The first click starts the music; then the tutorial
  await page.mouse.click(120, 720);
  await sleep(3000);
  show(`${name}, first click`);
  await page.mouse.click(512, 354);
  await sleep(2000);
  await page.mouse.click(512, 354);
  await sleep(20000);
  await page.screenshot({ path: `/out/${name}-mission.png` });
  show(`${name}, into the first mission`);
  if (process.env.VERBOSE) console.log(notes.join("\n"));
  await visit('second visit', () => page.reload());
  for (const what of updates) {
    update(what);
    await visit(`after an update (${what})`, () => page.reload());
  }
  await context.close();
}
console.log(`load ${await load()}`);
server.stop();
process.exit(0);
