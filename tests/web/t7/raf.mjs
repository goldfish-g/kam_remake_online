// When should the worker ask for its next animation frame: before or after the frame's work (T7
// item f)? A worker that works 4 ms on a frame, and 25 ms on one every tenth of a second, as a long
// game's tick makes it; the work is counted by the clock, so the machine's load matters little.
//
// Usage: raf.mjs [browser ...]
import { createServer } from 'node:http';
import { LAUNCH, engines, load } from './lib.mjs';

const worker = `onmessage = (e) => {
  const { first, canvas } = e.data;
  const gl = canvas.getContext('webgl2');
  const spin = (ms) => { const t = performance.now(); while (performance.now() - t < ms); };
  const from = performance.now();
  let frames = 0, tick = from, last = 0, worst = 0;
  const frame = () => {
    if (first) requestAnimationFrame(frame);
    const now = performance.now();
    if (last) worst = Math.max(worst, now - last);
    last = now;
    frames++;
    const due = now - tick >= 100;
    if (due) tick += 100;
    gl.clearColor(frames % 2, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    spin(due ? 25 : 4);
    if (now - from > 5000) { postMessage({ fps: +(frames * 1000 / (now - from)).toFixed(1), worst: Math.round(worst) }); close(); return; }
    if (!first) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};`;
createServer((q, r) => r.writeHead(200, { 'content-type': q.url === '/w.js' ? 'text/javascript' : 'text/html' }).end(q.url === '/w.js' ? worker : '<body>')).listen(8081);
for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox']) {
  const browser = await engines[name].launch(LAUNCH[name]);
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8081/');
  const out = { before: [], after: [] };
  for (let round = 0; round < 3; round++)
    for (const first of [true, false])
      out[first ? 'before' : 'after'].push(await page.evaluate((first) => new Promise((ok) => {
        const c = document.body.appendChild(document.createElement('canvas'));
        const canvas = c.transferControlToOffscreen();
        const w = new Worker('w.js');
        w.onmessage = (e) => { c.remove(); ok(e.data); };
        w.postMessage({ first, canvas }, [canvas]);
      }), first));
  for (const [when, r] of Object.entries(out)) console.log(`${name}: asked for ${when} the work: ${r.map((x) => `${x.fps} fps (longest ${x.worst} ms)`).join(', ')}`);
  await browser.close();
}
console.log(`load ${await load()}`);
process.exit(0);
