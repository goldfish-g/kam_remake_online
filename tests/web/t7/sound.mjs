// T7 item c, the mix: how loud the heavy save's battle gets, how much of it is beyond full scale and
// what the limiter leaves of that, and whether the browser keeps the device supplied (web/shell/meter.ts),
// with the sound set up in several ways side by side. The device is a silent one at 48 kHz, as most are.
//
// Usage: sound.mjs [chromium|firefox] [seconds a part]
import { spawnSync } from 'node:child_process';
import { LAUNCH, OUT, engines, load, serve, sleep } from './lib.mjs';

const [name = 'chromium', seconds = '12'] = process.argv.slice(2);
spawnSync('pulseaudio', ['--start', '--exit-idle-time=-1', '-n', '--load=module-native-protocol-unix',
  '--load=module-null-sink sink_name=kmr rate=48000 channels=2'], { stdio: 'ignore' });
const server = await serve();
const browser = await engines[name].launch({ ...LAUNCH[name], ignoreDefaultArgs: ['--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const log = [];
page.on('console', (m) => log.push(m.text()));
page.on('pageerror', (e) => log.push(`PAGE ERROR ${e.message}`));
let failures = 0;
const check = (what, ok, more = '') => { if (!ok) failures++; console.log(`${ok ? 'ok   ' : 'FAILS'} ${name}: ${what}${more ? ` (${more})` : ''}`); };
const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
  const take = (e) => { if (e.data.type === 'sceneDone') { kmrWorker.removeEventListener('message', take); ok(e.data.ok); } };
  kmrWorker.addEventListener('message', take);
  kmrWorker.postMessage({ type: 'scene', steps });
}), steps);

console.log(`       ${name} ${browser.version()}, load ${await load()}`);
await page.goto('http://127.0.0.1:8080/?bench=auto,hold,dry');
await page.waitForFunction(() => document.body.dataset.bench, null, { timeout: 120000 });
await page.mouse.click(103, 385); // sound starts with the player's first input
await sleep(1500);
const all = [];
for (const [what, steps, key] of [
  ['the town close up', 'reveal; view 125 91; zoom 1'],
  ['moving over the map', 'view 60 60; zoom 1', 'ArrowRight'],
  ['the whole map', 'view 125 91; zoom 0.1'],
]) {
  await scene(steps);
  await page.evaluate(() => { kmrMeter.take(); });
  if (key) await page.keyboard.down(key);
  await sleep(seconds * 1000);
  if (key) await page.keyboard.up(key);
  const s = await page.evaluate(() => ({ ...kmrMeter.take(), playing: kmrAudio.engine.stats().playing }));
  all.push(s);
  console.log(`       ${what.padEnd(20)} ${JSON.stringify(s)}`);
}
const probes = await page.evaluate(async (ms) => {
  const { SoundProbes } = await import('./meter.js');
  const p = new SoundProbes();
  await p.start({
    least: { latencyHint: 'interactive', sampleRate: 44100 }, leastOwnRate: { latencyHint: 'interactive' },
    balanced: { latencyHint: 'balanced', sampleRate: 44100 }, more: { latencyHint: 0.05, sampleRate: 44100 }, playback: { latencyHint: 'playback', sampleRate: 44100 },
  });
  await new Promise((ok) => setTimeout(ok, ms));
  return p.stop();
}, seconds * 1000);
for (const [k, v] of Object.entries(probes)) console.log(`       ${k.padEnd(20)} ${JSON.stringify(v)}`);
const total = await page.evaluate(() => kmrAudio.engine.stats());
console.log(`       ${JSON.stringify(total)}`);
check('the sound plays', all.every((s) => s.state === 'running' && s.peak > 0));
check('nothing is cut off at full scale', all.every((s) => s.clipped === 0), all.map((s) => s.clipped).join(', '));
check('no errors', !log.some((l) => /PAGE ERROR|crash/i.test(l)), log.filter((l) => /PAGE ERROR|crash/i.test(l)).slice(0, 3).join(' | '));
await browser.close();
server.stop();
process.exit(failures ? 1 : 0);
