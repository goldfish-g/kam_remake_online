// The seams between the pieces in which the music is played (web/shell/music.ts), mixed by the browser without a
// device: the pieces as the player starts them, against the same track in one piece. For a device of another
// rate than the track's, and of the same.
//
//   tools/web.sh t7 seams <out> [chromium|firefox]
import { readFile } from 'node:fs/promises';
import { engines, serve } from './lib.mjs';

const [name = 'chromium'] = process.argv.slice(2);
const PIECES = 18, QUIET = -90; // dB
const { lazy, packs } = JSON.parse(await readFile('/w/site/manifest.json', 'utf8'));
const track = [...lazy, ...packs.flatMap((p) => p.files)].filter((f) => /^Music\/.*\.mp2$/.test(f.path))[3];
const server = await serve();
const browser = await engines[name].launch({ headless: true, ...(name === 'firefox' ? { firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 } } : { args: ['--autoplay-policy=no-user-gesture-required'] }) });
const page = await browser.newPage();
await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto('http://127.0.0.1:8080/blank');
let failures = 0;
for (const rate of [48000, 44100]) {
  const r = await page.evaluate(async ({ url, rate, PIECES }) => {
    const [{ MusicPlayer }, { Mp2Decoder }] = await Promise.all([import('/music.js'), import('/mp2.js')]);
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    // The player makes its pieces for a clock of ours, which stands still
    const started = [], parts = new OfflineAudioContext(2, rate * 20, rate), first = parts.createBufferSource;
    const player = new MusicPlayer(() => parts, () => {});
    parts.createBufferSource = function () {
      const node = first.call(this), { start } = node;
      node.start = (...at) => { started.push(at); start.apply(node, at); };
      return node;
    };
    player.apply({ op: 'musicPlay', stream: 1, path: '/kmr/Music/x.mp2', gain: 1, data: bytes });
    for (let i = 0; i < 200 && started.length < PIECES; i++) await new Promise((done) => setTimeout(done, 100));
    if (started.length < PIECES) return { started: started.length };
    const decoder = new Mp2Decoder(bytes), whole = new Float32Array(1152 * 38 * PIECES), l = new Float32Array(1152), side = new Float32Array(1152);
    for (let at = 0; at < whole.length; at += 1152) { decoder.next(l, side); whole.set(l, at); }
    const one = new OfflineAudioContext(2, rate * 20, rate), node = one.createBufferSource();
    const track = one.createBuffer(1, whole.length, decoder.sampleRate);
    track.copyToChannel(whole, 0);
    node.buffer = track;
    node.connect(one.destination);
    // One sample into the first piece, where the track begins
    node.start(started[0][0] + 1 / decoder.sampleRate);
    parts.createBufferSource = first;
    const [a, b] = (await Promise.all([parts.startRendering(), one.startRendering()])).map((x) => x.getChannelData(0));
    const dB = (x) => +(20 * Math.log10(x + 1e-12)).toFixed(1);
    let sound = 0, seams = 0, rest = 0;
    const at = started.slice(1, PIECES).map(([t]) => Math.round(t * rate));
    for (let i = Math.round((started[0][0] + 0.1) * rate); i < (started[PIECES - 1][0] + 0.5) * rate; i++) {
      const e = Math.abs(a[i] - b[i]);
      sound = Math.max(sound, Math.abs(b[i]));
      if (at.some((x) => Math.abs(i - x) < 100)) seams = Math.max(seams, e); else rest = Math.max(rest, e);
    }
    return { started: started.length, sound: dB(sound), seams: dB(seams), rest: dB(rest) };
  }, { url: `/assets/${track.sha256}`, rate, PIECES }).catch((e) => ({ error: e.message }));
  const good = r.seams < QUIET && r.rest < QUIET;
  if (!good) failures++;
  console.log(`${good ? 'ok   ' : 'FAILS'} ${name}, device at ${rate} Hz: ${JSON.stringify(r)}`);
}
await browser.close();
await server.stop();
process.exit(failures ? 1 : 0);
