// What a browser says that is too old for the game (Docs/WebPort/DESIGN.md 10; index.html), and that the others are not
// taken for one. The old ones are today's, with what they lack taken away.
//
//   tools/web.sh t7 old <out> [chromium,firefox,webkit]
//   BROWSERS_IMAGE=<one whose browsers are too old> tools/web.sh t7 old <out> chromium,firefox really
import { LAUNCH, OUT, engines, serve, sleep } from './lib.mjs';

const TEXT = 'This browser is too old for the game.';
const really = process.argv[3] === 'really'; // too old as they are (docker/browsers/versions.Dockerfile)
const server = await serve();
let failures = 0;
for (const kind of (process.argv[2] ?? 'chromium,firefox,webkit').split(',')) {
  const browser = await engines[kind].launch(LAUNCH[kind]);
  console.log(`${kind} ${browser.version()}`);
  for (const [name, lacks, apple] of [
    ['as it is', () => {}],
    ['without drawing outside of the page', () => { delete HTMLCanvasElement.prototype.transferControlToOffscreen; }],
    ['without the exceptions', () => { WebAssembly.validate = () => false; }],
    ['an iPhone without them', () => { WebAssembly.validate = () => false; const has = CSS.supports.bind(CSS); CSS.supports = (...a) => a[0] === '-webkit-touch-callout' || has(...a); }, true],
  ].slice(0, really ? 1 : 4)) {
    const page = await (await browser.newContext({ viewport: { width: 393, height: 659 } })).newPage();
    const asked = [];
    page.on('request', (r) => asked.push(new URL(r.url()).pathname));
    await page.addInitScript(lacks);
    await page.goto('http://127.0.0.1:8080/');
    await sleep(2500);
    const said = await page.evaluate(() => document.getElementById('status')?.textContent ?? '');
    const old = really || name !== 'as it is';
    const right = old ? said === TEXT + (apple ? ' It needs iOS 18.4.' : '') && !asked.some((p) => /wasm|pack/.test(p)) : !said.startsWith(TEXT);
    if (!right) failures++;
    console.log(`${right ? 'ok   ' : 'FAILS'} ${kind} ${name}: ${JSON.stringify(said)}, ${asked.length} files asked for`);
    if (old) await page.screenshot({ path: `${OUT}/${kind}-${name.replaceAll(' ', '-')}.png` });
    await page.context().close();
  }
  await browser.close();
}
server.stop();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
