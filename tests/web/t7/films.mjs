// The original game's short films (Docs/WebPort/DESIGN.md 8.3), on a site that has them (tools/films.sh,
// tools/web.sh films):
//   opening   at a player's first visit, once the game is loaded; one press leads to the menu; not again
//             at the next visit
//   campaign  logo and introduction when a campaign is opened for the first time, the latter in the
//             player's language; a press skips one, and the briefing begins after them
//   end       victory at the end of a mission, to its end by itself; some missions have their own
//   fails     a film that cannot be fetched, or does not come: the game goes on
//
//   tools/web.sh t7 films <out> [chromium|firefox] [opening|campaign|end|fails ...]
import { LAUNCH, OUT, engines, load, serve, sleep, until } from './lib.mjs';

const [name = 'chromium', ...parts] = process.argv.slice(2);
const wanted = (part) => parts.length === 0 || parts.includes(part);
const server = await serve();
const browser = await engines[name].launch(LAUNCH[name]);
let failures = 0;
const from = Date.now();
const check = (ok, text, more = '') => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${((Date.now() - from) / 1000).toFixed(0)}s: ${text}${more ? ` (${more})` : ''}`); if (!ok) failures++; return ok; };
const manifest = await (await fetch('http://127.0.0.1:8080/manifest.json')).json();
const films = new Map(manifest.lazy.filter((f) => f.path.endsWith('.webm')).map((f) => [f.sha256, f.path]));
console.log(`${films.size} films; load ${await load()}`);

/** `film`: what to do with requests for films. Returns the page and what it shows of films. */
async function visit(context, search = '', film) {
  const page = await context.newPage();
  const v = { page, log: [], asked: [] };
  page.on('console', (m) => v.log.push(m.text()));
  page.on('pageerror', (e) => v.log.push(`PAGE ERROR ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  page.on('request', (r) => { const f = films.get(r.url().split('/').pop()); if (f && v.asked.at(-1) !== f) v.asked.push(f); });
  if (film) await page.route((url) => films.has(url.pathname.split('/').pop()), film);
  await page.addInitScript(() => {
    const W = globalThis.Worker;
    globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } };
    // What films were shown, when, and how far
    globalThis.shown = [];
    new MutationObserver((list) => {
      for (const { addedNodes, removedNodes } of list) {
        for (const n of addedNodes) if (n.nodeName === 'VIDEO') {
          const s = { file: n.src.split('/').pop(), from: performance.now(), at: 0, muted: false };
          shown.push(s);
          n.addEventListener('playing', () => { s.begins ??= performance.now(); s.width = n.videoWidth; s.length = n.duration; s.muted = n.muted; });
          n.addEventListener('timeupdate', () => { s.at = Math.max(s.at, n.currentTime); });
          n.addEventListener('ended', () => { s.ended = true; });
        }
        for (const n of removedNodes) if (n.nodeName === 'VIDEO') shown.at(-1).to = performance.now();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(`http://127.0.0.1:8080/${search}`);
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 50 });
  v.shown = async () => (await page.evaluate(() => shown)).map((s) => ({ ...s, file: films.get(s.file) }));
  v.last = async () => (await v.shown()).at(-1);
  v.on = () => page.evaluate(() => !!document.querySelector('video'));
  v.playing = (n, s = 0.5) => until(async () => { const l = await v.shown(); return l.length >= n && l[n - 1].at > s && l[n - 1]; }, 15000, 100);
  v.click = async ([x, y], ms = 1200) => { await page.mouse.click(x, y); await sleep(ms); };
  v.shot = (n) => page.screenshot({ path: `${OUT}/${name}-${n}.png` });
  v.scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
    const take = (e) => { if (e.data.type === 'sceneDone') { theWorker.removeEventListener('message', take); ok(e.data.ok); } };
    theWorker.addEventListener('message', take);
    theWorker.postMessage({ type: 'scene', steps });
  }), steps);
  v.fine = () => check(!v.log.some((l) => /PAGE ERROR|game crashed|stopped with an error/.test(l)), 'no errors', v.log.filter((l) => /ERROR|crashed/.test(l)).slice(0, 2).join(' | '));
  return v;
}
const newContext = (locale = 'en-GB') => browser.newContext({ viewport: { width: 1024, height: 768 }, locale });
const text = (s) => (s ? `${s.file}, ${s.at.toFixed(1)} of ${s.length?.toFixed(1)} s, ${s.width} wide${s.muted ? ', silent' : ''}, began after ${(s.begins - s.from).toFixed(0)} ms` : 'none');
// Places on a screen of 1024 x 768
const SINGLE_PLAYER = [512, 354], CAMPAIGNS = [512, 454], SHATTERED_KINGDOM = [200, 124], OPEN_CAMPAIGN = [754, 695];
const NOWHERE = [20, 400], END_MISSION = [512, 439];

if (wanted('opening')) {
  const context = await newContext();
  let v = await visit(context);
  const first = await v.playing(1, 1);
  await v.shot('opening');
  check(/Logo/.test(first?.file), 'the opening begins by itself at the first visit', text(await v.last()));
  await v.click(NOWHERE, 500);
  check(!await v.on() && (await v.shown()).length === 1, 'one press leads to the menu');
  await sleep(500);
  await v.shot('menu');
  await v.click(SINGLE_PLAYER);
  await v.shot('menu-goes-on');
  v.fine();
  await sleep(3000);
  await v.page.close();
  v = await visit(context);
  await sleep(4000);
  check((await v.shown()).length === 0 && v.asked.length === 0, 'at the next visit there is none, and none is fetched');
  await v.page.close();
  await context.close();
}

if (wanted('campaign')) {
  const context = await newContext('de-DE');
  const v = await visit(context, '?trace');
  await v.playing(1, 0.2);
  await v.page.keyboard.press('Escape');
  await sleep(800);
  check(!await v.on(), 'a key skips the opening too');
  await v.click(SINGLE_PLAYER);
  await v.click(CAMPAIGNS, 2500);
  await v.click(SHATTERED_KINGDOM);
  await v.shot('campaigns');
  await v.click(OPEN_CAMPAIGN, 0);
  const logo = await v.playing(2);
  check(/Logo/.test(logo?.file), 'a campaign begins with its logo', text(logo));
  await v.click(NOWHERE, 0);
  const intro = await v.playing(3, 6);
  await v.shot('intro');
  check(/Intro\.ger/.test(intro?.file) && !intro.muted, 'then its introduction, in the player\'s language and to be heard', text(intro));
  await v.page.keyboard.press('Space');
  await sleep(1500);
  check(!await v.on() && (await v.shown()).length === 3, 'a key skips it');
  await v.shot('campaign');
  v.fine();
  await v.page.close();
  await context.close();
}

if (wanted('end')) {
  const context = await newContext();
  const v = await visit(context, '?stats');
  check((await v.shown()).length === 0, 'where the game is measured there is no opening');
  await v.click(NOWHERE, 300);
  for (const [i, [steps, file]] of [
    ['map "Maps/A Farmers Wish/A Farmers Wish.dat"; ticks 100; win; end 50', /^data\/gfx\/video\/Victory/],
    ['campaign TSK 4; ticks 100; win; end 50', /TSK04\/Victory/],
  ].entries()) {
    if (!check(await v.scene(steps), 'a mission is won')) break;
    await sleep(500);
    await v.click(END_MISSION, 0);
    const s = await v.playing(i + 1, 1);
    await v.shot(`victory-${i + 1}`);
    check(file.test(s?.file), 'its film', text(s));
    check(await until(async () => (await v.last())?.to, 60000, 200) && (await v.last())?.ended, 'it runs to its end and is gone by itself', text(await v.last()));
    await sleep(1000);
    await v.shot(`after-victory-${i + 1}`);
  }
  v.fine();
  await v.page.close();
  await context.close();
}

if (wanted('fails')) {
  for (const [what, film, most, shows] of [
    ['cannot be fetched', (r) => r.abort(), 1500, 2],
    ['is not there', (r) => r.fulfill({ status: 404, body: '' }), 1500, 2],
    ['is not a film', (r) => r.fulfill({ status: 200, body: 'no film'.repeat(1000) }), 1500, 2],
    ['does not come', () => {}, 5000, 1], // and the next is not waited for
  ]) {
    const context = await newContext();
    const v = await visit(context, '', film);
    await until(async () => (await v.shown()).length >= shows && (await v.last()).to, 20000, 50);
    await sleep(1000);
    const all = await v.shown();
    check(all.length === shows && all.every((s) => s.to - s.from < most), `a film that ${what} is passed over`, all.map((s) => `${(s.to - s.from).toFixed(0)} ms`).join(', '));
    await v.click(SINGLE_PLAYER);
    await v.shot(`fails-${most}-${what.replace(/ /g, '-')}`);
    check(await v.page.evaluate(() => document.getElementById('notices').textContent === ''), 'without a word');
    v.fine();
    await v.page.close();
    await context.close();
  }
}

console.log(`load ${await load()}`);
await browser.close();
await server.stop();
process.exit(failures ? 1 : 0);
