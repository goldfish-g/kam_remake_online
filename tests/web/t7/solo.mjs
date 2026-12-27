// What a player alone hears: the short speed test (web/shell/bench.ts), which plays the big battle of the
// saved game with its sounds and music, recorded and looked through (ears.mjs). It is the same scene in every
// version that has the test, so that two can be compared.
//
// Usage: solo.mjs [browser] [rate of the device] [slowN: the page's thread N times as slow; stalls: it stands
// still now and then; hidden: its timers come once a second, as behind another tab; drawn: with the pictures;
// test: the sound test (web/shell/soundtest.ts) instead, as a player starts it, who presses the button twice;
// test,long: the long one, a minute of it, or with test,long,whole all of it; readyN: the page asks for N ms
// ready for the device, whatever it would ask for]
import { mkdir } from 'node:fs/promises';
import { ALOUD, Ears, STALLS } from './ears.mjs';
import { LAUNCH, OUT, engines, load, reports, serve, sleep } from './lib.mjs';

const [name = 'chromium', rate = '48000', how = ''] = process.argv.slice(2);
await mkdir(OUT, { recursive: true });
const server = await serve();
const ears = new Ears(+rate, 'solo');
const browser = await engines[name].launch({ ...LAUNCH[name], ...(name === 'chromium' ? { ...ALOUD, args: [...LAUNCH[name].args, '--autoplay-policy=no-user-gesture-required'] } : { firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 } }) });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => console.log(`FAILS the page: ${e.message}`));
await page.addInitScript(ears.notes);
if (how.includes('hidden')) await page.addInitScript(() => {
  const { setInterval: own, setTimeout: once } = globalThis;
  globalThis.setInterval = (f, ms, ...a) => own(f, Math.max(ms, 1000), ...a);
  globalThis.setTimeout = (f, ms = 0, ...a) => once(f, ms < 100 ? ms : Math.max(ms, 1000), ...a);
});
const ready = /ready(\d+)/.exec(how);
if (ready) await page.addInitScript((s) => {
  const A = AudioContext;
  globalThis.AudioContext = class extends A { constructor(o) { super({ ...o, latencyHint: s }); } };
}, +ready[1] / 1000);
const test = how.includes('test'), long = how.includes('long'), whole = how.includes('whole'), dry = how.includes('drawn') ? '' : ',dry';
await page.goto(`http://127.0.0.1:8080/?bench=${test ? `sound${long && !whole ? ',quick' : ''}` : 'auto,short'}${dry}`);
if (test) {
  await page.waitForSelector('.bench button', { timeout: 120000 });
  await page.screenshot({ path: `${OUT}/test-1.png` });
  await page.locator('.bench button').nth(long ? 1 : 0).click();
}
// The page's sound begins with the player's first press, once the game has started
for (let i = 0; i < 240 && await page.evaluate(() => globalThis.kmrAudio?.engine.ctx?.state) !== 'running'; i++) {
  if (!test) await page.mouse.click(4, 4);
  await sleep(500);
}
const slower = /slow(\d+)/.exec(how);
if (slower) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: +slower[1] });
if (how.includes('stalls')) await page.evaluate(STALLS, { times: [500, 1500, 2700, 4500], every: 9000 });
await ears.start();
const from = Date.now();
const pressed = [];
if (test) await page.waitForSelector('.bad-sound', { timeout: 120000 });
const when = whole ? [[1, 400000], [2, 600000]] : long ? [[1, 15000], [2, 30000]] : [[2, 34000], [4, 48000]]; // the part, and the time since the last
for (const [part, ms] of test ? when : []) {
  await sleep(ms);
  await page.click('.bad-sound');
  pressed.push(part);
}
await page.waitForFunction(() => document.body.dataset.bench || document.querySelector('.notice-2'), null, { timeout: whole ? 1500000 : 300000, polling: 1000 });
await sleep(1000);
await ears.stop((f) => page.evaluate(f));
console.log(`ok    ${((Date.now() - from) / 1000).toFixed(0)} s of the speed test in ${name}; load ${await load()}; ${JSON.stringify(await page.evaluate(() => kmrAudio.engine.stats()))}`);
let wrong = 0;
if (test) {
  await page.screenshot({ path: `${OUT}/test-2.png` });
  const report = (await reports()).find((r) => r.kind === 'sound');
  const lines = await page.evaluate(() => [...document.querySelectorAll('.bench p, .bench li')].map((e) => e.textContent));
  const check = (ok, what) => { if (!ok) wrong++; console.log(`${ok ? 'ok   ' : 'FAILS'} ${what}`); };
  check(lines[0] === 'Done, and sent.' || lines.at(-1) === 'Done, and sent.', `the page says: ${lines.join(' | ')}`);
  check(report, 'the server has the report');
  const played = await page.evaluate(() => kmrAudio.engine.stats().played);
  check(played > 500, `the battle is heard: ${played} effects`);
  if (report) {
    const { order, presses } = report.test ?? {};
    check(presses?.reduce((a, b) => a + b, 0) === pressed.length && pressed.every((n) => presses[n - 1] === 1), `${order} were heard, and the presses are with the right parts: ${presses}`);
    check(report.notes.filter(([, what]) => what === 'part').length === order?.length, `each part is in the notes, ${report.notes.length} in all`);
    const { looked } = await import('/w/site/soundlog.js');
    const clips = (await reports()).filter((r) => r.kind === 'mix');
    const heard = clips.map((c) => {
      const b = Buffer.from(c.samples, 'base64'), x = Float32Array.from({ length: b.length / 2 }, (_, i) => b.readInt16LE(i * 2) / 32768);
      return [c.part, +(x.length / c.rate).toFixed(1), looked(x, c.rate), c.missed];
    });
    check(clips.length === pressed.length && heard.every(([part, s, { silent }], i) => part === order[pressed[i] - 1] && s > 4 && s < 7 && silent < 50), `what the page gave the browser at each press is there: ${JSON.stringify(heard)}`);
    console.log(`      ${report.columns.join(', ')}`);
    for (const r of report.rows) console.log(`      ${r.join(' ')}`);
    for (const n of report.notes) console.log(`      ${n.join(' ')}`);
  }
}
await browser.close();
await server.stop();
const bad = ears.later ? undefined : await ears.judge('solo');
process.exit(wrong || (!test && bad && bad.holes.length + bad.breaks.length) ? 1 : 0);
