// T7 item c, the end of the mix (web/shell/audio.ts): what is below four fifths of full scale passes
// unchanged, and what adds up to more than the device takes comes out within it.
//
// Usage: limiter.mjs [chromium] [firefox]
import { LAUNCH, engines, serve } from './lib.mjs';

const names = process.argv.slice(2);
const server = await serve();
let failures = 0;
for (const name of names.length ? names : ['chromium', 'firefox']) {
  const browser = await engines[name].launch(LAUNCH[name]);
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8080/manifest.json'); // any page of the site: this does not need the game
  const r = await page.evaluate(async () => {
    const { AudioEngine } = await import('/audio.js');
    const RATE = 44100, N = RATE * 2;
    const through = async (loudness) => {
      const ctx = new OfflineAudioContext(2, N, RATE);
      const engine = new AudioEngine();
      engine.attach(ctx);
      const b = ctx.createBuffer(2, N, RATE);
      for (const c of [0, 1]) {
        const x = b.getChannelData(c);
        for (let i = 0; i < N; i++) x[i] = loudness * (0.6 * Math.sin(i * 0.0627) + 0.4 * Math.sin(i * 0.3 + c));
      }
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(engine.input);
      s.start();
      const out = await ctx.startRendering();
      return { x: b.getChannelData(1), y: out.getChannelData(1) };
    };
    const quiet = await through(0.7);
    // The delay at which both agree best, and how far apart they are then
    let best = { delay: 0, off: Infinity };
    for (let d = 0; d < 512; d++) {
      let off = 0;
      for (let i = RATE; i < RATE + 4000; i++) off = Math.max(off, Math.abs(quiet.y[i + d] - quiet.x[i]));
      if (off < best.off) best = { delay: d, off };
    }
    const loud = await through(2);
    const peak = (from, to) => loud.y.subarray(from, to).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    return { best, first: peak(0, 4410), then: peak(RATE, N) };
  });
  const line = `${(r.best.delay / 44.1).toFixed(1)} ms later, unlike by ${r.best.off.toFixed(6)}; twice as loud as the device takes: at most ${Math.max(r.first, r.then).toFixed(3)}`;
  const ok = r.best.off < 0.00001 && Math.max(r.first, r.then) <= 1;
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${name} ${browser.version()}: ${line}`);
  await browser.close();
}
server.stop();
process.exit(failures ? 1 : 0);
