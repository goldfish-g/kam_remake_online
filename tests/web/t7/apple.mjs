// The game in WebKit at the sizes of an iPhone and an iPad (Docs/WebPort/trials/T8.md): it starts, sounds after the
// first tap, plays a mission, saves it, and finds it again after the page was loaded anew. The taps are the browser's
// own. The game runs in the page instead of a worker (inframe.mjs), and WebKit on Linux is not Apple's Safari.
//
//   tools/web.sh t7 apple <out> [iphone,iphone-turned,ipad]
import { inFrame } from './inframe.mjs';
import { LAUNCH, OUT, engines, pastFilms, processes, serve, sleep, until } from './lib.mjs';

const SIZES = { iphone: [393, 659], 'iphone-turned': [734, 343], ipad: [1180, 746] };
const server = await serve();

let failures = 0;
for (const name of (process.argv[2] ?? 'iphone,iphone-turned,ipad').split(',')) {
  const [width, height] = SIZES[name];
  const check = (ok, text, more) => { console.log(`${ok ? 'ok   ' : 'FAILS'} ${name} ${text}${more === undefined ? '' : ` (${JSON.stringify(more)})`}`); if (!ok) failures++; return ok; };
  // With a folder of its own: without one it is a private window, in which WebKit keeps no blobs
  const context = await engines.webkit.launchPersistentContext(`/tmp/apple-${name}`, { ...LAUNCH.webkit, viewport: { width, height }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const log = [];
  page.on('console', (m) => { log.push(m.text()); if (/PAGE ERROR|crashed|scene failed|Assert/i.test(m.text())) check(false, m.text().slice(0, 300)); });
  page.on('pageerror', (e) => check(false, `error in the page: ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await inFrame(page);
  await page.addInitScript(() => { const W = globalThis.Worker; globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } }; });
  const shot = (what) => page.screenshot({ path: `${OUT}/${name}-${what}.png` });
  const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
    const take = (e) => { if (e.data.type === 'sceneDone') { theWorker.removeEventListener('message', take); ok(e.data.ok); } };
    theWorker.addEventListener('message', take);
    theWorker.postMessage({ type: 'scene', steps });
  }), steps);
  const tell = async () => {
    log.length = 0;
    await scene('fingers');
    const line = await until(() => log.find((l) => l.startsWith('[game] fingers {')), 8000, 20);
    return line && JSON.parse(line.slice('[game] fingers '.length));
  };
  // The menus are 1024 x 768 in the middle of the screen, made smaller where it is
  const s = Math.max(1024 / width, 768 / height);
  const tap = async (x, y, ms = 1200) => { await page.touchscreen.tap((x + (width * s - 1024) / 2) / s, (y + (height * s - 768) / 2) / s); await sleep(ms); };
  const starts = async () => {
    const t = Date.now();
    await page.goto('http://127.0.0.1:8080/?trace');
    return await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 90000, polling: 100 }).then(() => (Date.now() - t) / 1000, () => 0);
  };
  const took = await starts();
  if (!check(took > 0, 'the game starts', took || await page.evaluate(() => document.getElementById('status')?.textContent))) { await shot('stuck'); continue; }
  await sleep(1500);
  await shot('menu');
  const sound = () => page.evaluate(() => { const { ctx } = kmrAudio.engine; return [ctx?.state ?? 'none', ctx ? +ctx.currentTime.toFixed(1) : 0, kmrAudio.engine.counts.played]; });
  const before = await sound();
  await tap(20, 400);
  await pastFilms(page);
  const after = await until(async () => { const x = await sound(); return x[0] === 'running' && x[1] > 0.5 && x; }, 5000, 200);
  check(before[0] !== 'running' && !!after, 'the sound begins with the first tap', [before, after || await sound()]);
  await tap(512, 354, 1500); await shot('single');
  await tap(512, 354); // the first tutorial
  const inside = await until(() => page.evaluate(() => document.body.classList.contains('mission')), 60000, 250);
  check(inside, 'a mission begins by taps');
  await sleep(4000);
  const t = await tell();
  await sleep(5000);
  const later = await tell();
  check(later?.tick > t?.tick, 'and goes on', [t?.tick, later?.tick]);
  await shot('mission');
  const memory = () => Math.max(0, ...processes(/WebKitWebProcess|WPEWebProcess/i).map((p) => p.pssMB)); // drawn by the processor: its textures are in there twice
  console.log(`     ${name}: the page's process has ${memory()} MB in the mission`);
  check(await scene('save "Apple"'), 'it is saved');
  await sleep(6000); // compressed beside the game, and kept
  const saved = (await tell()).tick;
  log.length = 0;
  check(await starts() > 0, 'the page is loaded anew');
  const [, fetched, cached] = log.map((l) => /^\[assets\] .* ([\d.]+) MB fetched, ([\d.]+) MB from the cache/.exec(l)).find(Boolean) ?? [];
  check(+fetched === 0 && +cached > 50, 'the game\'s files are there from the last visit', { fetched, cached });
  await tap(20, 400); await pastFilms(page);
  await tap(512, 354, 1500); await tap(512, 563, 2500); await shot('saves'); // "Load saved game"
  check(await scene('load "Apple"'), 'the save is there again');
  await sleep(4000);
  const again = await tell();
  check(again?.tick >= later.tick && again.tick < saved + 200, 'and goes on from there', [later.tick, saved, again?.tick]);
  await shot('loaded');
  console.log(`     ${name}: ${JSON.stringify(await page.evaluate(async () => ({ sound: kmrAudio.engine.stats(), kept: await navigator.storage?.estimate?.(), fullscreen: document.fullscreenEnabled, coarse: matchMedia('(pointer: coarse)').matches, wakeLock: 'wakeLock' in navigator, secure: isSecureContext, vibrate: 'vibrate' in navigator })))}`);
  await context.close();
}
server.stop();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
