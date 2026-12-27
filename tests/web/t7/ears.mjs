// What a browser gives to the sound device, recorded and looked through (follow.mjs), with what the page
// did meanwhile beside it: which tracks it was told to play and when, how far ahead the music was, when the
// page's thread stood still, and how often the browser itself says the device got nothing.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { getPriority, setPriority } from 'node:os';
import { OUT, load, sleep } from './lib.mjs';
import { judge, told } from './follow.mjs';

// To look through a recording takes a processor a while. With this folder it is kept there instead, and
//   tools/web.sh t7 ears <out> <name>
// does that later, when no other run waits for the machine
const KEPT = '/with/heard';

/** For the browser that is to be heard, and for those that are not. */
export const ALOUD = { ignoreDefaultArgs: ['--mute-audio'] };
export const SILENT = { env: { ...process.env, PULSE_SERVER: '/nowhere' } };

// In the page, before its own code
const NOTES = () => {
  const n = globalThis.soundNotes = { music: [], stalls: [], seconds: [] };
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (now - last > 120) n.stalls.push([Date.now(), Math.round(now - last)]);
    last = now;
  }, 20);
  const wait = setInterval(() => {
    const k = globalThis.kmrAudio;
    if (!k) return;
    clearInterval(wait);
    const apply = k.music.apply.bind(k.music);
    k.music.apply = (op) => { n.music.push([Date.now(), op.op, op.path ?? op.stream, op.gain, op.ms]); apply(op); };
    setInterval(() => {
      const ctx = k.engine.ctx;
      if (!ctx) return;
      const s = ctx.playbackStats ?? ctx.playoutStats;
      const ahead = [...(k.music.streams?.values() ?? [])].filter((x) => x.state === 'playing').map((x) => +(x.next - ctx.currentTime).toFixed(2));
      n.seconds.push([Date.now(), +ctx.currentTime.toFixed(3), ctx.state, s ? [s.underrunEvents ?? s.fallbackFramesEvents, s.underrunDuration ?? s.fallbackFramesDuration] : null, ahead, k.engine.stats().playing]);
    }, 1000);
  }, 20);
};

/** How much of the whole machine's processors nobody has used so far, and all there was of them. */
function spare() {
  const [user, nice, system, idle, wait, ...more] = readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
  return [idle + wait, user + nice + system + idle + wait + more.reduce((a, b) => a + b, 0)];
}

/** Processor seconds so far, by the part of the browsers that used them. */
function threads() {
  const out = {};
  for (const l of execFileSync('ps', ['-eLo', 'pid,lwp,cputimes,comm,args', '--no-headers']).toString().split('\n')) {
    const [pid, lwp, cpu, name, ...args] = l.trim().split(/\s+/);
    if (!pid) continue;
    const all = args.join(' '), kind = /--type=([\w-]+)/.exec(all)?.[1], sub = /--utility-sub-type=(\w+)/.exec(all)?.[1];
    out[`${sub ?? kind ?? name} ${pid}/${name}/${lwp}`] = +cpu;
  }
  return out;
}

/**
 * On a computer the sound server goes before everything else (real time), which a container is not allowed. A browser
 * that draws without a graphics card keeps all the processors of a container busy. So the browsers stand behind the
 * server here, thread by thread. That alone was not enough: with a quota on the container's processors the server
 * still came late by one of its turns, 21 ms, three or four times in 16 minutes; without the quota never (T8.md 8).
 */
function behind() {
  for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n))) try {
    if (!/chrom|headless|firefox|web content|isolated|gpu|webkit/i.test(readFileSync(`/proc/${pid}/comm`, 'utf8') + readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0])) continue;
    for (const thread of readdirSync(`/proc/${pid}/task`)) if (getPriority(+thread) < 15) setPriority(+thread, 15);
  } catch { /* gone meanwhile */ }
}

export class Ears {
  constructor(rate, name = 'sound') {
    this.rate = rate;
    this.later = existsSync(KEPT);
    this.file = this.later ? `${KEPT}/${name}.s16` : '/tmp/heard.s16'; // outside of the container
    spawnSync('pulseaudio', ['--start', '--exit-idle-time=-1', '-n', '--load=module-native-protocol-unix', `--load=module-null-sink sink_name=kmr rate=${rate} channels=2`], { stdio: 'ignore' });
    setInterval(behind, 5000).unref();
  }
  notes = NOTES;
  async start() {
    const out = createWriteStream(this.file);
    this.recorder = spawn('parec', ['--device=kmr.monitor', '--format=s16le', `--rate=${this.rate}`, '--channels=2', '--latency-msec=50'], { stdio: ['ignore', 'pipe', 'ignore'] });
    this.recorder.stdout.once('data', () => { this.from = Date.now() - 50; });
    this.recorder.stdout.pipe(out);
    this.closed = new Promise((ok) => out.on('close', ok));
    for (let i = 0; i < 100 && !this.from; i++) await sleep(50);
    if (!this.from) throw new Error('nothing is recorded');
    this.loadFrom = await load();
    this.before = [Date.now(), threads(), spare()];
  }
  /** Ends the recording. `evaluate`: in the page that was heard. */
  async stop(evaluate) {
    this.said = await evaluate(() => soundNotes);
    const now = threads(), seconds = (Date.now() - this.before[0]) / 1000;
    this.busy = Object.entries(now).map(([k, v]) => [k, (v - (this.before[1][k] ?? 0)) / seconds]).filter(([, v]) => v > 0.03).sort((a, b) => b[1] - a[1]);
    const parts = {};
    for (const [k, v] of Object.entries(now)) { const p = k.split(' ')[0]; parts[p] = (parts[p] ?? 0) + (v - (this.before[1][k] ?? 0)) / seconds; }
    this.parts = Object.entries(parts).filter(([, v]) => v > 0.01).sort((a, b) => b[1] - a[1]);
    this.recorder.kill();
    await this.closed;
    const [idle, all] = spare(), [idle0, all0] = this.before[2];
    this.idle = Math.round((idle - idle0) / (all - all0) * 100);
    this.loadTo = await load();
    const { rate, from, said, busy, parts: used, idle: spared, loadFrom, loadTo } = this;
    if (this.later) await writeFile(this.file.replace('.s16', '.json'), JSON.stringify({ rate, from, said, busy, parts: used, idle: spared, loadFrom, loadTo }));
  }
  /** What is wrong in it. The browsers are better gone by now: it takes a processor a while. */
  async judge(name) {
    const { packs, lazy } = JSON.parse(await readFile('/w/site/manifest.json', 'utf8'));
    const files = new Map([...lazy, ...packs.flatMap((p) => p.files)].map((f) => [f.path, f.sha256]));
    const at = (t) => (t - this.from) / 1000;
    const tracks = this.said.music.filter(([, op, path]) => op === 'musicPlay' && files.has(String(path).replace(/^\/kmr\//, '')))
      .map(([t, , path]) => ({ at: at(t), path, file: `/w/site/assets/${files.get(path.replace(/^\/kmr\//, ''))}` }))
      .filter((t, i, all) => (all[i + 1]?.at ?? 1) > 0);
    const j = await judge(this.file, this.rate, tracks);
    const inside = this.said.stalls.map(([t, ms]) => ({ at: at(t) - ms / 1000, ms })).filter((s) => s.at > 0);
    const long = inside.filter((s) => s.ms > 500);
    const all = this.said.seconds.filter(([t]) => at(t) > 0);
    const under = all.at(-1)?.[3], first = all[0]?.[3];
    const low = all.filter(([, , , , ahead]) => ahead.length && Math.min(...ahead) < 0.3);
    console.log(`       ${name}: load ${this.loadFrom} to ${this.loadTo}; ${this.idle ?? '?'} % of the machine idle; device at ${this.rate} Hz`);
    for (const l of told(j)) console.log(`       ${l}`);
    console.log(`       the browser says: ${under ? `${under[0] - first[0]} times nothing for the device, ${(under[1] - first[1]).toFixed(3)} s` : 'nothing'}; the sound's clock ${((all.at(-1)?.[1] ?? 0) - (all[0]?.[1] ?? 0)).toFixed(1)} s in ${(((all.at(-1)?.[0] ?? 0) - (all[0]?.[0] ?? 0)) / 1000).toFixed(1)} s`);
    // The sound's clock against the page's: where it stood still, the device took nothing
    const stood = all.slice(1).map((s, i) => ({ at: at(all[i][0]), ms: Math.round(s[0] - all[i][0] - (s[1] - all[i][1]) * 1000) })).filter((s) => s.ms > 150);
    if (stood.length) console.log(`       the sound's clock stood still at ${stood.slice(0, 20).map((s) => `${s.at.toFixed(0)} s (${s.ms} ms)`).join(', ')}`);
    console.log(`       the page's thread stood still ${inside.length} times for more than 0.12 s, longest ${Math.max(0, ...inside.map((s) => s.ms))} ms${long.length ? `: ${long.slice(0, 20).map((s) => `${s.at.toFixed(1)} s (${s.ms} ms)`).join(', ')}` : ''}; less than 0.3 s of music ready in ${low.length} of ${all.length} seconds`);
    if (this.parts) console.log(`       processors in all: ${this.parts.map(([k, v]) => `${k} ${(v * 100).toFixed(0)} %`).join(', ')}`);
    console.log(`       processors in use: ${this.busy.slice(0, 14).map(([k, v]) => `${k.replace(/ \d+\/|\/\d+$/g, ' ').trim()} ${(v * 100).toFixed(0)} %`).join(', ')}`);
    console.log(`       music: ${this.said.music.filter(([, op]) => op !== 'musicGain').slice(0, 30).map(([t, op, what, gain, ms]) => `${at(t).toFixed(1)} ${op.slice(5)} ${String(what).split('/').at(-1)}${ms ? ` to ${gain} in ${ms} ms` : ''}`).join('; ')}`);
    await writeFile(`${OUT}/sound-${name}.json`, JSON.stringify({ load: [this.loadFrom, this.loadTo], rate: this.rate, from: this.from, ...j, said: this.said }));
    await this.keep([...j.breaks, ...j.holes].sort((a, b) => b.ms - a.ms).slice(0, 3), name);
    if (!this.later) await rm(this.file, { force: true });
    return j;
  }
  /** Ten seconds around the worst places, to listen to. */
  async keep(places, name) {
    for (const [i, p] of places.entries()) {
      const from = Math.max(0, Math.floor((p.at - 4) * this.rate) * 4);
      const parts = [];
      for await (const d of createReadStream(this.file, { start: from, end: from + 10 * this.rate * 4 - 1 })) parts.push(d);
      const bytes = Buffer.concat(parts), h = Buffer.alloc(44);
      h.write('RIFF', 0); h.writeUInt32LE(36 + bytes.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
      h.writeUInt32LE(this.rate, 24); h.writeUInt32LE(this.rate * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(bytes.length, 40);
      await writeFile(`${OUT}/sound-${name}-${i + 1}-at-${p.at.toFixed(0)}s.wav`, Buffer.concat([h, bytes]));
    }
  }
}

/** The page's thread stands still for these times, one after the other, `every` ms. */
export const STALLS = ({ times, every }) => {
  let i = 0;
  globalThis.stalling = setInterval(() => { const t = performance.now(), ms = times[i++ % times.length]; while (performance.now() - t < ms); }, every);
};

if (process.argv[1]?.endsWith('ears.mjs')) {
  const name = process.argv[2], file = `${KEPT}/${name}.s16`;
  await mkdir(OUT, { recursive: true });
  const it = Object.assign(Object.create(Ears.prototype), JSON.parse(await readFile(file.replace('.s16', '.json'), 'utf8')), { file, later: true });
  const { holes, breaks } = await it.judge(name);
  process.exit(holes.length + breaks.length ? 1 : 0);
}
