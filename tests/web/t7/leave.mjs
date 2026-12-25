// A running game is left and the page opened anew, again and again. In Firefox one of the page's files
// then fails to load now and then, although the server is there; the page has to try again by itself
// (web/shell/index.html).
//
// Usage: leave.mjs <chromium|firefox> [rounds] [file] [silent]
//   file    this one fails to load on purpose: not in round 0, as often as the round's number
//           in the others; in round 4 the page gives up and says so
//   silent  it gets no answer at all, instead of a refusal
import { LAUNCH, engines, load, serve, sleep, until } from './lib.mjs';

const [name = 'firefox', rounds = '6', file, silent] = process.argv.slice(2);
const server = await serve();
const browser = await engines[name].launch(LAUNCH[name]);
const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
const log = [];
page.on('console', (m) => log.push(m.text()));
page.on('dialog', (d) => d.accept());
let refuse = 0, failures = 0;
if (file) await page.route(`**/${file}`, (r) => (refuse-- > 0 ? (silent ? undefined : r.abort()) : r.continue()));
const click = async (x, y, ms) => { await page.mouse.click(x, y); await sleep(ms); };
for (let i = 0; i < +rounds; i++) {
  const from = Date.now();
  server.requests.length = 0;
  refuse = file ? i : 0;
  await page.goto('http://kmr-server:8080/?trace', { timeout: 25000 }).catch((e) => log.push(e.message.split('\n')[0]));
  const now = () => page.evaluate(() => (document.getElementById('status') ? document.querySelector('.notice')?.innerText : 'started')).catch(() => undefined);
  const said = (await until(now, silent ? 45000 : 25000, 200) ?? 'nothing happens').replace(/\s+/g, ' ');
  const ok = file && i > 3 ? /could not be loaded. Reload/.test(said) : said === 'started';
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${name} round ${i}: ${said} after ${((Date.now() - from) / 1000).toFixed(1)} s, load ${(await load()).split(' ')[0]}`);
  if (!ok) {
    // Which files the page has asked for and got, to see the one that is missing
    console.log(await page.evaluate(() => JSON.stringify({ status: document.getElementById("status")?.textContent, again: sessionStorage.getItem("kmr-again"), navigation: performance.getEntriesByType("navigation")[0]?.type,
      files: performance.getEntriesByType("resource").map((e) => `${e.name.split("/").pop()} ${Math.round(e.startTime)}-${Math.round(e.responseEnd)} ${e.responseStatus}`) })).catch((e) => e.message));
    console.log("asked of the server: " + server.requests.map((l) => l.split(" ")[1]).join(" "));
    console.log(log.slice(-8).join("\n"));
  }
  if (said !== 'started') continue;
  // The first single map, for three seconds
  await sleep(700);
  await click(512, 354, 900);
  await click(512, 523, 2500);
  await click(750, 200, 1200);
  log.length = 0;
  await click(372, 709, 500);
  const running = await until(() => log.includes("leave warning true"), 20000, 200);
  console.log(`      ${running ? "a mission runs" : "no mission"}, ${((Date.now() - from) / 1000).toFixed(1)} s`);
  await sleep(3000);
}
await browser.close();
server.stop();
process.exit(failures ? 1 : 0);
