// The game on the home screen (Docs/WebPort/WORK.md P8.3): the manifest and its icons are there, also behind a
// password, Chromium would install it, and what Safari reads is in the page. Started as an app it has no button for
// full screen, as it has the whole screen.
//
// Usage: install.mjs
import { createServer, request } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { LAUNCH, OUT, engines, serve, sleep, until } from './lib.mjs';

let failures = 0;
const check = (what, ok, more) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${what}${more === undefined ? '' : ` (${JSON.stringify(more)})`}`);
};
await mkdir(OUT, { recursive: true });
const site = await serve();
// The same behind a password, as the proxy asks for it
const PASSWORD = `Basic ${Buffer.from('player:open sesame').toString('base64')}`, asked = [];
const door = createServer((req, res) => {
  asked.push([req.url, req.headers.authorization === PASSWORD]);
  if (req.headers.authorization !== PASSWORD) return res.writeHead(401, { 'www-authenticate': 'Basic realm="Games"' }).end();
  const on = request({ port: 8080, method: req.method, path: req.url, headers: { ...req.headers, authorization: '' } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  on.on('error', () => res.destroy());
  req.pipe(on);
}).listen(8090, '127.0.0.1');

const browser = await engines.chromium.launch(LAUNCH.chromium);
for (const [what, address] of [['open', 'http://127.0.0.1:8080/'], ['behind a password', 'http://127.0.0.1:8090/']]) {
  const context = await browser.newContext({ httpCredentials: { username: 'player', password: 'open sesame' } });
  const page = await context.newPage();
  await page.goto(address);
  await until(() => page.evaluate(() => !document.getElementById('status')), 60000, 250);
  const cdp = await context.newCDPSession(page);
  const { errors, data } = await cdp.send('Page.getAppManifest');
  const manifest = data && JSON.parse(data);
  check(`${what}: the browser has the manifest, and nothing to say against it`, errors.length === 0 && manifest?.name === 'KaM Remake', errors);
  // Whoever browses privately cannot install anything; the test browser's windows are private
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  check(`${what}: it could be installed`, installabilityErrors.every((e) => e.errorId === 'in-incognito'), installabilityErrors);
  for (const icon of manifest?.icons ?? []) {
    const size = await page.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); return `${i.naturalWidth}x${i.naturalHeight}`; }, icon.src).catch((e) => e.message);
    check(`${what}: ${icon.src}`, size === icon.sizes, size);
  }
  const apple = await page.evaluate(async () => {
    const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content;
    const r = await fetch(document.querySelector('link[rel=apple-touch-icon]').href);
    return [meta('apple-mobile-web-app-capable'), meta('apple-mobile-web-app-title'), r.headers.get('content-type')];
  });
  check(`${what}: what Safari reads`, String(apple) === 'yes,KaM Remake,image/png', apple);
  await context.close();
}
check('the manifest was asked for with the password', asked.some(([url, told]) => url === '/app.webmanifest' && told) && !asked.some(([url, told]) => url === '/app.webmanifest' && !told), asked.filter(([url]) => /webmanifest|icons/.test(url)));

// As an app: the page is told that it has the whole screen
for (const app of [false, true]) {
  const page = await browser.newPage({ viewport: { width: 860, height: 380 }, hasTouch: true, isMobile: true });
  if (app) await page.addInitScript(() => { const real = matchMedia; globalThis.matchMedia = (q) => (q === '(display-mode: fullscreen)' ? { matches: true } : real(q)); });
  await page.goto('http://127.0.0.1:8080/');
  await until(() => page.evaluate(() => !document.getElementById('status')), 60000, 250);
  await page.touchscreen.tap(5, 370);
  await sleep(1000);
  const button = await page.evaluate(() => !!document.getElementById('full'));
  check(app ? 'as an app there is no button for full screen' : 'in the browser there is one', button === !app, button);
  await writeFile(`${OUT}/install-${app ? 'app' : 'browser'}.png`, await page.screenshot());
  await page.close();
}
await browser.close();
door.close();
await site.stop();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
