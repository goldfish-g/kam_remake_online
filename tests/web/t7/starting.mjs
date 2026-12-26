// Where the time of a start goes (P6.5): a sampling profile of the game's worker in Chromium on a
// second visit, from its first line to the menu, and then of loading a mission's pictures. As total
// time of the functions whose names match the pattern, and as self time.
//
// Usage: starting.mjs [pattern] [rounds]
import { readFile } from 'node:fs/promises';
import { LAUNCH, engines, load, serve, sleep } from './lib.mjs';

const [pattern = 'LoadFromRX|BinPack|PrepareAtlases|GenTexture|SetGFXData|TerrainTransitions|LoadFonts|LoadSprites|MakeGFX|Decompress|inflate|kmr_init|LoadGameResources|texImage|crc', rounds = '2'] = process.argv.slice(2);
const names = new Map((await readFile('/w/site/kmr.symbols', 'utf8').catch(() => '')).split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));
const server = await serve();
const context = await engines.chromium.launchPersistentContext('/tmp/starting', { ...LAUNCH.chromium, args: [...LAUNCH.chromium.args, '--remote-debugging-port=9333'], viewport: { width: 1920, height: 1080 } });
const page = context.pages()[0] ?? await context.newPage();
const menu = () => page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 240000, polling: 50 });
await page.goto('http://127.0.0.1:8080/');
await menu();
await sleep(8000); // the pictures of units and houses, which come first, and the engine's stored code

const target = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok) => { socket.onopen = ok; });
let id = 0;
const waiting = new Map();
const call = (method, params = {}, sessionId) => new Promise((ok) => { waiting.set(++id, ok); socket.send(JSON.stringify({ id, method, params, sessionId })); });
let game;
socket.onmessage = async (e) => {
  const m = JSON.parse(e.data);
  if (m.id) return waiting.get(m.id)?.(m);
  if (m.method !== 'Target.attachedToTarget') return;
  const { sessionId, targetInfo } = m.params;
  if (/worker\/worker\.js/.test(targetInfo.url)) {
    game = sessionId;
    await call('Profiler.enable', {}, sessionId);
    await call('Profiler.setSamplingInterval', { interval: 250 }, sessionId);
    await call('Profiler.start', {}, sessionId);
  }
  await call('Runtime.runIfWaitingForDebugger', {}, sessionId);
};
await call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });

function sums(profile) {
  const name = (n) => n.callFrame.functionName.replace(/^wasm-function\[(\d+)\]$/, (all, i) => names.get(i) ?? all) || '(anonymous)';
  const byId = new Map(profile.nodes.map((n) => [n.id, name(n)]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const self = new Map(), total = new Map();
  let all = 0, idle = 0;
  profile.samples.forEach((s, i) => {
    const dt = (profile.timeDeltas[i] ?? 0) / 1000;
    all += dt;
    if (byId.get(s) === '(idle)') idle += dt;
    self.set(byId.get(s), (self.get(byId.get(s)) ?? 0) + dt);
    const seen = new Set();
    for (let n = s; n !== undefined; n = parent.get(n)) seen.add(byId.get(n));
    for (const f of seen) total.set(f, (total.get(f) ?? 0) + dt);
  });
  return { all, idle, self, total };
}
function print(what, { all, idle, self, total }) {
  console.log(`== ${what}: ${all.toFixed(0)} ms, idle ${idle.toFixed(0)}`);
  console.log('-- total');
  for (const [n, ms] of [...total].filter(([n]) => new RegExp(pattern, 'i').test(n)).sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`${ms.toFixed(1).padStart(8)}  ${n.slice(0, 120)}`);
  console.log('-- self');
  for (const [n, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(`${ms.toFixed(1).padStart(8)}  ${n.slice(0, 120)}`);
}
for (let round = 1; round <= Number(rounds); round++) {
  game = undefined;
  await page.goto('http://127.0.0.1:8080/?bench=manual,auto,hold&' + round);
  await menu();
  while (!game) await sleep(50);
  const start = (await call('Profiler.stop', {}, game)).result.profile;
  await call('Profiler.start', {}, game);
  await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 240000 });
  await sleep(500);
  const mission = (await call('Profiler.stop', {}, game)).result.profile;
  const [a, b] = [sums(start), sums(mission)];
  if (round === Number(rounds)) {
    print('to the menu', a);
    print('to the first picture of a mission', b);
  } else console.log(`round ${round}: ${a.all.toFixed(0)} ms to the menu, ${b.all.toFixed(0)} ms to the mission; load ${await load()}`);
}
console.log(`load ${await load()}`);
await context.close();
server.stop();
process.exit(0);
