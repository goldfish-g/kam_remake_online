// Runs the browser version of the T1 smoke test in Chromium, Firefox and WebKit through
// Playwright, headless, and collects the report each page would post to its server.
// WebKit stands in for Safari: same engine (WebKit with JavaScriptCore), Linux build.
//
// Usage (inside docker/browsers/Dockerfile): node run-browsers.mjs <web root> <out dir> [heapMB]
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, extname, resolve, sep } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

const root = resolve(process.argv[2] ?? '/web');
const outDir = resolve(process.argv[3] ?? '/out');
const heapMB = Number(process.argv[4] ?? 3584);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm' };

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const file = resolve(join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end();
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 500).end();
  }
});
await new Promise((ok) => server.listen(8080, '127.0.0.1', ok));
await mkdir(outDir, { recursive: true });

let failures = 0;
for (const [name, type] of [['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]) {
  const started = Date.now();
  let browser;
  try {
    browser = await type.launch();
    const version = browser.version();
    const page = await browser.newPage();
    const consoleLines = [];
    page.on('console', (m) => consoleLines.push(`${m.type()}: ${m.text()}`));
    page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message}`));
    // The page posts its report to /report; take it here instead of a server.
    const report = new Promise((ok) => {
      page.route('**/report', async (route) => {
        ok(route.request().postDataJSON());
        await route.fulfill({ status: 204 });
      });
    });
    await page.goto(`http://localhost:8080/?heap=${heapMB}`);
    const r = await Promise.race([
      report,
      new Promise((_, no) => setTimeout(() => no(new Error('no report within 20 minutes')), 20 * 60 * 1000)),
    ]);
    r.engine = name;
    r.engineVersion = version;
    r.console = consoleLines.slice(-50);
    await writeFile(join(outDir, `${name}.json`), JSON.stringify(r, null, 1));
    const totals = r.runs.map((x) => `${x.label}:${x.output ? `${x.output.pass}/${x.output.fail}/${x.output.info}` : `did-not-run (${x.error})`}`).join(' ');
    console.log(`ENGINE\t${name} ${version}\t${totals}\t${((Date.now() - started) / 1000).toFixed(0)} s`);
  } catch (e) {
    failures++;
    console.log(`ENGINE\t${name}\tFAILED: ${e.message}`);
  } finally {
    await browser?.close();
  }
}
server.close();
process.exit(failures ? 1 : 0);
