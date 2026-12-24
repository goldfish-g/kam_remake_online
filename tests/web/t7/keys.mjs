// T7 item b: every default key of the game, and the combinations it uses, pressed for real
// (xdotool, before the browser sees them) in a browser nothing drives, and what the page passed on
// to the game. Then the browser's own shortcuts, one by one: which does it keep for itself?
//
// Usage: keys.mjs <chromium|firefox> [window|fullscreen|app]
import { spawn } from 'node:child_process';
import { realBrowser, reports, serve, sleep, until, xdo } from './lib.mjs';

const [name = 'chromium', mode = 'window'] = process.argv.slice(2);
const F = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`F${i + 1}`, 112 + i]));
const letters = Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => [c.toLowerCase(), c.charCodeAt(0)]));
const digits = Object.fromEntries([...'1234567890'].map((c) => [c, c.charCodeAt(0)]));
const GAME = {
  Left: 37, Up: 38, Right: 39, Down: 40, Prior: 33, Next: 34, BackSpace: 8, ...F, space: 32, Delete: 46, Insert: 45,
  Return: 13, Tab: 9, ...letters, ...digits, equal: 187, minus: 189, period: 190, comma: 188, KP_Add: 107, KP_Subtract: 109,
  XF86AudioPrev: 177, XF86AudioNext: 176, XF86AudioStop: 178, XF86AudioPlay: 179, XF86AudioRaiseVolume: 175,
  XF86AudioLowerVolume: 174, XF86AudioMute: 173,
  ...Object.fromEntries(Object.entries(digits).map(([k, vk]) => [`ctrl+${k}`, vk])),
  ...Object.fromEntries(Object.entries(digits).map(([k, vk]) => [`shift+${k}`, vk])),
  ...Object.fromEntries([...'acxyzs'].map((c) => [`ctrl+${c}`, c.toUpperCase().charCodeAt(0)])),
  'ctrl+Left': 37, 'ctrl+Right': 39, Escape: 27,
};
// Shortcuts of browsers: a page may get them first (then they do nothing) or never
const BROWSER = ['ctrl+f', 'ctrl+p', 'ctrl+d', 'ctrl+h', 'ctrl+j', 'ctrl+o', 'ctrl+u', 'ctrl+l', 'ctrl+plus', 'ctrl+minus', 'alt+Left', 'alt+Home', 'F3', 'F6', 'F7', 'F10', 'ctrl+Tab',
  'ctrl+n', 'ctrl+t', 'ctrl+w'];

const server = await serve();
const address = `http://127.0.0.1:8080/?stats&trace${mode === 'fullscreen' ? '&fullscreen' : ''}`;
const browser = await realBrowser(name, address, `/tmp/profile-${name}`, mode === 'app');
const input = async () => ((await reports()).at(-1)?.input ?? []);
const ready = await until(async () => (await reports()).at(-1)?.segments?.at(-1)?.frames > 50, 180000);
if (!ready) { console.log(`${name}: the page did not start`); process.exit(1); }
browser.focus();
xdo('mousemove', 800, 950, 'click', 3); // nothing is there in the main menu; the page has the focus
await sleep(1500);

/** Presses a key; true when the page passed `vk` on to the game (any key when undefined). */
async function reaches(keys, vk) {
  const before = (await input()).length;
  xdo('key', keys);
  for (let i = 0; i < 12; i++) {
    await sleep(75);
    const news = (await input()).slice(before).filter((e) => e.kind === 'keyDown' && ![16, 17, 18].includes(e.vk));
    if (vk === undefined ? news.length : news.some((e) => e.vk === vk)) return true;
  }
  return false;
}

const state = async () => ({ fullscreen: (await input()).at(-1)?.fullscreen, title: browser.title() });
console.log(`${name}, ${mode}: ${JSON.stringify(await state())}`);
const missing = [];
for (const [keys, vk] of Object.entries(GAME)) if (!(await reaches(keys, vk))) missing.push(keys);
console.log(`  game keys: ${Object.keys(GAME).length} pressed, ${missing.length ? `NOT passed on: ${missing.join(' ')}` : 'all passed on'}; ${JSON.stringify(await state())}`);
if (mode === 'fullscreen') {
  xdo('key', 'a'); await sleep(400);
  console.log(`  still in full screen after Escape: ${(await state()).fullscreen}`);
}
const kept = [], given = [];
for (const keys of BROWSER) {
  if (await reaches(keys)) given.push(keys);
  else {
    kept.push(keys);
    // Undo what the browser did: close a dialog or a bar; go back to the game's tab or window
    if (keys === 'ctrl+w') break;
    if (keys === 'ctrl+t' || keys === 'ctrl+n') { await sleep(1200); xdo('key', 'ctrl+w'); await sleep(800); }
    if (keys !== 'ctrl+Tab') xdo('key', 'Escape');
    browser.focus();
    xdo('mousemove', 800, 950, 'click', 3);
    await sleep(500);
  }
}
console.log(`  shortcuts the game gets first: ${given.join(' ') || '-'}\n  kept by the browser: ${kept.join(' ') || '-'}`);
await sleep(1000);
console.log(`  after Ctrl+W: ${browser.gone() || !browser.windowOf() ? 'the window is gone' : `the window is there (${browser.title()})`}`);
await browser.close();
server.stop();
process.exit(0);
