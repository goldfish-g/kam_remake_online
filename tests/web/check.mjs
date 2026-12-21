// Opens the game's site headless in Chromium, Firefox and WebKit through Playwright (work package
// P5.9, first part): serves the site, loads the page, waits until the game has started or failed,
// lets it run a few seconds more, and keeps a screenshot, the page's title and its console output.
// WebKit stands in for Safari (same engine). Run by tools/web.sh check, inside kmr-browsers.
//
// Usage: node check.mjs <site dir> <out dir> [--flow <file.json>] [chromium|firefox|webkit ...]
//
// A flow is a list of steps run after the game has started, each one of:
//   {"click": [x, y]}, {"move": [x, y]}, {"drag": [x0, y0, x1, y1], "button": "middle"} (default
//   left), {"key": "ArrowDown", "hold": ms}, {"press": "Control+A"}, {"type": "text"},
//   {"synthkey": {"key": "é", "code": "Digit2"}} (a synthetic key-down and key-up, for characters
//   Playwright can only insert as text),
//   {"tap": [x, y]} (a touch),
//   {"gesture": [[x0, y0, x1, y1], ...], "steps": n, "ms": t} (fingers that touch down together,
//   move in n steps over t ms and lift: a pan, a pinch or, unmoved, a long press; synthetic touch
//   pointer events, as Playwright only taps),
//   {"wait": ms}, {"shot": "name"} (a screenshot <browser>-<name>.png),
//   {"reload": true} (reloads the page in the same profile and waits for the game to start again).
// A flow may also be an object {"viewport": [width, height], "mobile": true, "trace": true,
// "steps": [...]}: a phone-sized page with touch; trace logs the input the page sends the game.
// Without a flow, one screenshot <browser>.png a few seconds after the start.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { join, extname, resolve, sep } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

const root = resolve(process.argv[2] ?? '/w/site');
const outDir = resolve(process.argv[3] ?? '/out');
let wanted = process.argv.slice(4);
let flow = null;
const flowAt = wanted.indexOf('--flow');
if (flowAt >= 0) {
  flow = JSON.parse(await readFile(wanted[flowAt + 1], 'utf8'));
  if (Array.isArray(flow)) flow = { steps: flow };
  wanted = wanted.filter((_, i) => i !== flowAt && i !== flowAt + 1);
}
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.tar': 'application/x-tar',
};
const exists = (p) => access(p).then(() => true, () => false);

// Static files; a .gz copy beside a file is sent compressed to a browser that takes gzip
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const file = resolve(join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end();
    const headers = { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' };
    if ((req.headers['accept-encoding'] ?? '').includes('gzip') && await exists(file + '.gz')) {
      res.writeHead(200, { ...headers, 'content-encoding': 'gzip' }).end(await readFile(file + '.gz'));
    } else {
      res.writeHead(200, headers).end(await readFile(file));
    }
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
  // WebGL in a worker in any mode (Safari does from version 17)
  chromium: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] },
  firefox: { headless: false },
  webkit: { headless: false },
};

let failures = 0;
for (const name of wanted.length ? wanted : Object.keys(engines)) {
  const log = [];
  const t0 = Date.now();
  const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  let browser;
  let outcome = 'unknown';
  try {
    browser = await engines[name].launch(launchOptions[name]);
    const [vw, vh] = flow?.viewport ?? [1024, 768];
    // Firefox takes no isMobile; touch works in all three
    const page = await browser.newPage({ viewport: { width: vw, height: vh }, hasTouch: !!flow?.mobile,
      ...(flow?.mobile && name !== 'firefox' ? { isMobile: true } : {}) });
    page.on('console', (m) => log.push(`${stamp()} console.${m.type()}: ${m.text()}`));
    page.on('pageerror', (e) => log.push(`${stamp()} page error: ${e.message}`));
    page.on('worker', (w) => w.on('console', (m) => log.push(`${stamp()} worker: ${m.text()}`)));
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
      else if (step.click) await page.mouse.click(step.click[0], step.click[1]);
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
      else if (step.shot) {
        await page.screenshot({ path: join(outDir, `${name}-${step.shot}.png`) });
        log.push(`${stamp()} shot ${step.shot}`);
      }
    }
  } catch (e) {
    outcome = `error: ${e.message}`;
    log.push(`${stamp()} ${outcome}`);
  } finally {
    await browser?.close().catch(() => {});
  }
  if (outcome !== 'started') failures++;
  await writeFile(join(outDir, `${name}.log`), log.join('\n') + '\n');
  console.log(`${name}: ${outcome} (${stamp()})`);
}
server.close();
process.exit(failures ? 1 : 0);
