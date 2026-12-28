// The page (Docs/WebPort/DESIGN.md 10; work packages P5.1, P5.4, P5.8). It hands the canvas to the
// game's worker, captures input on the main thread and forwards it in order, and carries out what
// the game asks of the page: title, cursors, notices, links, clipboard.
import { KEY_CODES, isBrowserKey } from './keys.ts';
import { TouchInput, onScreenKeyboard, sign } from './touch.ts';
import { AudioEngine } from './audio.ts';
import type { AudioOp } from './audio.ts';
import { MusicPlayer } from './music.ts';
import { Mp2Decoder } from './mp2.ts';
import type { MusicOp } from './music.ts';
import type { StatsReport } from './stats.ts';
import type { SoundMeter } from './meter.ts';
import { asking, question } from './box.ts';
import { Files, dropped } from './files.ts';
import { film } from './film.ts';
import { MOST_FILES, OwnWindow } from './own.ts';
import { Pictures } from './pictures.ts';
import { ScreenOn, screenOf } from './screen.ts';
import { SoundLog } from './soundlog.ts';

if ((globalThis as any).tooOld) throw new Error('This browser is too old for the game'); // index.html says so

// Sound (audio.ts). The engine and its class are reachable from the console and the browser
// tests: kmrAudio.engine.stats(), and kmrAudio.Engine for checks against an OfflineAudioContext
const audio = new AudioEngine();
// Music through the same audio context; a track's end goes back to the game (kmr_music_ended)
const music = new MusicPlayer(() => audio.ctx, (stream) => worker.postMessage({ type: 'musicEnded', stream }), () => audio.input);
(globalThis as any).kmrAudio = { engine: audio, Engine: AudioEngine, music, Music: MusicPlayer, Mp2: Mp2Decoder };

// Shift-state bits and buttons, as KM_WebApp takes them
const SHIFT = 1, ALT = 2, CTRL = 4, LEFT = 8, RIGHT = 16, MIDDLE = 32;
const BUTTON_LEFT = 0, BUTTON_RIGHT = 1, BUTTON_MIDDLE = 2;
// The game's interface needs at least this much room
const MIN_WIDTH = 1024, MIN_HEIGHT = 768;

const canvas = document.getElementById('game') as HTMLCanvasElement;
const status = document.getElementById('status') as HTMLDivElement;
const notices = document.getElementById('notices') as HTMLDivElement;
const worker = new Worker('worker/worker.js', { type: 'module' });

// Game files that come while the game runs (web/worker/later.ts): how far they are, and what the game
// stands still for, unless it is only for a moment
const coming = document.getElementById('coming') as HTMLDivElement;
const waiting = document.getElementById('waiting') as HTMLDivElement;
let waitingTimer = 0;
function showWaiting(name?: string, size = 0): void {
  clearTimeout(waitingTimer);
  if (name === undefined) waiting.textContent = '';
  else waitingTimer = window.setTimeout(() => {
    waiting.textContent = `Downloading ${name}: ${Math.max(0.1, size / 1e6).toFixed(1)} MB`;
  }, waiting.textContent ? 0 : 300);
}

// The canvas fills the window. Its backing size (the size the game draws at) equals its size in
// CSS pixels, as the game's interface does not scale and the browser scales the canvas on dense
// displays (DESIGN.md 10), except where the window is smaller than the interface needs, as on a
// phone: there the backing size is the smallest one of the window's shape that holds 1024 x 768,
// and the browser scales it down to the window
let scale = 1; // backing pixels per CSS pixel
let gameSize = { width: MIN_WIDTH, height: MIN_HEIGHT };
let fixedSize: { width: number; height: number } | undefined; // the speed test's

// A screen for fingers: a phone, a tablet. There the game lays out a mission for them, large enough to be
// hit, and gets them as they are (KM_WebFingers). The game draws that in as many pixels as the display
// has, or nearly, and the results after it. The menus are pages for 1024 x 768, where touch.ts makes a
// mouse of them
const ADDRESS = new URLSearchParams(location.search);
const FINGERS = matchMedia('(pointer: coarse)').matches && !ADDRESS.has('bench');
audio.steady = !FINGERS;
const MISSION = 1, RESULTS = 4; // KMR_VIEW_*
let view = 0;
let dense = 1; // pixels of the canvas to one of the game's
const inFingers = () => FINGERS && (view === MISSION || view === RESULTS) && !fixedSize;

// A phone's screen stays on in a mission that is not paused for long, and as long as the game is
// connected to others
const screen = new ScreenOn(screenOf(document));
Object.assign(globalThis, { kmrScreen: screen }); // for the checks in tests/web/t7
let resting = false, online = false;
const keepScreen = () => screen.want(FINGERS && started && ((view === MISSION && !resting) || online));
// What becomes of the sound, for the project's test server; no other hears of it
const soundLog = new SoundLog(audio, music, () => ({ view: started ? view : 0, online: started && online, film: !!document.querySelector('video') }));
soundLog.onCounting = (on) => worker.postMessage({ type: 'pace', on });
const NEED = 576, NEED_TURNED = 384; // what the side panel needs, and beside the small map (LayoutFingers)
const MOST_PIXELS = 2.4e6;

function fitCanvas(): { width: number; height: number } {
  const cssWidth = Math.max(window.innerWidth, 1);
  const cssHeight = Math.max(window.innerHeight, 1);
  scale = Math.max(1, MIN_WIDTH / cssWidth, MIN_HEIGHT / cssHeight);
  dense = 1;
  if (inFingers()) {
    const small = cssWidth < 590 || cssHeight < 480;
    const upright = view === RESULTS ? Math.max(660, 360 * cssHeight / cssWidth) : 0;
    scale = Math.max(0.95, (small ? (cssWidth > cssHeight ? NEED_TURNED : upright) : NEED) / cssHeight);
    // Whole ones: the game's pictures stay even
    dense = Math.max(1, Math.floor(Math.min(devicePixelRatio / scale + 0.25, Math.sqrt(MOST_PIXELS / (cssWidth * cssHeight)) / scale)));
  }
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
  gameSize = fixedSize ?? { width: Math.round(cssWidth * scale), height: Math.round(cssHeight * scale) };
  for (const c of document.querySelectorAll<HTMLElement>('.pictures')) c.style.cssText = canvas.style.cssText;
  return gameSize;
}

// A position in the game's pixels
const toGame = (v: number) => Math.round(v * scale);
const gameX = (e: { offsetX: number }) => toGame(e.offsetX);
const gameY = (e: { offsetY: number }) => toGame(e.offsetY);

// --- input, in order, sent in batches at most once a task ---
let queue: unknown[] = [];
// ?trace in the address logs every event sent to the game, to see what a gesture becomes
const TRACE = ADDRESS.has('trace');
function send(event: unknown): void {
  if (TRACE) {
    console.log('input', JSON.stringify(event));
    report?.trace(event);
  }
  enqueue(event);
}

function enqueue(event: unknown): void {
  if (queue.length === 0) queueMicrotask(() => {
    worker.postMessage({ type: 'input', events: queue });
    queue = [];
  });
  queue.push(event);
}

const heldKeys = new Set<number>();
let buttons = 0; // LEFT, RIGHT, MIDDLE bits of the buttons held
let started = false;

function shiftOf(e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean }): number {
  return (e.shiftKey ? SHIFT : 0) | (e.altKey ? ALT : 0) | (e.ctrlKey ? CTRL : 0) | buttons;
}

// Ctrl+V is down and its paste event not yet come. Only that paste reaches the game: on Linux a
// middle click pastes the primary selection too, which would leave a Ctrl+V held in the game
let pasteKey = false;

// On the first input, ask once that the browser keep the game's storage when space runs short
// (DESIGN.md 6.3). Browsers offer this only to a secure context (HTTPS or localhost); elsewhere
// the storage stays best-effort. Firefox asks the player
let askedToPersist = false;
function askToPersist(): void {
  if (askedToPersist) return;
  askedToPersist = true;
  navigator.storage?.persist?.().then(
    (granted) => console.log(`persistent storage ${granted ? 'granted' : 'refused'}`),
    () => {},
  );
}

// --- full screen: the game's setting and the browser's state follow each other (work package
// P5.8, sys_fullscreen and kmr_fullscreen). Browsers grant full screen only in answer to the
// player's input, so a request the browser refuses waits for the next click or key ---
let wantFullscreen = ADDRESS.has('fullscreen'); // ?fullscreen: from the first click or key on
function enterFullscreen(): void {
  if (!wantFullscreen || document.fullscreenElement || !document.fullscreenEnabled) return;
  document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(
    // Esc closes the game's menus; where the browser lets a page have it (Chromium, on HTTPS), it leaves
    // full screen only when held (T7b). Elsewhere it leaves full screen, and the game does not see it
    () => (navigator as any).keyboard?.lock?.(['Escape']), () => {}).catch(() => {});
}
// The browser's file window may end full screen, which is not the player's wish: it comes back with
// the next click or touch on the game
let picking = false;
document.addEventListener('fullscreenchange', () => {
  const active = !!document.fullscreenElement;
  if (!active && picking) {
    picking = false;
    return;
  }
  // Leaving by Esc or the touch bar ends the wish; entering by the touch bar makes it the setting
  wantFullscreen = active;
  if (TRACE) console.log('full screen', active);
  if (started) worker.postMessage({ type: 'fullscreen', active });
});

// Each input from the player: what needs the player's own action happens then
function playerInput(): void {
  askToPersist();
  enterFullscreen();
  audio.start();
}

// --- questions (sys_question): a dialog over the game, which gets no input until it is answered.
// Buttons in the desktop's order, as TMsgDlgBtn bits with the modal result each one gives ---
const ANSWERS: { bit: number; label: string; result: number }[] = [
  { bit: 0, label: 'Yes', result: 6 }, { bit: 9, label: 'Yes to all', result: 10 }, { bit: 7, label: 'All', result: 8 },
  { bit: 1, label: 'No', result: 7 }, { bit: 8, label: 'No to all', result: 9 }, { bit: 2, label: 'OK', result: 1 },
  { bit: 5, label: 'Retry', result: 4 }, { bit: 6, label: 'Ignore', result: 5 }, { bit: 4, label: 'Abort', result: 3 },
  { bit: 3, label: 'Cancel', result: 2 }, { bit: 11, label: 'Close', result: 11 },
];

async function ask(dialog: number, buttons: number, text: string): Promise<void> {
  releaseAll();
  if (TRACE) console.log('question', JSON.stringify({ dialog, buttons, text }));
  const answer = await question(text, ANSWERS.filter((x) => buttons & (1 << x.bit)).map((a) => [a.label, a.result]));
  if (TRACE) console.log('answer', JSON.stringify({ dialog, answer }));
  worker.postMessage({ type: 'dialogResult', dialog, answer });
}

// --- saves, replays and maps as files (files.ts; work package P6.6): those the player chooses, and
// those dropped on the page, which the browser would open in the game's place ---
const files = new Files({
  post: (m) => worker.postMessage(m),
  opening: releaseAll,
  picking: (open) => { picking = open; },
  notice: (text) => showNotice(text, 1),
});
// The player's own installation as the source of the game's files (own.ts; work package P5.7): ?own
// in the address; ?own=again asks for the folder even if its files are here
const own = new OwnWindow((chosen) => worker.postMessage({ type: 'ownAnswer', files: chosen }));
window.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = (started && !asking()) || own.waiting ? 'copy' : 'none';
});
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  if (!own.waiting && (!started || asking())) return;
  const take = own.waiting ? dropped(e.dataTransfer, MOST_FILES).then((chosen) => own.chosen(chosen)) : dropped(e.dataTransfer).then((chosen) => files.examine(chosen));
  take.catch((error) => showNotice(`The files could not be read: ${error?.message ?? error}`, 1));
});

// --- leaving (sys_leave_warning): the browser asks before closing a page with a game in progress
let warned = false;
const holdPage = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = '';
};

window.addEventListener('keydown', (e) => {
  if (!started || asking() || isBrowserKey(e)) return;
  playerInput();
  // Ctrl+V reaches the game after the paste event has brought the text (DESIGN.md 10)
  if (e.ctrlKey && e.code === 'KeyV') {
    pasteKey = true;
    return;
  }
  const vk = KEY_CODES[e.code];
  e.preventDefault();
  if (vk !== undefined) {
    heldKeys.add(vk);
    send({ kind: 'keyDown', vk, shift: shiftOf(e), isFirst: !e.repeat });
  }
  // Text: a single character typed without Ctrl or Meta
  if (!e.ctrlKey && !e.metaKey && [...e.key].length === 1)
    send({ kind: 'char', codepoint: e.key.codePointAt(0) });
});

window.addEventListener('keyup', (e) => {
  if (!started || asking() || isBrowserKey(e)) return;
  const vk = KEY_CODES[e.code];
  e.preventDefault();
  if (e.code === 'KeyV') pasteKey = false;
  if (vk !== undefined && heldKeys.delete(vk))
    send({ kind: 'keyUp', vk, shift: shiftOf(e) });
});

window.addEventListener('paste', (e) => {
  if (!started) return;
  e.preventDefault();
  if (!pasteKey) return;
  pasteKey = false;
  send({ kind: 'paste', text: e.clipboardData?.getData('text/plain') ?? '' });
  heldKeys.add(KEY_CODES.KeyV);
  send({ kind: 'keyDown', vk: KEY_CODES.KeyV, shift: CTRL | buttons, isFirst: true });
});

const buttonOf = (b: number) => (b === 0 ? BUTTON_LEFT : b === 2 ? BUTTON_RIGHT : b === 1 ? BUTTON_MIDDLE : -1);
const maskOf = (b: number) => (b === 0 ? LEFT : b === 2 ? RIGHT : b === 1 ? MIDDLE : 0);

// --- touch: gestures become mouse input (touch.ts) ---
const touchButtons = {
  left: [BUTTON_LEFT, LEFT], right: [BUTTON_RIGHT, RIGHT], middle: [BUTTON_MIDDLE, MIDDLE],
} as const;
// The game scrolls the map while the pointer rests within 4 pixels of a screen edge
// (KM_Viewport, SCROLL_FLEX); a finger lifted there would leave it scrolling
const EDGE = 8;

const touch = new TouchInput({
  down(b, x, y) {
    const [button, mask] = touchButtons[b];
    buttons |= mask;
    send({ kind: 'mouseDown', button, shift: buttons, x: toGame(x), y: toGame(y) });
  },
  up(b, x, y) {
    const [button, mask] = touchButtons[b];
    if ((buttons & mask) === 0) return;
    buttons &= ~mask;
    send({ kind: 'mouseUp', button, shift: buttons, x: toGame(x), y: toGame(y) });
  },
  move(x, y) {
    send({ kind: 'mouseMove', shift: buttons, x: toGame(x), y: toGame(y) });
  },
  wheel(steps, x, y) {
    send({ kind: 'wheel', shift: buttons, steps, x: toGame(x), y: toGame(y) });
  },
  lifted(x, y) {
    const gx = toGame(x), gy = toGame(y);
    const ix = Math.min(Math.max(gx, EDGE), gameSize.width - 1 - EDGE);
    const iy = Math.min(Math.max(gy, EDGE), gameSize.height - 1 - EDGE);
    if (ix !== gx || iy !== gy) send({ kind: 'mouseMove', shift: buttons, x: ix, y: iy });
  },
});

// Buttons a touch screen lacks, the on-screen keyboard and full screen; they appear with the
// first touch
const touchBar = document.getElementById('touch-bar') as HTMLDivElement;
touchBar.append(onScreenKeyboard(send, () => {}));
// Started from the home screen it has the whole screen already (app.webmanifest)
if (document.fullscreenEnabled && !matchMedia('(display-mode: fullscreen)').matches) {
  const full = document.createElement('button');
  full.id = 'full';
  // Four corners
  full.append(sign('M2 2h8v3h-5v5h-3z M16 2h8v8h-3v-5h-5z M2 14h3v5h5v3h-8z M21 14h3v8h-8v-3h5z'));
  full.title = 'Full screen';
  full.addEventListener('pointerdown', (e) => e.preventDefault());
  full.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else {
      wantFullscreen = true;
      enterFullscreen();
    }
  });
  touchBar.append(full);
}

// In a mission on a screen for fingers
const FINGER_DOWN = 0, FINGER_MOVE = 1, FINGER_UP = 2, FINGER_LOST = 3, FINGER_NOW = 4;
const fingers = new Set<number>();
function finger(phase: number, e: { pointerId: number; offsetX: number; offsetY: number; timeStamp: number }): void {
  send({ kind: 'finger', phase, id: e.pointerId, x: gameX(e), y: gameY(e), at: performance.timeOrigin + e.timeStamp });
  tellUntil = performance.now() + TOLD_AFTER_MS;
  if (drawnAt.length === 0) {
    drawnAt.push(performance.now());
    requestAnimationFrame(tellTime);
  }
}
// A finger is held, or a tap stays the only one, when nothing else is heard of it for a while. The game can not tell by
// its own clock: a slow picture keeps it from hearing. So the page tells it until when all is told that the fingers did.
// That is three of the page's own pictures ago: after it has stood still itself, the browser hands on in turns what waited
const TOLD_AFTER_MS = 1000; // the game waits for a second tap (KM_InterfaceGamePlay.fingers.web.inc)
let drawnAt: number[] = [], tellUntil = 0;
function tellTime(): void {
  const now = performance.now();
  if (fingers.size > 0) tellUntil = now + TOLD_AFTER_MS;
  drawnAt.push(now);
  if (drawnAt.length > 3) {
    const told = drawnAt.shift()!;
    enqueue({ kind: 'finger', phase: FINGER_NOW, id: -1, x: 0, y: 0, at: performance.timeOrigin + told });
    if (told > tellUntil) { drawnAt = []; return; }
  }
  requestAnimationFrame(tellTime);
}
function loseFingers(): void {
  for (const id of fingers) finger(FINGER_LOST, { pointerId: id, offsetX: 0, offsetY: 0, timeStamp: performance.now() });
  fingers.clear();
}

canvas.addEventListener('pointerdown', (e) => {
  if (!started) return;
  playerInput();
  if (e.pointerType === 'touch') {
    // No focus change: the on-screen keyboard stays up while the player taps the game
    e.preventDefault();
    document.body.classList.add('touch');
    if (inFingers()) {
      fingers.add(e.pointerId);
      finger(FINGER_DOWN, e);
      return;
    }
    touch.down(e.pointerId, e.offsetX, e.offsetY);
    return;
  }
  const button = buttonOf(e.button);
  if (button < 0) return;
  e.preventDefault();
  canvas.focus();
  canvas.setPointerCapture(e.pointerId); // the release arrives even outside the canvas
  buttons |= maskOf(e.button);
  send({ kind: 'mouseDown', button, shift: shiftOf(e), x: gameX(e), y: gameY(e) });
});

canvas.addEventListener('pointerup', (e) => {
  if (!started) return;
  // On touch, browsers count the release as the player's action that may start audio
  audio.start();
  if (fingers.delete(e.pointerId)) return finger(FINGER_UP, e);
  if (e.pointerType === 'touch') return touch.up(e.pointerId, false);
  const button = buttonOf(e.button);
  if (button < 0 || (buttons & maskOf(e.button)) === 0) return;
  buttons &= ~maskOf(e.button);
  send({ kind: 'mouseUp', button, shift: shiftOf(e), x: gameX(e), y: gameY(e) });
});

canvas.addEventListener('pointercancel', (e) => {
  if (!started) return;
  if (fingers.delete(e.pointerId)) finger(FINGER_LOST, e);
  else if (e.pointerType === 'touch') touch.up(e.pointerId, true);
});

canvas.addEventListener('pointermove', (e) => {
  if (!started) return;
  if (fingers.has(e.pointerId)) {
    // When the page has stood still, the browser has joined all moves meanwhile into one, with the time of the last
    const all = e.getCoalescedEvents?.() ?? [];
    if (all.length > 1 && e.timeStamp - all[0].timeStamp > 50) for (const one of all.slice(0, -1))
      finger(FINGER_MOVE, { pointerId: e.pointerId, offsetX: e.offsetX + one.clientX - e.clientX, offsetY: e.offsetY + one.clientY - e.clientY, timeStamp: one.timeStamp });
    return finger(FINGER_MOVE, e);
  }
  if (e.pointerType === 'touch') return touch.move(e.pointerId, e.offsetX, e.offsetY);
  send({ kind: 'mouseMove', shift: shiftOf(e), x: gameX(e), y: gameY(e) });
});

// One step per 100 pixels, wheel-up positive as on Windows (DESIGN.md 10)
let wheelPixels = 0;
canvas.addEventListener('wheel', (e) => {
  if (!started) return;
  e.preventDefault();
  const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
  wheelPixels -= e.deltaY * scale;
  const steps = Math.trunc(wheelPixels / 100);
  if (steps !== 0) {
    wheelPixels -= steps * 100;
    send({ kind: 'wheel', shift: shiftOf(e), steps, x: gameX(e), y: gameY(e) });
  }
}, { passive: false });

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// In Safari a finger that comes in from the side of the screen goes back to the page before, and out of the game, with
// no question asked. A touch that begins there is the game's alone; the pointer events still tell of it
const SIDE = 30;
canvas.addEventListener('touchstart', (e) => {
  if (e.cancelable && [...e.changedTouches].some((t) => t.clientX < SIDE || t.clientX > innerWidth - SIDE)) e.preventDefault();
}, { passive: false });

// Losing focus releases every held key and button first (DESIGN.md 10)
function releaseAll(): void {
  touch.cancel();
  loseFingers();
  for (const vk of heldKeys) send({ kind: 'keyUp', vk, shift: 0 });
  heldKeys.clear();
  for (const [mask, button] of [[LEFT, BUTTON_LEFT], [RIGHT, BUTTON_RIGHT], [MIDDLE, BUTTON_MIDDLE]]) {
    if (buttons & mask) {
      buttons &= ~mask;
      send({ kind: 'mouseUp', button, shift: buttons, x: -1, y: -1 });
    }
  }
}

window.addEventListener('blur', () => {
  if (!started) return;
  releaseAll();
  send({ kind: 'focus', active: false });
});
window.addEventListener('focus', () => started && send({ kind: 'focus', active: true }));
document.addEventListener('visibilitychange', () => {
  if (started && document.hidden) releaseAll();
  worker.postMessage({ type: 'visibility', visible: !document.hidden });
  screen.again();
});
window.addEventListener('pointerdown', () => screen.again(), { capture: true, passive: true });
function resized(): { width: number; height: number } {
  const s = fitCanvas();
  if (started) worker.postMessage({ type: 'resize', ...s, dense });
  return s;
}
window.addEventListener('resize', resized);

// --- counters (?stats) and the speed test (?bench), for tests: trial T7, stats.ts and bench.ts ---
const BENCH = ADDRESS.has('bench') ? new Set((ADDRESS.get('bench') || 'button').split(',')) : undefined;
const hears = !BENCH || BENCH.has('sound'); // the speed test has counters of its own
let report: StatsReport | undefined;
let meter: SoundMeter | undefined;
async function count(): Promise<void> {
  if (!BENCH && !ADDRESS.has('stats')) return;
  Object.assign(globalThis, { kmrWorker: worker }); // for the checks in tests/web/t7
  const [{ StatsReport }, { SoundMeter }] = await Promise.all([import('./stats.ts'), import('./meter.ts')]);
  meter = new SoundMeter(audio);
  Object.assign(globalThis, { kmrMeter: meter });
  const sound: unknown[] = []; // a line for each report; the speed test has one for each of its parts
  report = new StatsReport(BENCH ? 'bench' : 'stats', () => {
    const now = BENCH ? undefined : meter!.take();
    if (now) sound.push(now);
    if (sound.length > 40) sound.shift();
    return { size: gameSize, audio: audio.stats(), sound: BENCH ? undefined : sound };
  });
}
async function bench(): Promise<void> {
  if (!BENCH || !report || !meter) return;
  const { runBench } = await import('./bench.ts');
  await runBench({
    worker, send, report, meter, sound: { audio, music, log: soundLog }, options: BENCH, begin: playerInput,
    size(fixed) {
      fixedSize = fixed;
      return resized();
    },
  });
}

// --- what the game asks of the page ---
const cursors = new Map<number, string>();

function cursorCss(width: number, height: number, hotX: number, hotY: number, rgba: Uint8ClampedArray): string {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  c.getContext('2d')!.putImageData(new ImageData(rgba, width, height), 0, 0);
  return `url(${c.toDataURL('image/png')}) ${hotX} ${hotY}, default`;
}

function showNotice(text: string, kind: number, buttons?: [string, () => void][]): void {
  const box = document.createElement('div');
  box.className = `notice notice-${kind}`;
  box.textContent = text;
  for (const [label, press] of buttons ?? [['OK', () => box.remove()] as const]) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = press;
    box.append(button);
  }
  notices.append(box);
}
const RELOAD: [string, () => void] = ['Reload', () => location.reload()];
const REPORT: [string, () => void] = ['Save report', () => worker.postMessage({ type: 'crashReport' })];

// A link of the game's, or one of its files
function openTab({ url, file, name }: { url?: string; file?: Blob; name?: string }): void {
  if (url === 'source') url = document.querySelector<HTMLLinkElement>('link[rel=code-repository]')!.href;
  if (url) window.open(url, '_blank', 'noopener');
  if (!file) return;
  const at = URL.createObjectURL(file);
  // A browser that opens no tab may still save it
  if (!window.open(at, '_blank')) saveAs(at, name!);
  setTimeout(() => URL.revokeObjectURL(at), 60000);
}

function saveAs(address: string, name: string): void {
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  link.click();
}

async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Outside a secure context there is no clipboard API; the older way needs the page's focus
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    canvas.focus();
  }
}

const pictures = new Pictures(canvas, worker);

worker.onmessage = (ev: MessageEvent) => {
  clearTimeout(silent);
  const m = ev.data;
  switch (m.type) {
    case 'status': status.textContent = m.text; break;
    case 'later': coming.textContent = m.percent < 100 ? `Downloading: ${m.percent}%` : ''; break;
    case 'waiting': showWaiting(m.name, m.size); break;
    case 'ahead': if (m.on) pictures.begin(); else pictures.end(m.at); break;
    case 'picture': pictures.take(m); break;
    case 'started':
      started = true;
      sessionStorage.removeItem('kmr-again');
      status.remove();
      canvas.focus();
      // So that the page can start without a connection (sw.ts). Not where the game is measured
      if (!report) navigator.serviceWorker?.register('sw.js').then((r) => r.active?.postMessage('renew')).catch(() => {});
      void bench();
      break;
    case 'stats': report?.update(m); break;
    case 'title': document.title = m.text; break;
    case 'cursorDefine': cursors.set(m.id, cursorCss(m.width, m.height, m.hotX, m.hotY, m.rgba)); break;
    case 'cursor': canvas.style.cursor = cursors.get(m.id) ?? 'default'; break;
    case 'notice': showNotice(m.text, m.kind, m.reload && [RELOAD]); break;
    case 'view': {
      const was = inFingers();
      view = m.view;
      document.body.classList.toggle('mission', inFingers());
      document.body.classList.toggle('results', view === RESULTS);
      document.body.classList.toggle('typing', m.typing);
      if (inFingers() && !m.typing) document.getElementById('typed')?.blur(); // nothing left to type into
      if (was !== inFingers()) { releaseAll(); resized(); }
      keepScreen();
      if (hears) soundLog.look();
      break;
    }
    case 'pace': soundLog.paced(m.pace); break;
    case 'resting': resting = m.on; keepScreen(); break;
    case 'vibrate': navigator.vibrate?.(m.ms); break;
    case 'film': film(m, (number, late) => worker.postMessage({ type: 'filmEnded', number, late }), () => audio.shared()); break;
    case 'openUrl': openTab(m); break;
    case 'clipboard': writeClipboard(m.text); break;
    case 'audio':
      for (const op of m.ops as (AudioOp | MusicOp)[]) {
        if (op.op.startsWith('music')) {
          if (TRACE) console.log('music', JSON.stringify({ ...op, data: undefined }));
          music.apply(op as MusicOp);
        }
        else audio.apply(op as AudioOp);
      }
      break;
    case 'question': void ask(m.dialog, m.buttons, m.text); break;
    case 'openFiles': void files.pick(); break;
    case 'ownAsk': own.ask(m.site, m.said); break;
    case 'ownProgress': own.progress(m.part); break;
    case 'ownReport': own.report(m.said); break;
    case 'ownDone': own.close(); break;
    case 'importPlan': void files.plan(m); break;
    case 'importDone': files.done(m); break;
    case 'askRemove': void files.remove(m.path); break;
    // Graphics of the player's own have come in or gone out: the game takes them up when it starts
    case 'again': if (!warned) location.reload(); break;
    case 'downloadComes': files.busy('Saving...'); break;
    case 'download': files.download(m); break;
    case 'downloadFailed': files.downloadFailed(m); break;
    case 'fullscreen':
      wantFullscreen = m.enable;
      if (m.enable) enterFullscreen();
      else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      break;
    case 'leaveWarning':
      if (TRACE) console.log('leave warning', m.enable);
      warned = m.enable;
      if (m.enable) window.addEventListener('beforeunload', holdPage);
      else window.removeEventListener('beforeunload', holdPage);
      break;
    case 'online':
      online = m.on;
      stayAwake(online);
      keepScreen();
      if (hears) soundLog.look();
      break;
    case 'crash':
      started = false;
      keepScreen();
      window.removeEventListener('beforeunload', holdPage); // there is nothing left to lose
      showNotice(m.started ? 'The game stopped with an error.' : `The game could not start: ${m.text}`, 2, [REPORT, RELOAD]);
      break;
    case 'stopped':
      showNotice(`The game has stopped: ${m.reason}.`, 0);
      started = false;
      keepScreen();
      break;
  }
};

// While it saves power, Chrome puts a tab to sleep that has been hidden and silent for five minutes and has much to
// do, and the others in the game would wait for it. A lock keeps it awake if the page holds it; one of the worker's
// does not (Docs/WebPort/trials/T8.md). There are none at an address that is not secure
let sleepy: (() => void) | undefined;
function stayAwake(on: boolean): void {
  sleepy?.();
  sleepy = undefined;
  if (!on) return;
  const over = new Promise<void>((ok) => { sleepy = ok; });
  navigator.locks?.request(`kmr-online-${Math.random()}`, () => over).catch(() => {});
}

// The worker's files may fail to load as well: an error without a message (all others come from the worker
// itself), or no word from it at all
const again = () => (globalThis as any).again();
const silent = setTimeout(again, 8000);
worker.onerror = (e) => { if (!started && !e.message) again(); };

await count();
const offscreen = canvas.transferControlToOffscreen();
worker.postMessage({
  type: 'start', canvas: offscreen, ...fitCanvas(), fingers: FINGERS, own: ADDRESS.get('own') ?? undefined,
  stats: report && {
    bench: !!BENCH, dry: BENCH?.has('dry'), slow: BENCH?.has('slow'),
    // ?echo: a connection to the server that lives as long as the page (trial T7 item a)
    echo: ADDRESS.has('echo') ? new URL('echo', location.href.replace(/^http/, 'ws')).href : undefined,
  },
}, [offscreen]);
