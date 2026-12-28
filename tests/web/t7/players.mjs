// The players of the multiplayer checks (multi.mjs, many.mjs; Docs/WebPort/trials/T8.md): browsers on a site that has
// a relay, each with the game open, and what a player does with it.
import { execFileSync, spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fingersOn, inFrame } from './inframe.mjs';
import { LAUNCH, OUT, display, engines, pastFilms, realBrowser, savingPower, sleep, undrawn, until } from './lib.mjs';
import { ALOUD, SILENT as UNHEARD } from './ears.mjs';

/** A program of ours beside the site, with what it says, which goes to `note` as well. */
export function start(program, args, cwd, note = () => () => {}) {
  const said = [];
  const child = spawn(program, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { for (const l of String(d).split('\n').filter(Boolean)) { said.push(l); note(program.split('/').at(-1))(l); } });
  child.on('error', (e) => said.push(e.message));
  return { said, child };
}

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
export const PHONES = { open: [832, 604], closed: [411, 754], turned: [860, 380], iphone: [393, 659], 'iphone-turned': [734, 343], ipad: [1180, 746] };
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

/** The processes a process has started, and all that these have. */
const parents = () => execFileSync('ps', ['-eo', 'pid=,ppid=,comm=']).toString().trim().split('\n').map((l) => l.trim().split(/\s+/)).filter(([, , name]) => name !== 'ps').map(([pid, parent]) => [+pid, +parent]);
const children = (of, all = parents()) => all.filter(([, parent]) => parent === of).map(([pid]) => pid);
const descendants = (roots, all = parents()) => roots.flatMap((pid) => [pid, ...descendants(children(pid, all), all)]);

/**
 * Players for these parts of a check. `address`: the site of another machine, with `login` for it; `note` keeps what
 * each one's page says; `ears` hear the first one's sound; `pictures`: how many a second are drawn, by the
 * processor, on phones with Chromium only with `all`; with `undrawn` a player's drawn(false) has the draw calls left
 * out, but for the pictures of the check, and so many pictures a second.
 */
export function company({ parts = '', address, login = {}, note = () => () => {}, ears, pictures = 10, all = false, undrawn: fast }) {
  async function driven(kind, url, heard, aloud, files) {
    const phone = PHONES[kind], engine = /^ip/.test(kind) ? 'webkit' : phone ? 'chromium' : kind;
    // display() hands the game's worker over itself, and Chromium lets no file from nowhere speak to an address of
    // the machine or the house. The game's own files may
    const local = engine === 'chromium' ? ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'] : [];
    const others = new Set(children(process.pid));
    const browser = await engines[engine].launch({ ...LAUNCH[engine], ...(phone && parts.includes('screen') && { headless: false }), args: [...LAUNCH[engine].args ?? [], ...local], ...(ears && (aloud ? ALOUD : UNHEARD)) });
    const root = children(process.pid).filter((pid) => !others.has(pid));
    const page = await browser.newPage({ ...login, ...(phone ? { viewport: { width: phone[0], height: phone[1] }, isMobile: true, hasTouch: true, deviceScaleFactor: parts.includes('pictures') ? 2 : 1 } : { viewport: { width: 1024, height: 768 } }) });
    page.on('console', (m) => heard(m.text()));
    page.on('pageerror', (e) => heard(`PAGE ERROR ${e.message}`));
    if (engine === 'webkit') await inFrame(page);
    if (engine === 'webkit' && phone) await fingersOn(page);
    await page.addInitScript(HOLD);
    if (aloud) await page.addInitScript(ears.notes);
    if (phone) await page.addInitScript(LATE);
    if (phone && parts.includes('keyboard')) await page.addInitScript(KEYBOARD, KEYS[kind]);
    // Drawing is the processor's work here, and two games or more are drawn: a few pictures a second will do
    if (all || !phone || engine === 'webkit') await display(page, pictures, fast);
    if (files) {
      // Before the game comes: a file of the same address that starts nothing
      await page.goto(new URL('manifest.json', url).href);
      await page.evaluate(async (files) => {
        const open = indexedDB.open('kmr-fs', 1);
        open.onupgradeneeded = () => { open.result.createObjectStore('files', { keyPath: 'key' }); open.result.createObjectStore('meta'); };
        const db = await new Promise((ok, no) => { open.onsuccess = () => ok(open.result); open.onerror = () => no(open.error); });
        const tx = db.transaction('files', 'readwrite');
        for (const [path, data] of files) tx.objectStore('files').put({ key: path.toLowerCase(), path, data: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), mtimeMs: Date.now() });
        await new Promise((ok) => { tx.oncomplete = ok; });
        db.close();
      }, files);
    }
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
      phone, page,
      /** The processes of this browser, for a player who is stopped with everything in it. */
      processes: () => descendants(root),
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

  async function player(engine, name, port, files) {
    const log = [];
    const url = `${address ?? `http://127.0.0.1:${port}/`}?trace`;
    const mine = note(name);
    const heard = (l) => { if (log.at(-1) !== l || l.startsWith('[game] fingers')) log.push(l); if (!l.startsWith('[game] fingers')) mine(l); };
    const p = engine === 'played' ? await asPlayed(url, heard) : await driven(engine, url, heard, ears && name === 'Anna', files);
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
      async shot(what) {
        if (ears?.recorder && !ears.said) return;
        if (this.unseen) { await undrawn(p.page, false); await sleep(1500); }
        const t = Date.now(); const why = await p.picture(`${OUT}/multi-${name}-${what}.png`).then(() => '', (e) => `, and there is none: ${e.message.split('\n')[0]}`); mine(`picture ${what} took ${((Date.now() - t) / 1000).toFixed(1)} s${why}`);
        if (this.unseen) await undrawn(p.page, true);
      },
      async drawn(on) { this.unseen = !on; await undrawn(p.page, !on); },
      /** What the game says of itself: its tick, what is planned */
      async tell(ms = 30000) {
        const at = log.length;
        await p.evaluate(() => { theWorker.postMessage({ type: 'scene', steps: 'fingers' }); });
        const line = await until(() => log.slice(at).find((l) => l.startsWith('[game] fingers {')), ms, 25);
        return line ? JSON.parse(line.slice('[game] fingers '.length)) : undefined;
      },
      /** Leaves the game by its menu. */
      async leave() {
        await this.click(...(await this.tell()).tab3);
        const [x, y] = (await this.tell()).controls;
        await this.shot('8-menu');
        await this.click(x + 9 + 90, y + 44 + 175);                 // leave the mission
        await this.shot('8-asks');
        await this.click(x + 9 + 90, y + 44 + 115, 3000);           // yes
        p.sized();
      },
      // The page asks before it is left only while a game is on
      playing: () => log.filter((l) => l.startsWith('leave warning')).at(-1) === 'leave warning true',
    };
  }
  return player;
}
