// Typing with a phone's keyboard. It sends no keys: it hands over the word it is at, whole and again with every
// letter, may put another in its place, and takes letters back in the same way. What reaches the game has to come
// to the same text.
import { LAUNCH, engines, serve, sleep } from './lib.mjs';

const server = await serve();
let failures = 0;
const check = (what, ok, more) => { if (!ok) failures++; console.log(`${ok ? 'ok   ' : 'FAILS'} ${what}${ok ? '' : ` (${JSON.stringify(more)})`}`); };
const browser = await engines.chromium.launch(LAUNCH.chromium);
const page = await browser.newPage({ viewport: { width: 411, height: 754 }, isMobile: true, hasTouch: true });
await page.addInitScript(() => {
  globalThis.typed = '';
  const { postMessage } = Worker.prototype;
  Worker.prototype.postMessage = function (m, ...more) {
    for (const e of m?.events ?? []) {
      if (e.kind === 'char') typed += String.fromCodePoint(e.codepoint);
      if (e.kind === 'keyDown') typed = e.vk === 8 ? typed.slice(0, -1) : e.vk === 13 ? `${typed}|` : typed;
    }
    return postMessage.call(this, m, ...more);
  };
});
await page.goto('http://127.0.0.1:8080/');
await page.waitForSelector('#keyboard', { state: 'attached' });
const cdp = await page.context().newCDPSession(page);
const word = (text) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
const keep = (text) => cdp.send('Input.insertText', { text });
const typed = async () => { await sleep(100); return page.evaluate(() => { const t = typed; typed = ''; return t; }); };
const key = () => page.evaluate(() => { document.getElementById('keyboard').click(); return document.activeElement?.tagName; });

check('the button brings the keyboard', await key() === 'INPUT');
for (const t of ['H', 'He', 'Hel', 'Hell', 'Hello']) await word(t);
await keep('Hello');
let got = await typed();
check('a word that grows', got === 'Hello', got);
await keep(' ');
for (const t of ['A', 'An', 'Ann', 'An', 'Ana']) await word(t);
await keep('Anna');
got = await typed();
check('a letter taken back, and the word changed at the end', got === ' Anna', got);
await page.keyboard.press('Enter');
for (const t of ['g', 'go']) await word(t);
await page.keyboard.press('Enter');
got = await typed();
check('Enter after a word, and in the middle of one', got === '|go|', got);
await keep('abc');
for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
await keep('d');
got = await typed();
check('more taken back than was typed here, as from a name that was there before', got === 'd', got);
await page.evaluate(() => { typed = 'name'; });
for (let i = 0; i < 2; i++) await page.keyboard.press('Backspace');
got = await typed();
check('and it goes on into that name', got === 'na', got);
await page.keyboard.type('Ünter 1!');
got = await typed();
check('single keys', got === 'Ünter 1!', got);
await browser.close();
await server.stop();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
