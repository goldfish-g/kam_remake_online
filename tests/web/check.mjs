// Opens the game's site headless in Chromium, Firefox and WebKit through Playwright (work package
// P5.9, first part): serves the site, loads the page, waits until the game has started or failed,
// lets it run a few seconds more, and keeps a screenshot, the page's title and its console output.
// WebKit stands in for Safari (same engine). Run by tools/web.sh check, inside kmr-browsers.
//
// Usage: node check.mjs <site dir> <out dir> [--flow <file.json>] [chromium|firefox|webkit ...]
//
// A flow is a list of steps run after the game has started, each one of:
//   {"click": [x, y], "button": "right"}, {"move": [x, y]}, {"drag": [x0, y0, x1, y1], "button": "middle"} (default
//   left), {"key": "ArrowDown", "hold": ms}, {"press": "Control+A"}, {"type": "text"},
//   {"synthkey": {"key": "é", "code": "Digit2"}} (a synthetic key-down and key-up, for characters
//   Playwright can only insert as text),
//   {"tap": [x, y]} (a touch),
//   {"gesture": [[x0, y0, x1, y1], ...], "steps": n, "ms": t} (fingers that touch down together,
//   move in n steps over t ms and lift: a pan, a pinch or, unmoved, a long press; synthetic touch
//   pointer events, as Playwright only taps),
//   {"wait": ms}, {"shot": "name"} (a screenshot <browser>-<name>.png),
//   {"reload": true} (reloads the page in the same profile and waits for the game to start again),
//   {"eval": "!!document.fullscreenElement"} (logs the expression's value in the page),
//   {"button": "Yes"} (clicks a button of the page's own by its label, as a question's answer),
//   {"run": "name", "arg": value} (evaluates tests/web/flows/<name>.js, one function, with arg).
// A flow may also be an object {"viewport": [width, height], "mobile": true, "trace": true,
// "probes": ["lazy"], "timezone": "Europe/Berlin", "steps": [...]}: a phone-sized page with
// touch; trace logs the input the page sends the game and what the page does for it; probes test
// what the browser offers, even where the game cannot start: "lazy" (see below), or a page script
// as {"run"} takes it, such as "ogg-probe"; timezone sets the
// browser's. The browser's own dialogs (the leave-page question) are logged and accepted.
// "record": true keeps what the browser played as <browser>.wav, and logs what is heard in it
// (listen.mjs): "tones": [700, 900] (pitches in Hz: when each sounds, how loud left and right)
// and "voices": "speech.eng/axeman/" (a pattern of paths: which of those files is heard, a unit's
// voice or a map's OGG sound).
// Without a flow, one screenshot <browser>.png a few seconds after the start.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, access, stat } from 'node:fs/promises';
import { join, extname, resolve, sep, dirname } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chromium, firefox, webkit } from 'playwright';
import { fromS16, heard, toWav, voices } from './listen.mjs';

const root = resolve(process.argv[2] ?? '/w/site');
const outDir = resolve(process.argv[3] ?? '/out');
let wanted = process.argv.slice(4);
let flow = null;
let flowFile = '';
const flowAt = wanted.indexOf('--flow');
if (flowAt >= 0) {
  flowFile = wanted[flowAt + 1];
  flow = JSON.parse(await readFile(flowFile, 'utf8'));
  if (Array.isArray(flow)) flow = { steps: flow };
  wanted = wanted.filter((_, i) => i !== flowAt && i !== flowAt + 1);
}
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.tar': 'application/x-tar',
};
const exists = (p) => access(p).then(() => true, () => false);

// Static files, much as tests/bench/web/server.ts serves them: a .gz copy beside a file is sent to a
// browser that takes gzip, and every file is revalidated (ETag, 304). Each answer goes into the
// current browser's log, so a run shows what a visit transferred
let serverLog = [];
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const file = resolve(join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end();
    const gzip = (req.headers['accept-encoding'] ?? '').includes('gzip') && await exists(file + '.gz');
    const sent = gzip ? file + '.gz' : file;
    const info = await stat(sent);
    const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}${gzip ? '-gz' : ''}"`;
    const headers = { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', etag, vary: 'accept-encoding' };
    if (gzip) headers['content-encoding'] = 'gzip';
    if (req.headers['if-none-match'] === etag) {
      serverLog.push(`served 304 ${url.pathname}`);
      return res.writeHead(304, headers).end();
    }
    const body = await readFile(sent);
    serverLog.push(`served 200 ${url.pathname} ${body.length} bytes`);
    res.writeHead(200, headers).end(body);
  } catch (e) {
    // A request the browser abandoned midway has its headers sent already
    if (res.headersSent) res.destroy();
    else res.writeHead(e.code === 'ENOENT' ? 404 : 500).end();
  }
});
await new Promise((ok) => server.listen(8080, '127.0.0.1', ok));
await mkdir(outDir, { recursive: true });

const engines = { chromium, firefox, webkit };
const launchOptions = {
  // Software WebGL: SwiftShader in Chromium; Firefox has WebGL only with a window, which Xvfb
  // gives it (tools/web.sh runs this under xvfb-run), through Mesa. Playwright's WebKit offers no
  // WebGL in a worker in any mode (Safari does from version 17), so the game does not start there
  chromium: {
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
    ignoreDefaultArgs: ['--mute-audio'],
  },
  firefox: { headless: false },
  webkit: { headless: false },
};

// A sound server whose device is silent: browsers play into it as into a real one. Without it
// Firefox's audio context never starts
const RATE = 44100;
const soundServer = spawnSync('pulseaudio', ['--start', '--exit-idle-time=-1', '-n', '--load=module-native-protocol-unix',
  `--load=module-null-sink sink_name=kmr rate=${RATE} channels=2`]).status === 0;
if (!soundServer) console.log('no sound server: browsers play into nothing, and nothing is recorded');

let failures = 0;
// The site's on-demand sounds of a pattern of paths, as mono WAV files: an OGG as the browser
// decodes it, its channels mixed as listen.mjs mixes the recording's
async function soundFiles(page, wantedPaths) {
  const pattern = new RegExp(wantedPaths, 'i');
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  return Promise.all(manifest.lazy.filter((f) => pattern.test(f.path)).map(async (f) => {
    if (!/\.ogg$/i.test(f.path)) return { path: f.path, bytes: await readFile(join(root, 'assets', f.sha256)) };
    const samples = await page.evaluate(async ({ url, rate }) => {
      const file = await (await fetch(url)).arrayBuffer();
      const b = await new OfflineAudioContext(1, 1, rate).decodeAudioData(file);
      const out = new Int16Array(b.length);
      for (let c = 0; c < b.numberOfChannels; c++) b.getChannelData(c).forEach((v, i) => { out[i] += (v * 32767) / b.numberOfChannels; });
      const url64 = await new Promise((ok) => {
        const r = new FileReader();
        r.onload = () => ok(r.result);
        r.readAsDataURL(new Blob([out]));
      });
      return url64.slice(url64.indexOf(',') + 1);
    }, { url: `assets/${f.sha256}`, rate: RATE });
    return { path: f.path, bytes: toWav(Buffer.from(samples, 'base64'), RATE, 1) };
  }));
}

for (const name of wanted.length ? wanted : Object.keys(engines)) {
  const log = [];
  const t0 = Date.now();
  const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  serverLog = { push: (line) => log.push(`${stamp()} ${line}`) };
  let browser;
  let outcome = 'unknown';
  // What plays from now on, as interleaved 16-bit stereo; the device gives silence between sounds
  const recorded = [];
  let compared = []; // sound files to look for in the recording
  let recordedFrom = 0;
  const recorder = flow?.record && soundServer
    ? spawn('parec', ['--device=kmr.monitor', '--format=s16le', `--rate=${RATE}`, '--channels=2', '--latency-msec=20']) : undefined;
  recorder?.stdout.on('data', (d) => { recordedFrom ||= Date.now(); recorded.push(d); });
  try {
    browser = await engines[name].launch(launchOptions[name]);
    const [vw, vh] = flow?.viewport ?? [1024, 768];
    // Firefox takes no isMobile; touch works in all three
    const page = await browser.newPage({ viewport: { width: vw, height: vh }, hasTouch: !!flow?.mobile,
      ...(flow?.mobile && name !== 'firefox' ? { isMobile: true } : {}),
      ...(flow?.timezone ? { timezoneId: flow.timezone } : {}) });
    page.on('console', (m) => log.push(`${stamp()} console.${m.type()}: ${m.text()}`));
    page.on('pageerror', (e) => log.push(`${stamp()} page error: ${e.message}`));
    page.on('worker', (w) => w.on('console', (m) => log.push(`${stamp()} worker: ${m.text()}`)));
    // The browser's own dialogs, as the leave-page question: logged and accepted
    page.on('dialog', (d) => {
      log.push(`${stamp()} browser dialog: ${d.type()}`);
      d.accept().catch(() => {});
    });
    await page.goto(`http://127.0.0.1:8080/${flow?.trace ? '?trace' : ''}`);
    // Started: the status line is removed. Failed: a notice of kind 2 appears
    const startedOrFailed = () => page.waitForFunction(() => {
      if (!document.getElementById('status')) return 'started';
      const failed = document.querySelector('.notice-2');
      return failed ? `failed: ${failed.textContent}` : false;
    }, null, { timeout: 300000, polling: 500 }).then((h) => h.jsonValue(), (e) => `timeout: ${e.message.split('\n')[0]}`);
    outcome = String(await startedOrFailed());
    log.push(`${stamp()} ${outcome}; status: ${await page.evaluate(() => document.getElementById('status')?.textContent ?? '(gone)')}`);
    if (outcome === 'started') await page.waitForTimeout(flow ? 3000 : 8000);
    log.push(`${stamp()} title: ${await page.title()}`);
    // Probes test what the browser offers, whether or not the game started. "lazy" (trial T7
    // item e): a worker fetches an on-demand file synchronously, as the game's worker does
    if (flow?.probes?.includes('lazy')) {
      const probe = await page.evaluate(async () => {
        const manifest = await (await fetch('manifest.json')).json();
        const file = manifest.lazy.find((f) => f.path.toLowerCase().endsWith('.tiles')) ?? manifest.lazy[0];
        const source = `onmessage = (e) => {
          const t = performance.now();
          const x = new XMLHttpRequest();
          x.open('GET', e.data, false);
          x.responseType = 'arraybuffer';
          try { x.send(); } catch (err) { postMessage({ error: String(err) }); return; }
          postMessage({ status: x.status, size: x.response ? x.response.byteLength : -1, ms: Math.round(performance.now() - t) });
        }`;
        const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
        const result = await new Promise((done) => {
          worker.onmessage = (e) => done(e.data);
          worker.onerror = (e) => done({ error: e.message });
          worker.postMessage(new URL(`assets/${file.sha256}`, location.href).href);
        });
        worker.terminate();
        return { path: file.path, expected: file.size, ...result };
      });
      const ok = probe.status === 200 && probe.size === probe.expected;
      log.push(`${stamp()} probe lazy: ${ok ? 'works' : 'FAILS'} ${JSON.stringify(probe)}`);
    }
    const runPageScript = async (script, arg) => {
      // A page script beside the flows (tests/web/flows/<name>.js: one function expression)
      const source = await readFile(join(dirname(flowFile), `${script}.js`), 'utf8');
      const body = source.replace(/^\s*\/\/.*$/gm, '').trim();
      const result = await page.evaluate(`(${body})(${JSON.stringify(arg ?? null)})`);
      log.push(`${stamp()} run ${script} = ${JSON.stringify(result)}`);
    };
    for (const probe of flow?.probes ?? []) if (probe !== 'lazy') await runPageScript(probe);
    // Notices are the page's, not the game's picture: logged, then hidden for the screenshot
    for (const n of await page.evaluate(() => [...document.querySelectorAll('.notice')].map((e) => e.textContent)))
      log.push(`${stamp()} notice: ${n}`);
    await page.evaluate(() => { const n = document.getElementById('notices'); if (n) n.style.display = 'none'; });
    if (!flow || outcome !== 'started') await page.screenshot({ path: join(outDir, `${name}.png`) });
    else for (const step of flow.steps) {
      if (step.reload) {
        // The same browser profile: what the page stored survives, as for a player reloading
        await page.reload();
        const again = String(await startedOrFailed());
        log.push(`${stamp()} reloaded: ${again}`);
        if (again !== 'started') { outcome = `after reload ${again}`; break; }
        await page.waitForTimeout(3000);
      }
      else if (step.tap) await page.touchscreen.tap(step.tap[0], step.tap[1]);
      else if (step.gesture) {
        const fire = (type, id, x, y) => page.evaluate(([type, id, x, y]) => {
          document.getElementById('game').dispatchEvent(new PointerEvent(`pointer${type}`, {
            pointerId: id, pointerType: 'touch', isPrimary: id === 100, clientX: x, clientY: y,
            button: type === 'move' ? -1 : 0, buttons: type === 'up' ? 0 : 1, bubbles: true, cancelable: true,
          }));
        }, [type, id, x, y]);
        const n = step.steps ?? 10;
        const fingers = step.gesture.map((f, i) => ({ id: 100 + i, f }));
        for (const { id, f } of fingers) await fire('down', id, f[0], f[1]);
        for (let k = 1; k <= n; k++) {
          for (const { id, f } of fingers) await fire('move', id, f[0] + (f[2] - f[0]) * k / n, f[1] + (f[3] - f[1]) * k / n);
          await page.waitForTimeout((step.ms ?? 300) / n);
        }
        for (const { id, f } of fingers) await fire('up', id, f[2], f[3]);
      }
      else if (step.click) await page.mouse.click(step.click[0], step.click[1], { button: step.button ?? 'left' });
      else if (step.drag) {
        const [x0, y0, x1, y1] = step.drag;
        await page.mouse.move(x0, y0);
        await page.mouse.down({ button: step.button ?? 'left' });
        await page.mouse.move(x1, y1, { steps: 12 });
        await page.mouse.up({ button: step.button ?? 'left' });
      }
      else if (step.move) await page.mouse.move(step.move[0], step.move[1]);
      else if (step.key) { await page.keyboard.down(step.key); await page.waitForTimeout(step.hold ?? 50); await page.keyboard.up(step.key); }
      else if (step.press) await page.keyboard.press(step.press);
      else if (step.synthkey) {
        // A key as a keyboard layout Playwright lacks sends it (é on a French keyboard: key "é",
        // code "Digit2"); Playwright types such characters as inserted text, which no canvas sees
        await page.evaluate(({ key, code }) => {
          for (const type of ['keydown', 'keyup'])
            window.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true }));
        }, step.synthkey);
      }
      else if (step.type) await page.keyboard.type(step.type, { delay: 60 });
      else if (step.wait) await page.waitForTimeout(step.wait);
      else if (step.eval) log.push(`${stamp()} eval ${step.eval} = ${JSON.stringify(await page.evaluate(step.eval))}`);
      else if (step.run) await runPageScript(step.run, step.arg);
      else if (step.button) {
        // A button of the page's own (a question's answer), by its label
        await page.getByRole('button', { name: step.button, exact: true }).click({ timeout: 10000 })
          .then(() => log.push(`${stamp()} button ${step.button} clicked`), (e) => log.push(`${stamp()} button ${step.button}: ${e.message.split('\n')[0]}`));
      }
      else if (step.shot) {
        await page.screenshot({ path: join(outDir, `${name}-${step.shot}.png`) });
        log.push(`${stamp()} shot ${step.shot}`);
      }
    }
    if (flow?.voices) compared = await soundFiles(page, flow.voices);
  } catch (e) {
    outcome = `error: ${e.message}`;
    log.push(`${stamp()} ${outcome}`);
  } finally {
    await browser?.close().catch(() => {});
    recorder?.kill();
  }
  if (recorded.length > 0) {
    const bytes = Buffer.concat(recorded);
    await writeFile(join(outDir, `${name}.wav`), toWav(bytes, RATE));
    const recording = fromS16(bytes, RATE);
    log.push(`recorded ${(bytes.length / RATE / 4).toFixed(1)} s from ${((recordedFrom - t0) / 1000).toFixed(1)}s on; times below count from there`);
    for (const hz of flow.tones ?? [])
      for (const h of heard(recording, hz)) log.push(`heard ${hz} Hz ${h.from}-${h.to} s left ${h.left} right ${h.right}`);
    if (flow.voices) {
      const found = voices(recording, compared);
      log.push(`voices compared: ${found.length}`);
      for (const v of found.slice(0, 6)) log.push(`voice ${v.match} at ${v.at} s ${v.path}`);
    }
  }
  if (outcome !== 'started') failures++;
  await writeFile(join(outDir, `${name}.log`), log.join('\n') + '\n');
  console.log(`${name}: ${outcome} (${stamp()})`);
}
server.close();
process.exit(failures ? 1 : 0);
