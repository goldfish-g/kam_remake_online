// The page's sound alone, without the game: its engine and its music player play a track of the game's and
// a battle's worth of sounds, recorded and looked through (ears.mjs), while the page's thread is given a
// hard time. Light enough for a busy machine.
//
//   tools/web.sh t7 engine <out> [case,...] [seconds] [chromium|firefox] [device's rate]
import { spawn, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { ALOUD, Ears, STALLS } from './ears.mjs';
import { engines, serve, sleep } from './lib.mjs';

const CASES = {
  quiet: {},
  short: { times: [60, 120, 30, 200, 90], every: 300 },
  stalls: { times: [500, 1500, 2700, 4500], every: 7000 },
  // What the game does: pauses, long ones and for a few milliseconds, another track now and then, short films
  // over the music. With the page's thread standing still at any moment of it, and a decoder that answers late
  pauses: { times: [300, 90, 1200, 40], every: 1900, pauses: true },
  films: { times: [300, 2600], every: 4700, films: true },
  late: { times: [300, 90, 1200, 40], every: 1900, pauses: true, late: 3000 },
  // ... without the battle, so that a pause is silent in the recording
  bare: { times: [300, 90, 1200, 40], every: 1900, pauses: true, late: 3000, bare: true },
  // Not the page's doing: the computer's sound system stands still, and the processors have too much to do
  device: { deaf: [1000, 3000, 6000] },
  crowded: { crowd: 24 },
  // The browser's own processes get no processor: the page's, and the one that hands the sound on
  page: { frozen: 'type=renderer', for: [40, 40, 40, 400, 1000, 3000] },
  service: { frozen: 'audio.mojom', for: [40, 40, 40, 400, 1000, 3000] },
};
const [cases = Object.keys(CASES).join(','), seconds = '40', name = 'chromium', rate = '48000'] = process.argv.slice(2);
const { lazy, packs } = JSON.parse(await readFile('/w/site/manifest.json', 'utf8'));
const tracks = [...lazy, ...packs.flatMap((p) => p.files)].filter((f) => /^Music\/.*\.mp2$/.test(f.path)).slice(3, 5);
// In the page: every piece of music it starts, with its place in the track, by the sound's clock
const STARTS = () => {
  const all = globalThis.starts = [], where = new WeakMap(), P = AudioContext.prototype;
  let track = 0, place = 0;
  globalThis.newTrack = () => { track++; place = 0; };
  const { createBuffer, createBufferSource } = BaseAudioContext.prototype;
  P.createBuffer = function (sides, ...more) {
    const b = createBuffer.call(this, sides, ...more);
    if (sides === 2) { where.set(b, [track, place]); place += b.duration; }
    return b;
  };
  P.createBufferSource = function () {
    const n = createBufferSource.call(this), { start, stop } = n;
    let mine;
    n.start = (at = 0, offset = 0) => {
      const w = where.get(n.buffer);
      if (w) all.push(mine = { track: w[0], from: w[1] + offset, at: Math.max(at, this.currentTime), end: Math.max(at, this.currentTime) + n.buffer.duration - offset });
      start.call(n, at, offset);
    };
    n.stop = (at = 0) => { if (mine) mine.end = Math.min(mine.end, Math.max(at, this.currentTime)); stop.call(n, at); };
    return n;
  };
};
/** How much of a track was started twice, or beside another piece, in seconds. */
function doubled(all) {
  let again = 0, both = 0;
  const heard = all.filter((x) => x.end > x.at), until = (x) => x.from + x.end - x.at;
  for (const [i, x] of heard.entries()) for (const b of heard.slice(0, i)) {
    if (x.track === b.track) again += Math.max(0, Math.min(until(x), until(b)) - Math.max(x.from, b.from) - 0.045);
    both += Math.max(0, Math.min(x.end, b.end) - Math.max(x.at, b.at) - 0.045);
  }
  return `${heard.length} pieces of music were started; twice: ${again.toFixed(2)} s, two at once: ${both.toFixed(2)} s`;
}
const film = [...lazy, ...packs.flatMap((p) => p.files)].find((f) => /Logo\.webm$/.test(f.path));
const server = await serve();
for (const what of cases.split(',')) {
  const ears = new Ears(+rate, what);
  const browser = await engines[name].launch({ ...(name === 'chromium' ? { ...ALOUD, args: ['--autoplay-policy=no-user-gesture-required'] } : { headless: true, firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 } }) });
  const page = await browser.newPage();
  page.on('console', (m) => console.log(`       page: ${m.text().slice(0, 300)}`));
  page.on('pageerror', (e) => console.log(`FAILS the page: ${e.message}`));
  await page.addInitScript(ears.notes);
  await page.addInitScript(STARTS);
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>sound</title>' }));
  await page.goto('http://127.0.0.1:8080/blank');
  await ears.start();
  if (CASES[what].late) await page.evaluate((most) => {
    globalThis.Worker = class extends Worker {
      free = 0;
      // In their order, as a worker takes them
      postMessage(m, ...more) { this.free = Math.max(this.free, performance.now() + Math.random() ** 2 * most); setTimeout(() => super.postMessage(m, ...more), this.free - performance.now()); }
    };
  }, CASES[what].late);
  await page.evaluate(async ({ tracks, bare }) => {
    const [{ AudioEngine }, { MusicPlayer }] = await Promise.all([import('/audio.js'), import('/music.js')]);
    const engine = new AudioEngine();
    let n = 0;
    const next = (stream) => {
      const t = tracks[n++ % tracks.length];
      newTrack();
      music.apply({ op: 'musicPlay', stream, path: `/kmr/${t.path}`, gain: 0.5, url: `/assets/${t.sha256}` });
    };
    const music = new MusicPlayer(() => engine.ctx, next, () => engine.input);
    globalThis.kmrAudio = { engine, music };
    globalThis.nextTrack = () => next(1);
    engine.start();
    // Short sounds from all sides, as in a battle: a noise that dies away
    for (let id = 1; id <= 8; id++) {
      const data = new Uint8Array(4000 + id * 900);
      for (let i = 0; i < data.length; i++) data[i] = 128 + 90 * (Math.random() - 0.5) * Math.exp(-i / 1500);
      engine.apply({ op: 'buffer', id, format: 0x1100, freq: 11025, data });
    }
    setTimeout(() => next(1), 300);
    let source = 0;
    if (!bare) setInterval(() => engine.apply({
      op: 'play', source: 1 + (source++ % 30), buffer: 1 + (source % 8), gain: 0.3, x: Math.random() * 40 - 20, y: 0, z: 5,
      ref: 8, max: 32, rolloff: 1, loop: false, relative: false, sent: performance.timeOrigin + performance.now(),
    }), 45);
  }, { tracks, bare: !!CASES[what].bare });
  if (CASES[what].times) await page.evaluate(STALLS, CASES[what]);
  if (CASES[what].films) await page.evaluate((src) => {
    // As film.ts does it, over the picture; the sound goes to the device by itself
    setInterval(() => {
      const v = document.createElement('video');
      v.src = src;
      document.body.append(v);
      v.play().catch((e) => console.log(`FAILS no film: ${e}`));
      setTimeout(() => { v.pause(); v.remove(); v.removeAttribute('src'); v.load(); }, 3000);
    }, 6000);
  }, `/assets/${film.sha256}`);
  if (CASES[what].pauses) await page.evaluate(() => {
    const { music } = kmrAudio, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    (async () => {
      for (;;) {
        await wait(Math.random() < 0.4 ? Math.random() * 60 : 500 + Math.random() * 3000);
        music.apply({ op: 'musicPause', stream: 1 });
        await wait(Math.random() < 0.6 ? Math.random() * 60 : Math.random() * 2000);
        if (Math.random() < 0.06) globalThis.nextTrack();
        else music.apply({ op: 'musicResume', stream: 1 });
      }
    })();
  });
  const crowd = Array.from({ length: CASES[what].crowd ?? 0 }, () => spawn('sh', ['-c', 'while :; do :; done'], { stdio: 'ignore' }));
  const until = Date.now() + seconds * 1000;
  for (const ms of CASES[what].deaf ?? []) {
    await sleep(6000);
    spawnSync('pkill', ['-STOP', 'pulseaudio']);
    await sleep(ms);
    spawnSync('pkill', ['-CONT', 'pulseaudio']);
  }
  for (const ms of CASES[what].for ?? []) {
    await sleep(3500);
    const out = spawnSync('pkill', ['-STOP', '-f', CASES[what].frozen]);
    console.log(`       ${((Date.now() - ears.from) / 1000).toFixed(1)} s: ${CASES[what].frozen} stands still for ${ms} ms (${out.status})`);
    await sleep(ms);
    spawnSync('pkill', ['-CONT', '-f', CASES[what].frozen]);
  }
  await sleep(Math.max(0, until - Date.now()));
  for (const c of crowd) c.kill('SIGKILL');
  await ears.stop((f) => page.evaluate(f));
  const counts = await page.evaluate(() => [kmrAudio.engine.stats(), kmrAudio.engine.ctx.sampleRate, kmrAudio.engine.ctx.baseLatency, kmrAudio.engine.ctx.outputLatency]);
  console.log(`       ${doubled(await page.evaluate(() => starts))}`);
  await browser.close();
  console.log(`== ${what}: ${name}, context ${JSON.stringify(counts)}`);
  if (!ears.later) await ears.judge(what);
}
await server.stop();
process.exit(0);
