// T7 item a: the page is hidden behind another tab of the same window for ten minutes, in a real
// browser nothing drives, with the heavy saved game running: does the game's loop keep its
// pace, and does a WebSocket stay open? The page reports both itself (web/shell/stats.ts).
//
// Usage: hidden.mjs <chromium|firefox> [minutes] [bench options]
import { load, realBrowser, reports, serve, sleep, until, xdo } from './lib.mjs';

const [name = 'chromium', minutes = '10', options = 'auto,dry,hold'] = process.argv.slice(2);
const server = await serve();
console.log(`${name}, ${minutes} min hidden; load before ${await load()}`);
const browser = await realBrowser(name, `http://127.0.0.1:8080/?bench=${options}&echo`);
const last = async () => (await reports()).at(-1);
if (!(await until(async () => (await last())?.segments?.some((s) => s.frames > 100)))) console.log('the page sent no report');
await sleep(5000);
browser.focus();
xdo('key', '--clearmodifiers', 'ctrl+t');
const hidden = await until(async () => (await last())?.hidden?.length > 0, 60000);
console.log(hidden ? `hidden; window title: ${browser.title()}` : 'the page was not hidden by a new tab');
await sleep(Number(minutes) * 60000 + 5000);
browser.focus();
xdo('key', '--clearmodifiers', 'ctrl+shift+Tab');
await sleep(20000);
const r = await last();
for (const h of r.hidden) {
  console.log(`hidden ${(h.ms / 60000).toFixed(1)} min: ${(h.calls * 1000 / h.ms).toFixed(1)} calls a second, longest gap ${h.longestGapMs} ms`);
  console.log(`  by the minute: ${h.minutes.map((m) => `${m.perSecond}/s (${m.longestGapMs} ms)`).join(', ')}`);
}
console.log(`socket: ${JSON.stringify(r.socket)}`);
console.log(`visible again: ${JSON.stringify(r.segments.at(-1).fps)} fps over the visible time; load after ${await load()}`);
await browser.close();
server.stop();
process.exit(0);
