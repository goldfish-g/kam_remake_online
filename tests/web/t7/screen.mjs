// A phone's screen stays on in a mission (Docs/WebPort/DESIGN.md 10; web/shell/screen.ts), with the
// browser's own lock: from the start of a mission to its end, again after another tab was in front, and
// not when the mission has been paused for three minutes. A PC and an address that is not secure go
// without. The room and the game with others are looked at by multi.mjs.
//
//   tools/web.sh t7 screen <out> [pause]      with pause: only that, which takes four minutes
import { LAUNCH, engines, load, pastFilms, serve, sleep, until } from './lib.mjs';

const parts = process.argv.slice(2);
const server = await serve();
const browser = await engines.chromium.launch({ ...LAUNCH.chromium, headless: false });
let failures = 0;
const check = (ok, text, more) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${text}${more === undefined ? '' : ` (${JSON.stringify(more)})`}`); if (!ok) failures++; };

async function open(address, phone) {
  const context = await browser.newContext(phone ? { viewport: { width: 411, height: 754 }, isMobile: true, hasTouch: true } : { viewport: { width: 1024, height: 768 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => check(false, `no error in the page: ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.addInitScript(() => {
    const W = globalThis.Worker;
    globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } };
    // The browser's own locks, counted
    globalThis.locks = [];
    const own = navigator.wakeLock;
    if (own) {
      const request = own.request.bind(own);
      own.request = async (...a) => { const l = await request(...a); locks.push(l); return l; };
    }
  });
  await page.goto(address);
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
  await pastFilms(page);
  const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
    const take = (e) => { if (e.data.type === 'sceneDone') { theWorker.removeEventListener('message', take); ok(e.data.ok); } };
    theWorker.addEventListener('message', take);
    theWorker.postMessage({ type: 'scene', steps });
  }), steps);
  const now = () => page.evaluate(() => ({ held: locks.filter((l) => !l.released).length, asked: locks.length, on: kmrScreen.on, ...kmrScreen.counts, hidden: document.hidden }));
  const becomes = (held, ms = 5000) => until(async () => (await now()).held === held, ms, 100);
  return { context, page, scene, now, becomes };
}

console.log(`load ${await load()}`);
const phone = await open('http://127.0.0.1:8080/', true);
await sleep(1000);
check((await phone.now()).held === 0, 'in the menu the phone may sleep', await phone.now());
check(await phone.scene('campaign TSK 1; ticks 50'), 'a mission runs');
check(await phone.becomes(1), 'in a mission its screen stays on', await phone.now());

if (!parts.includes('pause')) {
// Playwright keeps every page as if it were in front; here it is not to
const cdp = await phone.context.newCDPSession(phone.page);
await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
const other = await phone.context.newPage();
await other.goto('about:blank');
await other.bringToFront();
if (!(await until(async () => (await phone.now()).hidden, 5000, 100))) {
  console.log('     (this browser hides no page: imitated)');
  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    for (const l of locks) l.release();
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
check(await phone.becomes(0), 'behind another page the browser lets go of it', await phone.now());
await other.close();
await phone.page.bringToFront();
await phone.page.evaluate(() => { if (Object.hasOwn(document, 'hidden')) { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); } });
check(await phone.becomes(1), 'and has it again when the player is back', await phone.now());

await phone.page.evaluate(() => { for (const l of locks) l.release(); });
check(await phone.becomes(0), 'the browser takes it away by itself');
await phone.page.touchscreen.tap(205, 300);
check(await phone.becomes(1), 'and the next touch brings it back', await phone.now());

} else {
  await phone.scene('key 80'); // P
  await sleep(150000);
  check((await phone.now()).held === 1, 'two and a half minutes into a pause the screen is still on', await phone.now());
  check(await phone.becomes(0, 60000), 'after more than three the phone may sleep', await phone.now());
  await phone.scene('key 80');
  check(await phone.becomes(1), 'going on keeps it on again', await phone.now());
}
if (!parts.includes('pause')) {
await phone.scene('campaign TSK 4; ticks 1500; win; end 50');
await sleep(1000);
await phone.page.touchscreen.tap(411 * 0.5, 754 * 0.545); // the mission is won, and left
await pastFilms(phone.page);
check(await phone.becomes(0), 'in the results the phone may sleep', await phone.now());
await phone.context.close();

const pc = await open('http://127.0.0.1:8080/', false);
await pc.scene('campaign TSK 1; ticks 50');
await sleep(1500);
check((await pc.now()).asked === 0, 'a PC is left alone', await pc.now());
await pc.context.close();

const plain = await open('http://kmr-server:8080/', true); // this machine too, but not by a name a browser trusts
check(await plain.page.evaluate(() => !isSecureContext && !navigator.wakeLock), 'an address that is not secure has no such function');
check(await plain.scene('campaign TSK 1; ticks 50'), 'and the mission runs there as before');
await sleep(1000);
check(!(await plain.now()).on, 'without it', await plain.now());
}

console.log(failures ? `${failures} failed; load ${await load()}` : `all passed; load ${await load()}`);
await browser.close();
server.stop();
process.exit(failures ? 1 : 0);
