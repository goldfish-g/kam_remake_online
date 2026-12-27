// The main menu's "Source code" (Docs/WebPort/WORK.md P8.4): it opens the public repository at the revision the page
// says it is from, in a tab of its own, and the game stays as it is. With a mouse and with fingers.
//
// Usage: source.mjs [kinds as in multi.mjs ...]    default: chromium firefox webkit iphone closed
import { mkdir, readFile } from 'node:fs/promises';
import { OUT, serve, sleep, until } from './lib.mjs';
import { company } from './players.mjs';

const kinds = process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'firefox', 'webkit', 'iphone', 'closed'];
let failures = 0;
const check = (what, ok, more) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${what}${more === undefined ? '' : ` (${JSON.stringify(more)})`}`);
};
await mkdir(OUT, { recursive: true });
const site = await serve();
const [, address] = /rel="code-repository" href="([^"]+)"/.exec(await readFile('/w/site/index.html', 'utf8')) ?? [];
check('the page names a revision', /^https:\/\/github\.com\/[^/]+\/[^/]+\/tree\/[0-9a-f]{40}$/.test(address), address);
const player = company({ all: true });
for (const kind of kinds) {
  const p = await player(kind, kind, 8080);
  const asked = [];
  await p.page.context().route('https://github.com/**', (route) => { asked.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: '<h1>the source</h1>' }); });
  await p.shot('menu');
  await p.click(512, 612, 1500);   // the last button's end and a little more: nothing is there
  check(`${kind}: beside the line nothing opens`, asked.length === 0, asked);
  await p.click(512, 645);
  check(`${kind}: the line leads to that revision`, !!await until(() => asked.length > 0, 10000, 100) && asked[0] === address, asked);
  await sleep(1000);
  check(`${kind}: in one tab of its own, beside the game`, p.page.context().pages().length === 2 && new URL(p.page.url()).hostname === '127.0.0.1', p.page.context().pages().map((x) => x.url()));
  await p.close();
}
await site.stop();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
