// Two browsers play each other on a server of our own (Docs/WebPort/WORK.md P7.1 to P7.4, trial T8):
// the site, the relay (services/relay) and the game server (services/gameserver) all in this container,
// which has no network. WITH=<dir> holds the programs kmr-relay and server/KaM_DedicatedServer; the
// site has to have been made for a relay (tools/web.sh relay).
//
// The game compares a number of its own between the players at every tick and stops with "Random
// check mismatch" when they differ, so a game that goes on is the same game on both sides.
//
// With AT=<address> they play on the site there instead, relay and game server included; a login it asks for comes
// on standard input, as curl's --config has it (tools/web.sh t7 with AT and LOGIN).
//
// Usage: multi.mjs [parts] [seconds] [browser of the first] [browser of the second]
// The second can be a phone that folds as well: open, closed or turned (Chromium, with fingers); or an iphone, an
// iphone-turned or an ipad (WebKit, with fingers). WebKit runs the game in the page instead of a worker (inframe.mjs).
//   delay    no game: how long a small message takes there and back, straight and through site and relay
//   play     both give orders and play for that many seconds
//   drop     the second loses the connection for six seconds and finds back into the game
//   locked   the second one's browser is stopped with everything in it for 15 seconds, then for 60, as an iPhone does
//            when it is locked or another app is opened; they have to have different browsers
//   lockedhost  the same with the first one, who has made the room
//   signal   the second, on a phone, shows the other a place on the map; only allies see it, so both are in one team
//   windows  the second opens the windows for chat and allies, types with the page's keyboard
//   screen   a phone's screen stays on in the room and in the game (a browser without a window never does that)
//   over     the second, on a phone, leaves the game: what it is shown then, and what the first
//   again    ... and the first, on a PC, too; they meet in a new room and play again
//   keyboard a room with a password, and the talk in it, while a phone's keyboard lies over the lower part of the
//            screen: a stand-in of about its size, as browsers here have none
//   pictures the way into a game as both see it, sharper on a phone; either may be on one. Without "signal" and the
//            like it ends before the game
//   map      they play a map of the first one's own, which the second gets from them
//   battle   ... on which soldiers of both meet beside the first one's town every half a minute, and fight
//   moves    the first looks around on the map all the time, which moves all that is heard
//   hidden   the second looks at another tab for that many seconds, in a browser nothing keeps awake
//   saver    ... that is saving power and hears no sound of the game: Chromium freezes such a tab after five minutes
//   nolock   ... and the page's lock, which is to prevent that, does nothing: the first has to stall then
//   sound    what the first's browser gives to the sound device is recorded and looked through (ears.mjs), for a
//            device at 48 kHz; sound44: at 44.1. With one of these the first has a harder time:
//   slow4    its page's thread is four times as slow
//   stalls   its page's thread stands still for a while now and then
//   uneven   its line to the server is slow, and stands still for up to three seconds now and then
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
// @ts-ignore the site has it
import { writeZip } from '/w/site/worker/zip.js';
import { ALOUD, Ears, SILENT as UNHEARD, STALLS } from './ears.mjs';
import { fingersOn, inFrame } from './inframe.mjs';
import { LAUNCH, OUT, display, engines, load, pastFilms, processes, realBrowser, savingPower, serve, sleep, until } from './lib.mjs';

const [parts = 'play,drop', seconds = '60', first = 'chromium', second = 'chromium'] = process.argv.slice(2);
let failures = 0;
const from = Date.now();
const check = (what, ok, more) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok   ' : 'FAILS'} ${((Date.now() - from) / 1000).toFixed(0)}s: ${what}${more === undefined ? '' : ` (${typeof more === 'string' ? more.trim() : JSON.stringify(more)})`}`);
  return ok;
};
await mkdir(OUT, { recursive: true });

/** What was said, by whom and when. */
const clock = () => ((Date.now() - from) / 1000).toFixed(1).padStart(6);
const diary = [];
const note = (who) => (l) => diary.push(`${clock()} ${who}: ${l.slice(0, 300)}`);
/** A program of ours beside the site, with what it says. */
function start(program, args, cwd) {
  const said = [];
  const child = spawn(program, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { for (const l of String(d).split('\n').filter(Boolean)) { said.push(l); note(program.split('/').at(-1))(l); } });
  child.on('error', (e) => said.push(e.message));
  return { said, child };
}
if (parts === 'delay') {
  const echo = createServer((s) => { s.setNoDelay(true); s.pipe(s); }).listen(7007, '127.0.0.1');
  const relay = start('/with/kmr-relay', ['-listen', '127.0.0.1:8090', '-servers', 'Echo=127.0.0.1:7007']);
  process.env.RELAY = '127.0.0.1:8090';
  const site = await serve();
  const straight = connect(7007, '127.0.0.1').setNoDelay(true);
  await once(straight, 'connect');
  const pass = await (await fetch('http://127.0.0.1:8080/relay/pass')).text();
  const socket = new WebSocket(`ws://127.0.0.1:8080/play?pass=${pass}&host=127.0.0.1&port=7007`, { headers: { origin: 'http://127.0.0.1:8080' } });
  await once(socket, 'message'); // "connected"
  const message = new Uint8Array(60).fill(7);
  const ways = { straight: () => { straight.write(message); return once(straight, 'data'); }, relayed: () => { socket.send(message); return once(socket, 'message'); } };
  for (let round = 0; round < 3; round++) for (const [name, way] of Object.entries(ways)) {
    const times = [];
    for (let i = 0; i < 300; i++) { const t = performance.now(); await way(); times.push(performance.now() - t); await sleep(5); }
    times.sort((x, y) => x - y);
    console.log(`       ${name}: middle ${times[150].toFixed(2)} ms, 95 % under ${times[285].toFixed(2)}, longest ${times[299].toFixed(2)}`);
  }
  socket.close(); straight.destroy(); echo.close(); relay.child.kill();
  await site.stop();
  console.log(`load ${await load()}`);
  process.exit(0);
}
const AT = process.env.AT;
const [, username, password] = (AT && readFileSync(0, 'utf8').match(/user\s*=?\s*"?([^:"\s]+):([^"\n]+)"?/)) || [];
const login = username ? { httpCredentials: { username, password } } : {};
const server = AT ? undefined : start('/with/server/KaM_DedicatedServer', [], '/with/server');
const relay = AT ? undefined : start('/with/kmr-relay', ['-listen', '127.0.0.1:8090', '-servers', 'Browser games=127.0.0.1:56789', '-proxies', '1']);
process.env.RELAY = '127.0.0.1:8090';
const site = AT ? undefined : await serve();
const health = () => fetch(new URL('relay/health', AT ?? 'http://127.0.0.1:8080/'), username ? { headers: { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` } } : {}).then((r) => r.text(), (e) => e.message);
check('the relay answers through the site', /^ok/.test(await health()), await health());

// The second player's own line to the site, which can be cut
const lines = new Set();
let cut = false;
createServer((here) => {
  if (cut) return void here.destroy();
  const there = connect(8080, '127.0.0.1');
  lines.add(here);
  for (const s of [here, there]) { s.setNoDelay(true); s.on('error', () => {}); s.on('close', () => { here.destroy(); there.destroy(); lines.delete(here); }); }
  here.pipe(there).pipe(here);
}).listen(8081, '127.0.0.1');

const HOLD = () => { const W = globalThis.Worker; globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } }; };

/** The game plays, and nothing is heard of it; says when the browser puts the page to sleep. */
const SILENT = () => {
  const { get } = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination');
  Object.defineProperty(AudioContext.prototype, 'destination', { get() {
    if (!this.nowhere) { this.nowhere = this.createGain(); this.nowhere.gain.value = 0; this.nowhere.connect(get.call(this)); }
    return this.nowhere;
  } });
  // Only a tab with much to do is put to sleep, and this small game has little
  const busy = 'setInterval(() => { const t = performance.now(); while (performance.now() < t + 20); }, 60)';
  setTimeout(() => new Worker(URL.createObjectURL(new Blob([busy]))), 30000); // the first worker is the game's
  document.addEventListener('freeze', () => console.log('the page is put to sleep'));
  document.addEventListener('resume', () => console.log('the page wakes'));
};

/** Screens of a phone that folds, as in fingers.mjs, and what Safari leaves a page of an iPhone's and an iPad's. */
const PHONES = { open: [832, 604], closed: [411, 754], turned: [860, 380], iphone: [393, 659], 'iphone-turned': [734, 343], ipad: [1180, 746] };
/** How high a phone's keyboard stands, rather too high than too low, and one that lies over the page as it does. */
const KEYS = { open: 340, closed: 340, turned: 230, iphone: 300, 'iphone-turned': 200, ipad: 360 };
const KEYBOARD = (high) => addEventListener('DOMContentLoaded', () => {
  const k = document.createElement('div');
  k.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${high}px;z-index:99;display:none;background:#23262b;padding:${high / 5}px 1% 0;box-sizing:border-box`;
  for (let i = 0; i < 30; i++) {
    const key = document.createElement('div');
    key.style.cssText = `float:left;width:9%;height:${high / 5}px;margin:0 .5% ${high / 40}px;background:#4a4f57;border-radius:6px`;
    k.append(key);
  }
  document.body.append(k);
  for (const what of ['pointerdown', 'mousedown', 'touchstart']) k.addEventListener(what, (e) => e.preventDefault(), { passive: false });
  document.addEventListener('focusin', (e) => { if (e.target.id === 'typed') k.style.display = 'block'; });
  document.addEventListener('focusout', (e) => { if (e.target.id === 'typed') k.style.display = 'none'; });
});

/**
 * Two browsers that draw a phone's screen each by software are late to tell the page that a finger was lifted: up to
 * half a second for a tap of 100 ms, which the page then takes for a long press. No part here needs a long press, so
 * one takes two seconds; and the diary has the late ones.
 */
const LATE = () => {
  const later = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms, ...more) => later(f, ms === 500 ? 2000 : ms, ...more); // LONG_PRESS_MS in touch.ts
  let down;
  addEventListener('pointerdown', (e) => { down = { at: e.timeStamp, heard: performance.now() }; }, true);
  addEventListener('pointerup', (e) => {
    const heard = performance.now() - down.heard;
    if (heard > 250) console.log(`[test] a finger was down for ${Math.round(e.timeStamp - down.at)} ms by the browser's clock, for ${Math.round(heard)} ms by what the page heard`);
  }, true);
};

/** A browser driven by Playwright, which keeps its pages awake. */
const listening = /\bsound(44)?\b/.exec(parts);
const ears = listening ? new Ears(listening[1] ? 44100 : 48000, parts.replaceAll(',', '-')) : undefined;
async function driven(kind, url, heard, aloud) {
  const phone = PHONES[kind], engine = /^ip/.test(kind) ? 'webkit' : phone ? 'chromium' : kind;
  // display() hands the game's worker over itself, and Chromium lets no file from nowhere speak to an address of
  // the machine or the house. The game's own files may
  const local = engine === 'chromium' ? ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'] : [];
  const browser = await engines[engine].launch({ ...LAUNCH[engine], ...(phone && parts.includes('screen') && { headless: false }), args: [...LAUNCH[engine].args ?? [], ...local], ...(ears && (aloud ? ALOUD : UNHEARD)) });
  const page = await browser.newPage({ ...login, ...(phone ? { viewport: { width: phone[0], height: phone[1] }, isMobile: true, hasTouch: true, deviceScaleFactor: parts.includes('pictures') ? 2 : 1 } : { viewport: { width: 1024, height: 768 } }) });
  page.on('console', (m) => heard(m.text()));
  page.on('pageerror', (e) => heard(`PAGE ERROR ${e.message}`));
  if (engine === 'webkit') await inFrame(page);
  if (engine === 'webkit' && phone) await fingersOn(page);
  await page.addInitScript(HOLD);
  if (aloud) await page.addInitScript(ears.notes);
  if (phone) await page.addInitScript(LATE);
  if (phone && parts.includes('keyboard')) await page.addInitScript(KEYBOARD, KEYS[kind]);
  // Drawing is the processor's work here, and two games are drawn: a few pictures a second will do
  if (!phone || engine === 'webkit') await display(page, 10);
  await page.goto(url);
  // On a phone places are the menus' own, 1024 x 768 in the middle of the screen; in a game the screen's (size)
  let size;
  const cdp = engine === 'chromium' && await page.context().newCDPSession(page);
  const touch = async (what, x, y) => {
    if (what === 'move' && !touch.down) return;
    const [w, h] = phone, s = Math.max(1024 / w, 768 / h);
    const at = size ? [x * w / size, y * w / size] : [(x + (w * s - 1024) / 2) / s, (y + (h * s - 768) / 2) / s];
    touch.down = what !== 'up';
    if (what === 'down') touch.at = Date.now();
    if (what === 'up' && Date.now() - touch.at > 250) heard(`[test] a finger was held down for ${Date.now() - touch.at} ms`);
    if (!cdp) return void await page.evaluate(([what, x, y, t]) => theFinger(what, x, y, 1, t), [what, ...at, Date.now()]);
    const taken = cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[what], touchPoints: what === 'up' ? [] : [{ x: at[0], y: at[1] }] });
    if (what === 'down') taken.catch(() => {}); // a finger does not wait for the browser
    else await taken;
  };
  return {
    phone,
    /** Whether a line of the menus, down to y, is above the keyboard; and where it and the keyboard are. */
    clear: (y) => { const [w, h] = phone, s = Math.max(1024 / w, 768 / h), at = Math.round((y + (h * s - 768) / 2) / s); return [at < h - KEYS[kind], at, h - KEYS[kind]]; },
    /** The page's own button for the keyboard: up, or down again. */
    keyboard: () => page.evaluate(() => { document.getElementById('keyboard').click(); return document.activeElement?.id === 'typed'; }),
    /** The game's own width on the phone's screen, from now on; without it the menus again. */
    sized: (t) => { size = t && t.size[0] + (t.small && phone[0] > phone[1] ? 48 : 0); },
    evaluate: (f, a) => page.evaluate(f, a),
    slower: (times) => cdp.send('Emulation.setCPUThrottlingRate', { rate: times }),
    mouse: phone ? touch : async (what, x, y) => { await page.mouse.move(x, y); if (what === 'down') await page.mouse.down(); if (what === 'up') await page.mouse.up(); },
    key: (key) => page.keyboard.press(key),
    hold: async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); },
    text: (text) => page.keyboard.type(text, { delay: 40 }),
    picture: (path) => page.screenshot({ path }),
    close: () => browser.close(),
  };
}

/** Chromium as a player runs it, looked after through its debugging port alone: its hidden pages may sleep. */
async function asPlayed(url, heard) {
  if (parts.includes('saver')) await savingPower('/tmp/profile-multi');
  const browser = await realBrowser('chromium', 'about:blank', '/tmp/profile-multi', false, ['--remote-debugging-port=9333']);
  const list = () => fetch('http://127.0.0.1:9333/json').then((r) => r.json(), () => []);
  const target = await until(async () => (await list()).find((t) => t.type === 'page'), 30000, 250);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok) => socket.addEventListener('open', ok));
  const waiting = new Map();
  let id = 0;
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, { ok, no }); socket.send(JSON.stringify({ id, method, params })); });
  socket.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    const w = waiting.get(m.id);
    if (w) { waiting.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); }
    if (m.method === 'Runtime.consoleAPICalled') heard(m.params.args.map((a) => a.value ?? a.description).join(' '));
    // The game runs in a worker, which is a target of its own
    if (m.method === 'Target.attachedToTarget') socket.send(JSON.stringify({ id: ++id, method: 'Runtime.enable', sessionId: m.params.sessionId }));
    if (m.method === 'Runtime.exceptionThrown') heard(`PAGE ERROR ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
  });
  await send('Runtime.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${HOLD})()` });
  if (parts.includes('nolock')) await send('Page.addScriptToEvaluateOnNewDocument', { source: 'LockManager.prototype.request = () => new Promise(() => {});' });
  if (parts.includes('saver')) await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${SILENT})()` });
  await send('Page.navigate', { url });
  const evaluate = async (f, a) => (await send('Runtime.evaluate', { expression: `(${f})(${JSON.stringify(a)})`, returnByValue: true, awaitPromise: true })).result.value;
  const mouse = (what, x, y) => send('Input.dispatchMouseEvent', { type: { down: 'mousePressed', up: 'mouseReleased', move: 'mouseMoved' }[what], x, y, button: what === 'move' ? 'none' : 'left', buttons: what === 'down' ? 1 : 0, clickCount: what === 'move' ? 0 : 1 });
  const KEYS = { 'Control+A': ['a', 'KeyA', 65, 2], Enter: ['Enter', 'Enter', 13, 0] };
  return {
    evaluate, mouse,
    key: async (name) => {
      const [key, code, vk, modifiers] = KEYS[name];
      for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers });
    },
    text: async (text) => { for (const c of text) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: c, text: c, windowsVirtualKeyCode: c.toUpperCase().charCodeAt(0) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: c, windowsVirtualKeyCode: c.toUpperCase().charCodeAt(0) }); await sleep(40); } },
    picture: async (path) => writeFile(path, Buffer.from((await send('Page.captureScreenshot')).data, 'base64')),
    /** Another tab before it, and back */
    async cover() {
      const other = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
      return () => fetch(`http://127.0.0.1:9333/json/close/${other.id}`).then(() => fetch(`http://127.0.0.1:9333/json/activate/${target.id}`));
    },
    close: () => browser.close(),
  };
}

async function player(engine, name, port) {
  const log = [];
  const url = `${AT ?? `http://127.0.0.1:${port}/`}?trace`;
  const mine = note(name);
  const heard = (l) => { if (log.at(-1) !== l || l.startsWith('[game] fingers')) log.push(l); if (!l.startsWith('[game] fingers')) mine(l); };
  const p = engine === 'played' ? await asPlayed(url, heard) : await driven(engine, url, heard, ears && name === 'Anna');
  await until(() => p.evaluate(() => !!globalThis.theWorker && !document.getElementById('status')).catch(() => false), 90000, 250);
  await sleep(700);
  await pastFilms({ evaluate: p.evaluate, keyboard: { press: () => p.key('Enter') }, waitForTimeout: sleep });
  return {
    ...p, log, name,
    async click(x, y, ms = 800) { await p.mouse('move', x, y); await sleep(60); await p.mouse('down', x, y); await sleep(40); await p.mouse('up', x, y); await sleep(ms); },
    async pull([x0, y0], [x1, y1]) {
      await p.mouse('move', x0, y0); await sleep(150); await p.mouse('down', x0, y0);
      for (let i = 1; i <= 12; i++) { await p.mouse('move', x0 + (x1 - x0) * i / 12, y0 + (y1 - y0) * i / 12); await sleep(40); }
      await p.mouse('up', x1, y1); await sleep(400);
    },
    async type(text) { await p.text(text); await sleep(300); },
    // A picture of a page drawn by the processor can hold the game up, for half a minute even: none while its sound is recorded
    async shot(what) { if (ears?.recorder && !ears.said) return; const t = Date.now(); const why = await p.picture(`${OUT}/multi-${name}-${what}.png`).then(() => '', (e) => `, and there is none: ${e.message.split('\n')[0]}`); mine(`picture ${what} took ${((Date.now() - t) / 1000).toFixed(1)} s${why}`); },
    /** What the game says of itself: its tick, what is planned */
    async tell(ms = 30000) {
      const at = log.length;
      await p.evaluate(() => { theWorker.postMessage({ type: 'scene', steps: 'fingers' }); });
      const line = await until(() => log.slice(at).find((l) => l.startsWith('[game] fingers {')), ms, 25);
      return line ? JSON.parse(line.slice('[game] fingers '.length)) : undefined;
    },
    // The page asks before it is left only while a game is on
    playing: () => log.filter((l) => l.startsWith('leave warning')).at(-1) === 'leave warning true',
  };
}

/** The end of it, early if there is nothing more to see. */
async function finish() {
  await writeFile(`${OUT}/diary.txt`, [...diary, ...(site?.requests ?? []).filter((l) => l.includes('relay')).map((l) => `site: ${l}`)].join('\n'));
  if (server) console.log(server.said.slice(-14).map((l) => `  server: ${l.slice(0, 200)}`).join('\n'));
  if (relay) console.log(relay.said.slice(-14).map((l) => `  relay: ${l.slice(0, 200)}`).join('\n'));
  for (const p of [a, b]) await p.close();
  await site?.stop();
  relay?.child.kill();
  server?.child.kill();
  if (ears?.said && !ears.later) {
    const heard = await ears.judge(parts.replaceAll(',', '-'));
    check('the music is followed to the end', heard.heard.followed > 20 * 0.8 * heard.seconds);
    check('nothing is missing in the sound, and nothing comes twice', heard.holes.length + heard.breaks.length === 0, [heard.holes.length, heard.breaks.length]);
  }
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
}

const hiding = parts.includes('hidden');
// The first player's line for "uneven": 60 ms each way, 2 Mbit/s, and every ten seconds or so nothing at all;
// from when both are in the room, as the page itself would take minutes to come through it
let standsUntil = 0, uneven = false;
createServer((here) => {
  const there = connect(8080, '127.0.0.1');
  for (const [from, to] of [[here, there], [there, here]]) {
    let free = 0;
    from.setNoDelay(true); from.on('error', () => {});
    from.on('close', () => setTimeout(() => to.destroy(), Math.max(0, free - Date.now()) + 200)); // once all has arrived
    from.on('data', (d) => {
      if (!uneven) { to.writable && to.write(d); return; }
      const now = Date.now();
      free = Math.max(free, now, standsUntil) + d.length / 250;
      if (free - now > 500) { from.pause(); setTimeout(() => from.resume(), free - now - 400); }
      setTimeout(() => to.writable && to.write(d), free - now + 60);
    });
  }
}).listen(8082, '127.0.0.1');
if (parts.includes('uneven')) setInterval(() => { standsUntil = Date.now() + 500 + Math.random() * 2500; }, 11000);
const a = await player(first, 'Anna', parts.includes('uneven') ? 8082 : 8080), b = await player(hiding ? 'played' : second, 'Bert', 8081);
// A map of the first one's own: one of the game's under another name, dropped on the page
const ownMap = parts.includes('map') || parts.includes('battle');
const BATTLE = `
procedure OnTick;
var H, X, Y, I, A, B: Integer;
begin
  if States.GameTime mod 300 <> 100 then Exit;
  H := States.ClosestHouse(0, 1, 1, -1);
  if H <= 0 then Exit;
  X := States.HousePositionX(H);
  Y := States.HousePositionY(H);
  for I := 0 to 2 do begin
    A := Actions.GiveGroup(0, 16 + I, X - 6, Y + 5 + I * 3, 2, 8, 4);
    B := Actions.GiveGroup(1, 16 + I, X + 6, Y + 5 + I * 3, 6, 8, 4);
    if (A > 0) and (B > 0) then begin
      Actions.GroupOrderAttackUnit(A, States.GroupMember(B, 0));
      Actions.GroupOrderAttackUnit(B, States.GroupMember(A, 0));
    end;
  end;
end;
`;
if (ownMap) {
  const { packs } = JSON.parse(await readFile('/w/site/manifest.json', 'utf8'));
  const files = [];
  for (const pack of packs) for (const f of pack.files) {
    if (!f.path.startsWith('MapsMP/A New Dawn/')) continue;
    const data = (await readFile(`/w/site/assets/${pack.sha256}`)).subarray(f.offset, f.offset + f.size);
    files.push({ path: f.path.replaceAll('A New Dawn', 'A Field of Ours'), data: new Uint8Array(data) });
  }
  if (parts.includes('battle')) files.push({ path: 'MapsMP/A Field of Ours/A Field of Ours.script', data: new TextEncoder().encode(BATTLE) });
  const zip = Buffer.from(await (await writeZip(files)).arrayBuffer()).toString('base64');
  await a.evaluate((zip) => {
    DataTransferItem.prototype.webkitGetAsEntry = () => null; // WebKit's cannot be read of a file that is made up
    const d = new DataTransfer();
    d.items.add(new File([Uint8Array.from(atob(zip), (c) => c.charCodeAt(0))], 'map.zip'));
    document.getElementById('game').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
  }, zip);
  check('the first brings in a map of their own', await until(() => a.log.some((l) => l.startsWith('[files] opened')), 20000, 200));
  await a.shot('0-own-map');
  await a.evaluate(() => { for (const x of document.querySelectorAll('.notice button, .question button')) x.click(); });
}
if (parts.includes('pictures')) await Promise.all([a.shot('0-menu'), b.shot('0-menu')]);
for (const p of [a, b]) {
  await p.click(512, 395, 2500); // Multiplayer
  await p.click(753, 85);        // the name
  await p.key('Control+A');
  await p.type(p.name);
  await p.shot('1-servers');
}
/** Types into a line of the menus as each does it: a phone with its keyboard up, which must not cover the line. */
async function into(p, [x, y], bottom, text, picture) {
  if (p.phone && parts.includes('keyboard')) {
    check(`${p.name}: the keyboard is up, and "${text}" goes in above it`, await p.keyboard() && p.clear(bottom)[0], p.clear(bottom));
    await sleep(300);
  }
  await p.click(x, y);
  await p.type(text);
  if (picture) await p.shot(picture);
}
const away = async (p) => { if (p.phone && parts.includes('keyboard')) check(`${p.name}: and down again`, !await p.keyboard()); };
const line = (p) => p.phone ? [300, 277] : [300, 707];
const row = (p, i) => (p.phone ? 366 : 131) + (i - 1) * 23 + 10;
// The first opens the room, the second finds them in it
await a.click(300, 275);
if (parts.includes('pictures')) await a.shot('2-chosen');
await a.click(835, 735, 3000);
if (parts.includes('keyboard')) {
  await a.click(375, 738);                                   // "Room settings"
  const top = a.phone ? 100 : 250;
  await into(a, [562, top + 130], top + 140, 'river', '2-password');
  await away(a);
  await a.click(470, top + 315, 1500);
}
await b.click(470, 735, 3000); // the list anew
await b.click(300, 275);
await b.shot('2-chosen');
await b.click(835, 735, 3000);
if (parts.includes('keyboard')) {
  const top = b.phone ? 100 : 250;
  await into(b, [440, top + 80], top + 90, 'river', '2-asked');
  await away(b);
  await b.click(522, top + 125, 3000);
}
if (!check('both are connected', /^ok 2/.test(await health()), await health())) {
  for (const p of [a, b]) await p.shot('3-not-together');
  await finish();
}
uneven = parts.includes('uneven');
await into(a, line(a), 291, 'Hello Bert');
await a.key('Enter');
await sleep(1500);
if (parts.includes('pictures')) {
  await b.click(...line(b));
  await b.type('Hello Anna');
  await b.key('Enter');
  await sleep(1500);
  await a.shot('3-chat');
}
await b.shot('3-chat');
const LONG = 'Shall we meet at the river, or behind the hills?';
if (parts.includes('keyboard')) {
  await into(b, line(b), 291, LONG);
  await b.key('Enter');
  await sleep(1500);
  await b.shot('3-chat-keyboard');
  await away(b);
  await a.shot('3-chat-keyboard');
  await away(a);
  if (a.phone) {
    // The last place's list opens upwards. It can be opened once those before it are closed: "Closed", "All"
    await a.click(120, row(a, 3)); await a.shot('3-list-first');
    await a.click(205, row(a, 3) + 40);
    await a.click(120, row(a, 12)); await a.shot('3-list-last');
    await a.click(120, row(a, 12));
  }
}
// The first chooses a map; both press the button below
await a.click(850, 150, 1500); // the list of maps
// A phone's screen stays on with others in the room already (screen.mjs has the rest)
const keptOn = async (where) => { for (const p of [a, b]) if (p.phone && parts.includes('screen')) check(`${p.name}: the phone's screen stays on ${where}`, await p.evaluate(() => (globalThis.kmrScreen ? kmrScreen.on : false)), await p.evaluate(() => globalThis.kmrScreen?.counts)); };
await keptOn('in the room');
await a.click(700, ownMap ? 193 : 210, 2000);
await a.shot('4-map');
if (ownMap) {
  await b.shot('4-map');
  await b.click(860, 178, 1500);  // "Download map"
  check('the second gets the map', await until(() => b.log.some((l) => /kept .*MapsDL|MapsDL.*Field of Ours/.test(l)), 30000, 250));
  await b.shot('4-map-here');
}
if (parts.includes('signal')) for (const [p, i] of [[a, 1], [b, 2]]) {
  await p.click(455, row(p, i), 1200); // the list of teams
  await p.click(430, row(p, i) + 40, 1200);
  await p.shot('4-team');
}
await b.click(610, 738, 1500);
await b.shot('5-ready');
if (parts.includes('pictures')) {
  await a.shot('5-ready');
  if (parts === 'pictures') await finish();
}
await a.click(610, 738, 3000);
for (const p of [a, b]) if (!check(`${p.name}: the game has begun`, await until(p.playing, 90000, 250))) await finish();
await sleep(3000);
if (b.phone) b.sized(await b.tell());

/** Both games are where they should be: near each other, and `more` ticks on. */
async function together(what, before = [0, 0], more = 1) {
  const t = await Promise.all([a.tell(), b.tell()]);
  const at = t.map((x) => x?.tick ?? -1);
  check(`${what}: the same game goes on for both`, Math.abs(at[0] - at[1]) < 40 && at.every((x, i) => x >= before[i] + more) && a.playing() && b.playing(), at);
  return at;
}

/** A road, and a house where there is room for it. */
async function orders(p) {
  let t = await p.tell();
  if (p.phone) return void await p.shot('6-phone'); // building with fingers: fingers.mjs
  const [x, y] = t.controls, was = t;
  await p.click(26, 390);                                    // the page for building
  await p.click(x + 9 + 16, y + 124 + 16);                   // roads
  await p.pull([590, 500], [790, 500]);
  // Counted at once: on a busy machine the builders have dug the road by the time the house is there
  const roads = await until(async () => { const { fieldPlans } = await p.tell(); return fieldPlans > was.fieldPlans && fieldPlans; }, 25000, 200);
  let house = false;
  for (const [mx, my] of [[420, 520], [820, 380], [420, 300], [860, 560], [640, 650], [340, 420]]) {
    t = await p.tell();
    if (t.tool === 0) await p.click(26, 390);
    await p.click(x + 9 + 16, y + 164 + 16, 400);            // the first house that can be built
    await p.click(mx, my, 1200);
    t = await p.tell();
    if ((house = t.housePlans > was.housePlans)) break;
  }
  await p.shot('6-orders');
  check(`${p.name} plans a road and a house`, house && !!roads, [roads ?? 0, t.housePlans]);
}

// How long each game takes to answer, all the while: one that stands still is given up by the server after 20 seconds
let watching = true;
const slow = { Anna: [], Bert: [] };
const watch = async (p) => {
  while (watching) {
    const t = Date.now();
    const said = await p.tell(60000).catch(() => undefined);
    if (Date.now() - t > 1500) { note(p.name)(`took ${((Date.now() - t) / 1000).toFixed(1)} s to answer`); slow[p.name].push(`${((t - from) / 1000).toFixed(0)}s: ${((Date.now() - t) / 1000).toFixed(1)} s${said ? `, at ${said.tick}` : ', no answer'}`); }
    await sleep(2000);
  }
};
const watches = [watch(a), watch(b)];
await until(async () => (await a.tell()).tick > 0 && (await b.tell()).tick > 0, 30000, 500); // the first save comes before
let at = await together('at the start');
await keptOn('in the game');
// The second was not there yet for the first line. Either has less than this if one of the two sentences is missing
if (parts.includes('keyboard')) for (const [p, least] of [[a, 140], [b, 100]]) {
  const { said } = await p.tell();
  check(`${p.name} has read what was said in the room`, said >= least, said);
}
if (ears) await ears.start();
const slower = /\bslow(\d+)\b/.exec(parts);
if (slower) await a.slower(+slower[1]);
if (parts.includes('stalls')) await a.evaluate(STALLS, { times: [300, 1000, 2700, 4500], every: 15000 });
if (parts.includes('play')) {
  await Promise.all([orders(a), orders(b)]);
  at = await together('after the orders', at, 30);
  const steps = Math.max(1, Math.round(+seconds / 30));
  if (parts.includes('moves')) (async () => {
    for (let i = 0; watching; i++) { await a.hold(['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'][i % 4], 1200).catch(() => {}); await sleep(1500); }
  })();
  for (let i = 0; i < steps; i++) {
    await sleep(30000);
    if (i % 10 === 9 || i === steps - 1) {
      const now = await together(`after ${(i + 1) * 30} s`, at, 150);
      console.log(`       ${((now[0] - at[0]) / (i % 10 + 1) / 30).toFixed(1)} ticks a second; load ${await load()}; ${(await health()).trim()}`);
      at = now;
    }
  }
}
if (parts.includes('signal')) {
  let t = await b.tell();
  if (check('the phone has a button for signals', !!t.signal, t.signal)) {
    await b.click(...t.signal); t = await b.tell();
    await b.shot('6-signal');
    check('it stays pressed', t.signalling === 1 && t.signals === 0, [t.signalling, t.signals]);
    await b.click(...t.signal); t = await b.tell();
    check('a second tap lets go of it', t.signalling === 0);
    await b.click(...t.signal);
    const [x, y] = [t.size[0] / 2 + 60, t.size[1] / 2 - 40];
    await b.click(x, y, 200);
    // It lasts for a few seconds only
    const seen = await until(async () => { const both = await Promise.all([a.tell(), b.tell()]); return both.every((one) => one.signals === 1) && both; }, 6000, 100);
    check('both see the signal', !!seen, seen && seen.map((one) => one.tick));
    await Promise.all([a.shot('6-signal'), b.shot('6-signal-sent')]);
    t = await b.tell();
    check('and the button is free again', t.signalling === 0);
  }
}
if (parts.includes('pictures') && !a.phone) {
  await a.key('Enter');
  await a.type('Shall we attack together?');
  await a.key('Enter');
  await sleep(1000);
  await a.shot('6-chat');
}
if (parts.includes('windows')) {
  let t = await b.tell();
  const [wide, high] = t.size, { chat, allies } = t, before = (await a.tell()).said;
  const keyboard = () => b.evaluate(() => [getComputedStyle(document.getElementById('touch-bar')).display !== 'none', document.activeElement?.id === 'typed']);
  await b.click(...chat); t = await b.tell();
  let [left, top, right, bottom] = t.window;
  await b.shot('6-chat');
  // A phone's keyboard takes about half of the screen
  check('the chat is on the screen, above the keyboard', right > left && left >= 0 && top >= 0 && right <= wide && bottom - 22 <= Math.max(high * 0.45, 150), [t.window, t.size]);
  check('there is a button for the keyboard', (await keyboard())[0]);
  await b.evaluate(() => { document.getElementById('keyboard').click(); });
  await b.type('Hello Anna'); await b.key('Enter'); await sleep(1500);
  await b.shot('6-chat-said');
  const heard = (await a.tell()).said;
  check('what is typed reaches the other', heard > before + 10, [before, heard]);
  await b.click(left + 32 + 30, bottom - 22 - 14); await b.shot('6-chat-to');
  await b.click(left + 32 + 30, bottom - 22 - 14); // away with the list, or its last line
  await b.click(right - 36, top + 26); t = await b.tell();
  check('the cross closes it, and the keyboard goes', t.window[2] === 0 && String(await keyboard()) === 'false,false', [t.window, await keyboard()]);
  await b.click(...allies); t = await b.tell();
  [left, top, right, bottom] = t.window;
  await b.shot('6-allies');
  check('the players are on the screen', right > left && left >= 0 && top >= 0 && right <= wide && bottom <= high, [t.window, t.size]);
  await b.click(right - 36, top + 26); t = await b.tell();
  check('and the cross closes them', t.window[2] === 0, t.window);
}
if (parts.includes('drop')) {
  cut = true;
  for (const s of lines) s.destroy();
  await sleep(6000);
  const alone = [(await a.tell())?.tick, (await b.tell())?.tick];
  await a.shot('7-alone');
  await b.shot('7-alone');
  check('without the second the first waits', alone[0] < at[0] + 300, [at, alone]);
  cut = false;
  const back = await until(async () => { const t = await b.tell(); return t && t.tick > (alone[1] ?? 0) + 100; }, 90000, 1000);
  await a.shot('8-back');
  await b.shot('8-back');
  if (check('the second finds back', !!back)) at = await together('and then', at, 100);
}
if (parts.includes('locked')) for (const rest of [15, 60]) {
  const [gone, stays, whose, who, other] = parts.includes('lockedhost') ? [a, b, first, 'the first', 'the second'] : [b, a, second, 'the second', 'the first'];
  const kind = PHONES[whose] ? (whose.startsWith('ip') ? 'webkit' : 'chrom') : whose.replace('chromium', 'chrom');
  const all = processes(new RegExp(`ms-playwright/${kind}`, 'i')).map((p) => p.pid);
  const before = [(await gone.tell())?.tick, (await stays.tell())?.tick];
  for (const pid of all) process.kill(pid, 'SIGSTOP');
  await sleep(rest * 1000);
  const alone = (await stays.tell())?.tick;
  await stays.shot(`7-locked-${rest}`);
  check(`${who} is locked for ${rest} s (${all.length} processes); ${other} waits`, all.length > 0 && alone < before[1] + 300, [before, alone]);
  for (const pid of all) process.kill(pid, 'SIGCONT');
  const woke = Date.now();
  const back = await until(async () => { const t = await gone.tell(); return t && t.tick > alone + 50; }, 90000, 1000);
  await a.shot(`8-woken-${rest}`);
  await b.shot(`8-woken-${rest}`);
  if (!check(`${who} finds back after ${rest} s`, !!back, `${((Date.now() - woke) / 1000).toFixed(0)} s later`)) break;
  at = await together('and then', at, 50);
}
if (hiding) {
  const uncover = await b.cover();
  await sleep(2000);
  check('the second looks at another tab', await b.evaluate(() => document.visibilityState) === 'hidden');
  const start = Date.now(), was = (await a.tell()).tick;
  let last = was, slowest = Infinity;
  while (Date.now() - start < +seconds * 1000) {
    await sleep(20000);
    const now = (await a.tell()).tick;
    slowest = Math.min(slowest, (now - last) / 20);
    last = now;
  }
  check('the first plays on at full speed meanwhile', slowest > 9, [slowest, (last - was) / ((Date.now() - start) / 1000)]);
  await uncover();
  await sleep(3000);
  check('and it is seen again', await b.evaluate(() => document.visibilityState) === 'visible');
  at = await together('back at the game', at, 100);
}
/** Leaves the game as a player on a phone does, by its menu. */
async function leave(p) {
  await p.click(...(await p.tell()).tab3);
  const [x, y] = (await p.tell()).controls;
  await p.shot('8-menu');
  await p.click(x + 9 + 90, y + 44 + 175);                   // leave the mission
  await p.shot('8-asks');
  await p.click(x + 9 + 90, y + 44 + 115, 3000);             // yes
  p.sized();
}
if (parts.includes('over') || parts.includes('again')) {
  const inGame = () => b.evaluate(() => document.body.classList.contains('mission'));
  await leave(b);
  check('the second has left', !await inGame() && !b.playing(), [await inGame(), b.playing()]);
  await Promise.all([a.shot('8-left'), b.shot('8-left')]);
  await b.click(235, 723, 2500); await b.shot('8-after');    // the film ends
}
if (parts.includes('again')) {
  await a.shot('8-won');                                     // "You've won!", as nobody else is left
  await a.click(508, 437, 3000);                             // "Victory"
  check('the first has left too', !a.playing());
  await a.click(235, 723, 2500);
  for (const p of [a, b]) { await p.click(235, 723, 3000); await p.shot('A-servers'); } // back to the list of servers
  check('nobody is in a room', await until(async () => /^ok 0/.test(await health()), 15000, 500), await health());
  await a.click(470, 735, 3000); await a.click(300, 275); await a.click(835, 735, 3000);
  await b.click(470, 735, 3000); await b.click(300, 275); await b.click(835, 735, 3000);
  check('both are in a new room', /^ok 2/.test(await health()), await health());
  await a.click(850, 150, 1500); await a.click(700, 210, 2000);
  await b.click(610, 738, 1500); await b.shot('A-ready');
  await a.click(610, 738);
  check('and play again', await until(() => a.playing() && b.playing(), 60000, 250));
  if (b.phone) b.sized(await b.tell());
  await until(async () => (await a.tell()).tick > 50 && (await b.tell()).tick > 50, 45000, 500);
  await together('in the second game', [0, 0], 50);
}
watching = false;
await Promise.race([Promise.all(watches), sleep(5000)]);
if (ears) {
  await ears.stop(a.evaluate);
  console.log(`       effects: ${JSON.stringify(await a.evaluate(() => kmrAudio.engine.stats()))}`);
}
for (const [name, times] of Object.entries(slow)) console.log(`       ${name} took long to answer: ${times.join('; ') || 'never'}`);
await a.shot('9-end');
await b.shot('9-end');
for (const p of [a, b]) {
  // Firefox writes down each line it could not open, and while the connection is cut there are some; WebKit writes
  // down that one broke while it was stopped
  const known = parts.includes('drop') ? /establish a connection to the server at ws:/ : parts.includes('locked') ? /WebSocket connection to .* failed/ : /(?!)/;
  const bad = p.log.filter((l) => /PAGE ERROR|mismatch|exception|error|crash/i.test(l) && !known.test(l) && !/was not kept: Error preparing Blob/.test(l)); // a private window of WebKit's
  check(`${p.name}: no errors`, bad.length === 0, bad.slice(0, 3).join(' | '));
}
await finish();
