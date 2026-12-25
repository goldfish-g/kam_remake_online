// How a worker best hands large vertex data to WebGL2 (T7 item f): the view of a whole large map sends
// several megabytes a frame, on which Firefox spent four tenths of its drawing time. The same bytes
// are sent whole, and in pieces of several sizes, from a WebAssembly memory as the game does.
//
// Usage: upload.mjs [megabytes a frame] [browser ...]
import { LAUNCH, engines, load, serve } from './lib.mjs';

const [mb = '6', ...names] = process.argv.slice(2);
const server = await serve();

function inWorker() {
  self.onmessage = async (e) => {
    const size = e.data * 1048576;
    const gl = new OffscreenCanvas(256, 256).getContext('webgl2');
    const memory = new WebAssembly.Memory({ initial: size / 65536 + 1 });
    const data = new Uint8Array(memory.buffer, 0, size);
    const pieces = (n) => () => {
      gl.bufferData(gl.ARRAY_BUFFER, size, gl.STREAM_DRAW);
      for (let at = 0; at < size; at += n) gl.bufferSubData(gl.ARRAY_BUFFER, at, data, at, Math.min(n, size - at));
    };
    const ways = { whole: () => gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW) };
    for (const kb of [2048, 1024, 512, 256, 128, 64, 32]) ways[`${kb} KB`] = pieces(kb * 1024);
    const times = Object.fromEntries(Object.keys(ways).map((k) => [k, []]));
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const frame = () => new Promise((ok) => requestAnimationFrame(ok));
    for (let round = 0; round < 40; round++) for (const [name, way] of Object.entries(ways)) {
      await frame();
      data.fill(round); // the game writes all of it anew
      const from = performance.now();
      way();
      times[name].push(performance.now() - from);
    }
    self.postMessage(Object.fromEntries(Object.entries(times).map(([k, t]) => [k, t.slice(5).sort((a, b) => a - b)[17]])));
  };
}

for (const name of names.length ? names : ['chromium', 'firefox']) {
  const browser = await engines[name].launch(LAUNCH[name]);
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8080/keys.js');
  const r = await page.evaluate(({ code, mb }) => new Promise((ok, no) => {
    const w = new Worker(URL.createObjectURL(new Blob([`(${code})()`], { type: 'text/javascript' })));
    w.onmessage = (e) => ok(e.data);
    w.onerror = (e) => no(new Error(e.message));
    w.postMessage(mb);
  }), { code: inWorker.toString(), mb: Number(mb) });
  await browser.close();
  console.log(`${name}, ${mb} MB a frame, median ms: ${Object.entries(r).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')}; load ${await load()}`);
}
server.stop();
