// Which hidden tabs Chromium puts to sleep while it saves power (Docs/WebPort/trials/T8.md): small pages whose
// workers send a sign of life every second, all behind another tab, in a Chromium whose Energy Saver is on. All but one are busy, a third of a processor
// each. It looks at a tab after five minutes. No game, and no site.
//
// Usage: asleep.mjs [seconds]
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { load, realBrowser, savingPower, sleep, until } from './lib.mjs';

const [seconds = '420'] = process.argv.slice(2);
const WORKER = `
  setInterval(() => fetch('/alive?' + self.name), 1000);
  if (!self.name.endsWith('i')) setInterval(() => { const t = performance.now(); while (performance.now() < t + 20); }, 60);
  const never = () => new Promise(() => {});`;
const KINDS = {
  plain: ['', ''],
  'lock in the page': ["navigator.locks.request('p', () => new Promise(() => {}));", ''],
  'lock in the worker': ['', "navigator.locks.request('w', never);"],
  'WebSocket in the worker': ['', "const w = new WebSocket('ws://127.0.0.1:9000/'); setInterval(() => w.send('x'), 1000);"],
  'plain, looked after by a test': ['', ''],
  'plain, with little to do': ['', ''],
};
const alive = {}, asleep = {}, names = Object.keys(KINDS);
const server = createServer((req, res) => {
  const [path, query] = req.url.split('?');
  const name = names[parseInt(query)];
  if (path === '/alive') alive[name] = Date.now();
  if (path === '/asleep') asleep[name] ??= Date.now();
  res.setHeader('content-type', path === '/worker.js' ? 'text/javascript' : 'text/html');
  if (path === '/worker.js') return void res.end(WORKER + KINDS[name][1]);
  res.end(path === '/' && name ? `<!doctype html><title>${name}</title><script>
    new Worker('/worker.js?${query}', { name: '${query}${name.includes('little') ? 'i' : ''}' });
    document.addEventListener('freeze', () => navigator.sendBeacon('/asleep?${query}'));
    ${KINDS[name][0]}</script>` : '');
});
server.on('upgrade', (req, socket) => {
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.on('error', () => {}).resume();
});
server.listen(9000, '127.0.0.1');

await savingPower('/tmp/profile-asleep');
const browser = await realBrowser('chromium', 'about:blank', '/tmp/profile-asleep', false,
  ['--remote-debugging-port=9333']);
const ask = (path, how) => fetch(`http://127.0.0.1:9333/json/${path}`, how).then((r) => r.json());
await until(() => ask('version').catch(() => undefined), 30000, 250);
for (const [i, name] of names.entries()) {
  const tab = await ask(`new?${encodeURIComponent(`http://127.0.0.1:9000/?${i}`)}`, { method: 'PUT' });
  if (!name.includes('test')) continue;
  const line = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok) => line.addEventListener('open', ok));
  line.send(JSON.stringify({ id: 1, method: 'Runtime.enable' }));
}
await ask('new?about:blank', { method: 'PUT' });
const from = Date.now();
const since = (t) => (t === undefined ? 'never' : `${Math.round((t - from) / 1000)} s`);
await until(() => names.every((n) => alive[n]), 20000, 250);
await sleep(+seconds * 1000);
for (const n of names) console.log(`       ${n}: ${Date.now() - alive[n] < 5000 ? 'awake' : 'ASLEEP'}; last sign of life ${since(alive[n])}, told that it sleeps: ${since(asleep[n])}`);
console.log(`       ${(await ask('version')).Browser}, after ${since(Date.now())}; load ${await load()}`);
await browser.close();
process.exit(0);
