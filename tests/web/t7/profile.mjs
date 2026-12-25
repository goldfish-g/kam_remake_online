// Where the game's time goes in one view of the speed test's saved game (T7 item f): a sampling
// profile of the game's worker in Chromium, draw calls left out, as self and total time by
// function (their names are in the site's kmr.symbols; what the optimiser has put into another function
// counts for that one, unless the module is made with OPT=0 tools/build.sh web).
//
// Usage: profile.mjs [scene steps] [seconds] [key] [pattern]
//   key is pressed first (F6: three times the speed); of functions whose names match the pattern, the
//   total time is listed too
import { readFile, writeFile } from 'node:fs/promises';
import { LAUNCH, OUT, engines, load, serve, sleep } from './lib.mjs';

const [steps = 'reveal; view 125 91; zoom 0.1', seconds = '10', key = '', wanted = ''] = process.argv.slice(2);
const server = await serve();
const browser = await engines.chromium.launch({ ...LAUNCH.chromium, args: [...LAUNCH.chromium.args, '--remote-debugging-port=9333'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto('http://127.0.0.1:8080/?bench=dry,manual');
await page.waitForSelector('.bench button', { timeout: 180000 });
// The worker is a target of its own, spoken to directly
const targets = await (await fetch('http://127.0.0.1:9333/json')).json();
const target = targets.find((t) => t.type === 'worker' && /worker\/worker\.js/.test(t.url));
if (!target) throw new Error(`no worker among ${targets.map((t) => `${t.type} ${t.url}`)}`);
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok) => { socket.onopen = ok; });
let id = 0;
const waiting = new Map();
socket.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); };
const call = (method, params = {}) => new Promise((ok) => { waiting.set(++id, ok); socket.send(JSON.stringify({ id, method, params })); });
const scene = async (s) => {
  const r = await call('Runtime.evaluate', { expression: `new Promise((ok) => { const was = self.postMessage; self.postMessage = (m, t) => { if (m.type === 'sceneDone') { self.postMessage = was; ok(m.ok); } else was.call(self, m, t); }; self.onmessage({ data: { type: 'scene', steps: ${JSON.stringify(s)} } }); })`, awaitPromise: true, returnByValue: true });
  if (r.result?.result?.value !== true) throw new Error(`scene failed: ${JSON.stringify(r)}`);
};
await page.evaluate(() => document.querySelector('.bench').remove());
await scene('load "Speed test"');
await scene(steps);
await sleep(6000); // the engine's faster code is ready by then
if (key) await page.keyboard.press(key, { delay: 80 });
await call('Profiler.enable');
await call('Profiler.setSamplingInterval', { interval: 500 });
await call('Profiler.start');
await sleep(Number(seconds) * 1000);
const { profile } = (await call('Profiler.stop')).result;
await browser.close();
server.stop();
await writeFile(`${OUT}/profile.cpuprofile`, JSON.stringify(profile));

const names = new Map((await readFile('/w/site/kmr.symbols', 'utf8').catch(() => '')).split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));
for (const n of profile.nodes) n.callFrame.functionName = n.callFrame.functionName.replace(/^wasm-function\[(\d+)\]$/, (all, i) => names.get(i) ?? all);
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const self = new Map(), total = new Map();
let all = 0, busy = 0;
profile.samples.forEach((s, i) => {
  const dt = (profile.timeDeltas[i] ?? 0) / 1000;
  all += dt;
  const name = byId.get(s).callFrame.functionName || '(anonymous)';
  if (name !== '(idle)' && name !== '(program)') busy += dt;
  self.set(name, (self.get(name) ?? 0) + dt);
  const seen = new Set();
  for (let n = s; n !== undefined; n = parent.get(n)) seen.add(byId.get(n).callFrame.functionName || '(anonymous)');
  for (const f of seen) total.set(f, (total.get(f) ?? 0) + dt);
});
const ticks = 10 * all / 1000;
console.log(`${steps}: ${(all / 1000).toFixed(1)} s, busy ${(100 * busy / all).toFixed(0)}%; load ${await load()}`);
for (const [title, map, n] of [['self', self, 32], ['total', total, 60]]) {
  console.log(`-- ${title}, ms a second`);
  for (const [name, ms] of [...map].sort((a, b) => b[1] - a[1]).slice(0, n)) console.log(`${(ms * 1000 / all).toFixed(1).padStart(7)}  ${name.slice(0, 130)}`);
}
if (wanted) {
  console.log(`-- total of functions like ${wanted}, ms in all`);
  for (const [name, ms] of [...total].filter(([n]) => new RegExp(wanted, 'i').test(n)).sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`${ms.toFixed(1).padStart(7)}  ${name.slice(0, 130)}`);
}
