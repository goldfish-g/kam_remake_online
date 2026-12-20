// The page (Docs/WebPort/DESIGN.md 10; work packages P5.1, P5.4, P5.8). It hands the canvas to the
// game's worker, captures input on the main thread and forwards it in order, and carries out what
// the game asks of the page: title, cursors, notices, links, clipboard.
import { KEY_CODES, BROWSER_KEYS } from './keys.ts';

// Shift-state bits and buttons, as KM_WebApp takes them
const SHIFT = 1, ALT = 2, CTRL = 4, LEFT = 8, RIGHT = 16, MIDDLE = 32;
const BUTTON_LEFT = 0, BUTTON_RIGHT = 1, BUTTON_MIDDLE = 2;
// The game's interface needs at least this much room
const MIN_WIDTH = 1024, MIN_HEIGHT = 768;

const canvas = document.getElementById('game') as HTMLCanvasElement;
const status = document.getElementById('status') as HTMLDivElement;
const notices = document.getElementById('notices') as HTMLDivElement;
const worker = new Worker('worker/worker.js', { type: 'module' });

const size = () => ({
  width: Math.max(window.innerWidth, MIN_WIDTH),
  height: Math.max(window.innerHeight, MIN_HEIGHT),
});

// The canvas's backing size equals its size in CSS pixels: the game's interface does not scale,
// and the browser scales the canvas on dense displays (DESIGN.md 10)
function fitCanvas(): { width: number; height: number } {
  const s = size();
  canvas.style.width = `${s.width}px`;
  canvas.style.height = `${s.height}px`;
  return s;
}

// --- input, in order, sent in batches at most once a task ---
let queue: unknown[] = [];
function send(event: unknown): void {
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

window.addEventListener('keydown', (e) => {
  if (!started || BROWSER_KEYS.has(e.code)) return;
  // Ctrl+V reaches the game after the paste event has brought the text (DESIGN.md 10)
  if (e.ctrlKey && e.code === 'KeyV') return;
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
  if (!started || BROWSER_KEYS.has(e.code)) return;
  const vk = KEY_CODES[e.code];
  e.preventDefault();
  if (vk !== undefined && heldKeys.delete(vk))
    send({ kind: 'keyUp', vk, shift: shiftOf(e) });
});

window.addEventListener('paste', (e) => {
  if (!started) return;
  e.preventDefault();
  send({ kind: 'paste', text: e.clipboardData?.getData('text/plain') ?? '' });
  heldKeys.add(KEY_CODES.KeyV);
  send({ kind: 'keyDown', vk: KEY_CODES.KeyV, shift: CTRL | buttons, isFirst: true });
});

const buttonOf = (b: number) => (b === 0 ? BUTTON_LEFT : b === 2 ? BUTTON_RIGHT : b === 1 ? BUTTON_MIDDLE : -1);
const maskOf = (b: number) => (b === 0 ? LEFT : b === 2 ? RIGHT : b === 1 ? MIDDLE : 0);

canvas.addEventListener('pointerdown', (e) => {
  if (!started) return;
  const button = buttonOf(e.button);
  if (button < 0) return;
  e.preventDefault();
  canvas.focus();
  canvas.setPointerCapture(e.pointerId); // the release arrives even outside the canvas
  buttons |= maskOf(e.button);
  send({ kind: 'mouseDown', button, shift: shiftOf(e), x: e.offsetX, y: e.offsetY });
});

canvas.addEventListener('pointerup', (e) => {
  if (!started) return;
  const button = buttonOf(e.button);
  if (button < 0 || (buttons & maskOf(e.button)) === 0) return;
  buttons &= ~maskOf(e.button);
  send({ kind: 'mouseUp', button, shift: shiftOf(e), x: e.offsetX, y: e.offsetY });
});

canvas.addEventListener('pointermove', (e) => {
  if (!started) return;
  send({ kind: 'mouseMove', shift: shiftOf(e), x: e.offsetX, y: e.offsetY });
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
    send({ kind: 'wheel', shift: shiftOf(e), steps, x: e.offsetX, y: e.offsetY });
  }
}, { passive: false });

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Losing focus releases every held key and button first (DESIGN.md 10)
function releaseAll(): void {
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
});
window.addEventListener('resize', () => {
  const s = fitCanvas();
  if (started) worker.postMessage({ type: 'resize', ...s });
});

// --- what the game asks of the page ---
const cursors = new Map<number, string>();

function cursorCss(width: number, height: number, hotX: number, hotY: number, rgba: Uint8ClampedArray): string {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  c.getContext('2d')!.putImageData(new ImageData(rgba, width, height), 0, 0);
  return `url(${c.toDataURL('image/png')}) ${hotX} ${hotY}, default`;
}

function showNotice(text: string, kind: number): void {
  const box = document.createElement('div');
  box.className = `notice notice-${kind}`;
  box.textContent = text;
  const close = document.createElement('button');
  close.textContent = 'OK';
  close.onclick = () => box.remove();
  box.append(close);
  notices.append(box);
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

worker.onmessage = (ev: MessageEvent) => {
  const m = ev.data;
  switch (m.type) {
    case 'status': status.textContent = m.text; break;
    case 'started':
      started = true;
      status.remove();
      canvas.focus();
      break;
    case 'title': document.title = m.text; break;
    case 'cursorDefine': cursors.set(m.id, cursorCss(m.width, m.height, m.hotX, m.hotY, m.rgba)); break;
    case 'cursor': canvas.style.cursor = cursors.get(m.id) ?? 'default'; break;
    case 'notice': showNotice(m.text, m.kind); break;
    case 'openUrl': window.open(m.url, '_blank', 'noopener'); break;
    case 'clipboard': writeClipboard(m.text); break;
    case 'crash': showNotice(`The game stopped with an error: ${m.text}`, 2); break;
    case 'stopped': showNotice(`The game has stopped: ${m.reason}.`, 0); started = false; break;
    case 'error':
      started = false;
      showNotice(`The game could not run: ${m.message}`, 2);
      console.error(m.message);
      break;
  }
};

const s = fitCanvas();
const offscreen = canvas.transferControlToOffscreen();
worker.postMessage({ type: 'start', canvas: offscreen, ...s }, [offscreen]);
