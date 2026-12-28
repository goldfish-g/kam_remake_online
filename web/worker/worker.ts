// The game's worker (Docs/WebPort/DESIGN.md 3 and 4; work packages P5.1, P5.3, P5.8). It loads the
// module and the game files, gives the module its imports (WASI over the in-memory file system,
// "sys", and "gl" over the canvas the page hands over), applies the page's input as it arrives and
// drives the frames: animation frames while the page is visible, a 20 ms timer while it is hidden.
// Everything the page must do (title, cursor, notices, clipboard, links) goes to it as a message.
import { MemFS } from '../wasi/vfs.ts';
import { Wasi, WasiExit } from '../wasi/wasi.ts';
import { MemoryStore, Persister, restore } from '../wasi/persist.ts';
import type { FileStore, StoredFile } from '../wasi/persist.ts';
import { GLBackend } from './gl.ts';
import { openAssetCache, openStore } from './idb.ts';
import { posixTZ } from './tz.ts';
import { SaveCompressor, inWorker } from './compress.ts';
import { besideTheGame } from './store.ts';
import { Raised, reportText, stamp, withNames } from './crash.ts';
import type { Fault } from './crash.ts';
import { EchoCheck, FrameStats } from './stats.ts';
import { Need, NextStep, Slots } from './ahead.ts';
import { beside } from './download.ts';
import { PaceWatch } from './pace.ts';
import { RestWatch } from './rest.ts';
import { MemoryAssetCache, besideFetcher, isSound, lazyFetcher, loadAssets, syncGet, syncRead } from './assets.ts';
import type { LaterPacks } from './later.ts';
import type { ManifestPack } from '../tools/pack.ts';
import { firstLanguage, needsAllLetters } from './language.ts';
import { keptForOwn, ownFiles } from './own.ts';
import { Net, netImports } from './net.ts';
import type { AssetCache } from './assets.ts';
import type { Chosen, OwnFiles, OwnHost } from './own.ts';
import { examine, exportAll, exportOne, folderNumber, isOwn, remove, store } from './transfer.ts';
import type { Choice, Item, Offered } from './transfer.ts';

interface GameExports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  kmr_init(width: number, height: number): void;
  kmr_frame(nowMs: number, visible: number): void;
  kmr_frame_ahead(slotMs: number, nowMs: number): void;
  kmr_shown(slotMs: number): void;
  kmr_resize(width: number, height: number): void;
  kmr_focus(active: number): void;
  kmr_shutdown(): void;
  kmr_running(): number;
  kmr_key_down(vk: number, shift: number, isFirst: number): void;
  kmr_key_up(vk: number, shift: number): void;
  kmr_char(codepoint: number): void;
  kmr_mouse_down(button: number, shift: number, x: number, y: number): void;
  kmr_mouse_up(button: number, shift: number, x: number, y: number): void;
  kmr_mouse_move(shift: number, x: number, y: number): void;
  kmr_mouse_wheel(shift: number, steps: number, x: number, y: number): void;
  kmr_fingers(on: number): void;
  kmr_finger(phase: number, id: number, x: number, y: number, now: number): void;
  kmr_paste(ptr: number, len: number): void;
  kmr_dialog_result(dialog: number, answer: number): void;
  kmr_fullscreen(active: number): void;
  kmr_music_ended(stream: number): void;
  kmr_files_imported(folder: number, ptr: number, len: number): number;
  kmr_files_ready(): void;
  kmr_save_settings(hidden: number): number;
  kmr_scene(ptr: number, len: number): number;
  kmr_point_compressed(number: number, ptr: number, size: number): void;
  kmr_film_ended(number: number, late: number): void;
  kmr_alloc(size: number): number;
  kmr_free(ptr: number): void;
}

// What the page sends: input in the order it happened, and changes of visibility and size
export type InputEvent =
  | { kind: 'keyDown'; vk: number; shift: number; isFirst: boolean }
  | { kind: 'keyUp'; vk: number; shift: number }
  | { kind: 'char'; codepoint: number }
  | { kind: 'mouseDown' | 'mouseUp'; button: number; shift: number; x: number; y: number }
  | { kind: 'mouseMove'; shift: number; x: number; y: number }
  | { kind: 'wheel'; shift: number; steps: number; x: number; y: number }
  | { kind: 'paste'; text: string }
  | { kind: 'finger'; phase: number; id: number; x: number; y: number; at: number }
  | { kind: 'focus'; active: boolean };

// The site's root: this file is in its worker/ folder
const SITE = new URL('../', import.meta.url);

// Error and stack: Firefox and Safari leave the message out of the stack
const describe = (e: unknown): string =>
  e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);

// The game ends with an error: an exception it did not handle, a fault of the module, or anything here.
// The page says so and offers a report (crash.ts), which is made when the player wants it
(Error as { stackTraceLimit?: number }).stackTraceLimit = 50;
const raised = new Raised();
let fault: Fault | undefined;
function crashed(what: string, traces: string[]): void {
  if (fault) return; // what follows from the first
  running = false;
  fault = { what, traces, when: new Date(), about: [`Version ${revision}`, navigator.userAgent] };
  console.error(`[game crashed] ${what}\n${traces[0] ?? ''}`);
  try { persister?.flush(); } catch { /* it has failed already */ }
  post('crash', { started: game !== undefined && begun, text: what });
}
const failed = (e: unknown): void =>
  crashed(e instanceof Error ? `${e.name === 'Error' ? '' : `${e.name}: `}${e.message}` : String(e), [describe(e), ...raised.traces(performance.now())]);

async function crashReport(): Promise<{ name: string; blob: Blob }> {
  const { traces, when } = fault!;
  let named = traces;
  if (traces.some((t) => t.includes('wasm-function['))) {
    const r = await fetch(new URL('kmr.symbols', SITE)).catch(() => undefined);
    if (r?.ok) {
      const symbols = await r.text();
      named = traces.map((t) => withNames(t, symbols));
    }
  }
  const logs = files?.resolve(files.root, '/kmr/Logs');
  const last = logs?.kind === 'dir' ? [...logs.children.values()].filter((f) => f.kind === 'file').map((f) => f.name).sort().at(-1) : undefined;
  const log = last ? decoder.decode(files!.readFile(`/kmr/Logs/${last}`)) : '';
  return { name: `KaM Remake error ${stamp(when)}.txt`, blob: new Blob([reportText({ ...fault!, traces: named }, log)], { type: 'text/plain' }) };
}

const post = (type: string, data: Record<string, unknown> = {}, transfer: Transferable[] = []) =>
  self.postMessage({ type, ...data }, transfer);

let game: GameExports | undefined;
let canvas: OffscreenCanvas | undefined;
let persister: Persister | undefined;
let running = false;
let begun = false; // it has run
let visible = true;
let scheduled = false;
// Counters, when the page asks for them (stats.ts)
let stats: FrameStats | undefined;
let echo: EchoCheck | undefined;
let backend: GLBackend | undefined;
let compressor: SaveCompressor | undefined;
// Between two pictures: the answers of the second worker come as messages
function givePoint(number: number, data = new Uint8Array(0)): void {
  if (!running || !game) return;
  const ptr = game.kmr_alloc(Math.max(data.length, 1));
  new Uint8Array(game.memory.buffer, ptr >>> 0, data.length).set(data);
  game.kmr_point_compressed(number, ptr, data.length);
  game.kmr_free(ptr);
}
let files: MemFS | undefined;
let packs: LaterPacks | undefined; // those still to come (later.ts)
let nextTrack: string | undefined; // the music's next track, which on a slow line leaves the way to what every game needs
function fetchNextTrack(): void {
  if (!nextTrack || packs?.basics) return;
  queueAudio({ op: 'musicNext', url: nextTrack });
  nextTrack = undefined;
}
let net: Net | undefined;
let revision = '';
let presented = false;
let stepFrom = 0;
let step: { ms: number; ticks: number } | undefined;
const decoder = new TextDecoder('utf-8');
const encoder = new TextEncoder();

const text = (ptr: number, len: number): string =>
  decoder.decode(new Uint8Array(game!.memory.buffer, ptr >>> 0, len));

function stop(reason: string): void {
  running = false;
  persister?.flush();
  post('stopped', { reason });
}

// Saves, settings and everything else the game writes outlive the page (DESIGN.md 6.3): the files
// kept in IndexedDB are applied over the game's files before the module starts. Without
// IndexedDB the game still runs, and the player is told nothing will be kept.
async function keepFiles(fs: MemFS, database?: string): Promise<void> {
  fs.sealBase();
  let store: FileStore;
  let records: StoredFile[];
  try {
    const own = await openStore(database);
    records = await own.all();
    store = besideTheGame(own, () => {
      const worker = new Worker(new URL('store-worker.js', import.meta.url), { type: 'module' });
      worker.postMessage({ open: true, database });
      return worker;
    }, () => visible);
  } catch (e) {
    store = new MemoryStore();
    records = [];
    post('notice', { kind: 1, text: `Saved games will be lost when this page closes: ${e instanceof Error ? e.message : e}` });
  }
  const { restored, removed, drop, kept } = restore(fs, records);
  if (drop.length > 0) await store.apply([], drop).catch(() => {});
  console.log(`[files] ${restored} kept file(s) restored, ${removed} game file(s) deleted earlier, ${drop.length} old log(s) dropped`);
  let warned = false;
  persister = new Persister(fs, store, {
    kept,
    report: (t) => console.log(`[files] ${t}`),
    fail: (e) => {
      console.error(`[files] ${describe(e)}`);
      if (!warned) post('notice', { kind: 1, text: `Your saved games could not be stored: ${e instanceof Error ? e.message : e}` });
      warned = true;
    },
  });
}

// --- saves, replays and maps as files (transfer.ts; DESIGN.md 6.5, work package P6.6). The page
// (web/shell/files.ts) asks the player for files and hands over what was chosen; this thread has the
// game's files, so it checks and stores them. A save's compression is waited for: a file the player
// takes along should be the final one ---

// Files the player or the game has made or changed, written back already or about to be
const own = (key: string) => persister!.kept.has(key) || files!.changes.has(key);

async function sendDownload(made: () => Promise<{ name: string; blob: Blob }>): Promise<void> {
  post('downloadComes');
  try {
    await compressor?.finish();
    post('download', await made());
  } catch (e) {
    post('downloadFailed', { why: e instanceof Error ? e.message : String(e) });
  }
}

// What came in last, checked, until the player has said what to do with it
let offered: { id: number; items: Item[] } | undefined;

async function examineFiles(id: number, chosen: { path: string; file: Blob }[]): Promise<void> {
  try {
    const { items, refused, left } = await examine(chosen.map(({ path, file }): Offered => ({ path, blob: file })), files!, revision);
    offered = { id, items };
    post('importPlan', { id, refused, left, items: items.map(({ files: _, ...item }) => item) });
  } catch (e) {
    console.error(`[files] ${describe(e)}`);
    post('importPlan', { id, items: [], left: 0, refused: [{ name: chosen[0].path, why: e instanceof Error ? e.message : String(e) }] });
  }
}

/** Stores what came in or went out. Graphics are taken up when the game starts, so then it starts again. */
function kept(graphics: boolean): void {
  const stored = persister?.flush();
  if (graphics) void stored?.then(() => { if (![...files!.changes.keys()].some((k) => k.startsWith('/kmr/modding graphics/'))) post('again'); });
}

function removeOwn(path: string): void {
  const folder = remove(files!, path);
  if (!folder) return;
  console.log(`[files] removed: ${path}`);
  if (running && game) withText('', (ptr, len) => game!.kmr_files_imported(folderNumber(folder), ptr, len));
  kept(folder === 'Modding graphics');
}

let online = false; // the site has a relay (services/relay), and the game's files are its own
function storeFiles(id: number, choices: Choice[]): void {
  if (offered?.id !== id) return;
  const { items } = offered;
  offered = undefined;
  const last = new Map<number, string>(); // folder -> the last that came into it
  const results = items.map((item, i) => {
    try {
      const name = store(files!, item, choices[i] ?? 'skip');
      if (name !== undefined) last.set(folderNumber(item.folder), name);
      return { name };
    } catch (e) {
      console.error(`[files] ${describe(e)}`);
      return { why: e instanceof Error ? e.message : String(e) };
    }
  });
  console.log(`[files] opened: ${results.flatMap(({ name }, i) => (name === undefined ? [] : [`${items[i].folder}/${name}`])).join(', ') || 'nothing'}`);
  if (last.size > 0) kept(last.has(folderNumber('Modding graphics')));
  // The lists show what came in. The single player's folders last: theirs is the choice that stays
  let shown = false;
  if (running && game)
    for (const [folder, name] of [...last].sort(([a], [b]) => b - a)) withText(name, (ptr, len) => { shown = game!.kmr_files_imported(folder, ptr, len) !== 0 || shown; });
  post('importDone', { id, results, shown, online });
}

// The module's "audio" imports (DESIGN.md 8.1; work package P6.1): what the OpenAL stand-in
// would have asked of OpenAL, for the page's audio engine (web/shell/audio.ts). In order; a play
// goes at once with what came before it, the rest at the end of the task. A play must not wait
// for the task: a click's sound comes before the click starts a mission, which loads for seconds
// in the same task. A play carries the moment it was asked, in time both threads share, so the
// page can measure the delay (trial T7 item c)
let audioOps: unknown[] = [];
let audioTransfer: Transferable[] = [];
function flushAudio(): void {
  if (audioOps.length === 0) return;
  post('audio', { ops: audioOps }, audioTransfer);
  audioOps = [];
  audioTransfer = [];
}
function queueAudio(op: { op: string }, transfer: Transferable[] = []): void {
  const now = op.op === 'play' || op.op === 'musicPlay';
  if (audioOps.length === 0 && !now) queueMicrotask(flushAudio);
  audioOps.push(op);
  audioTransfer.push(...transfer);
  if (now) flushAudio();
}

function audioImports(fs: MemFS): Record<string, (...a: any[]) => any> {
  return {
    audio_buffer_pcm: (id: number, format: number, freq: number, ptr: number, size: number) => {
      const data = new Uint8Array(size);
      data.set(new Uint8Array(game!.memory.buffer, ptr >>> 0, size));
      queueAudio({ op: 'buffer', id, format, freq, data }, [data.buffer]);
    },
    // An OGG sound: its file, which the page has the browser decode (work package P6.2)
    audio_buffer_encoded: (id: number, ptr: number, size: number) => {
      const data = new Uint8Array(size);
      data.set(new Uint8Array(game!.memory.buffer, ptr >>> 0, size));
      queueAudio({ op: 'encoded', id, data }, [data.buffer]);
    },
    audio_source_play: (source: number, buffer: number, gain: number, x: number, y: number, z: number,
      ref: number, max: number, rolloff: number, loop: number, relative: number) =>
      queueAudio({ op: 'play', source, buffer, gain, x, y, z, ref, max, rolloff, loop: loop !== 0,
        relative: relative !== 0, sent: performance.timeOrigin + performance.now() }),
    audio_source_stop: (source: number) => queueAudio({ op: 'stop', source }),
    audio_source_gain: (source: number, gain: number) => queueAudio({ op: 'gain', source, gain }),
    audio_source_position: (source: number, x: number, y: number, z: number) =>
      queueAudio({ op: 'position', source, x, y, z }),
    audio_listener: (x: number, y: number, z: number) => queueAudio({ op: 'listener', x, y, z }),
    // Music (the BASS stand-in; DESIGN.md 8.2, work package P6.3). A track not yet fetched goes to
    // the page as its asset's address, which the page fetches without holding up the game; one the
    // browser has goes as its handle, which the page reads; one in memory goes as its bytes
    music_play: (stream: number, ptr: number, len: number, gain: number) => {
      const path = text(ptr, len);
      const node = fs.resolve(fs.root, path);
      if (node?.kind === 'file' && node.lazy?.blob)
        queueAudio({ op: 'musicPlay', stream, path, gain, blob: node.lazy.blob });
      else if (node?.kind === 'file' && node.lazy)
        queueAudio({ op: 'musicPlay', stream, path, gain, url: new URL(`assets/${node.lazy.sha256}`, SITE).href });
      else if (node?.kind === 'file') {
        const data = node.data.slice(0, node.size);
        queueAudio({ op: 'musicPlay', stream, path, gain, data }, [data.buffer]);
      } else queueAudio({ op: 'musicPlay', stream, path, gain });
    },
    // The track that will be asked for when this one has ended, if the page would have to fetch it
    music_next: (ptr: number, len: number) => {
      const node = fs.resolve(fs.root, text(ptr, len));
      if (node?.kind === 'file' && node.lazy && !node.lazy.blob) nextTrack = new URL(`assets/${node.lazy.sha256}`, SITE).href;
      fetchNextTrack();
    },
    music_stop: (stream: number) => queueAudio({ op: 'musicStop', stream }),
    music_pause: (stream: number) => queueAudio({ op: 'musicPause', stream }),
    music_resume: (stream: number) => queueAudio({ op: 'musicResume', stream }),
    music_gain: (stream: number, gain: number) => queueAudio({ op: 'musicGain', stream, gain }),
    music_fade: (stream: number, gain: number, ms: number) => queueAudio({ op: 'musicFade', stream, gain, ms }),
  };
}

// The module's "sys" imports (DESIGN.md 3.3). None blocks.
function sysImports(): Record<string, (...a: any[]) => any> {
  return {
    sys_log: (level: number, ptr: number, len: number) => console.log(`[game] ${text(ptr, len)}`),
    sys_set_title: (ptr: number, len: number) => post('title', { text: text(ptr, len) }),
    // The canvas is presented when the frame's task ends
    sys_present: () => { presented = true; },
    sys_vsync: () => {},
    sys_cursor_define: (id: number, width: number, height: number, hotX: number, hotY: number, ptr: number) => {
      const rgba = new Uint8ClampedArray(width * height * 4);
      rgba.set(new Uint8Array(game!.memory.buffer, ptr >>> 0, rgba.length));
      post('cursorDefine', { id, width, height, hotX, hotY, rgba }, [rgba.buffer]);
    },
    sys_cursor_set: (id: number) => post('cursor', { id }),
    sys_clipboard_write: (ptr: number, len: number) => post('clipboard', { text: text(ptr, len) }),
    sys_notice: (kind: number, ptr: number, len: number) => post('notice', { kind, text: text(ptr, len) }),
    sys_open_url: (ptr: number, len: number) => post('openUrl', { url: text(ptr, len) }),
    // The description of a map, a PDF (work package P6.8). What is missing the player has been told
    sys_open_document: (ptr: number, len: number) => {
      const path = text(ptr, len);
      const data = files!.readFile(path);
      if (data) post('openUrl', { file: new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), name: path.split('/').pop() });
    },
    sys_crash: (ptr: number, len: number) => crashed(text(ptr, len), raised.traces(performance.now())),
    sys_raised: () => raised.note(performance.now()),
    // A question with buttons; the page answers with 'dialogResult' (work package P5.8)
    sys_question: (dialog: number, buttons: number, ptr: number, len: number) =>
      post('question', { dialog, buttons, text: text(ptr, len) }),
    // The page shows these while kmr_init runs: messages leave the worker as they are posted
    sys_loading: (step: number, total: number, ptr: number, len: number) => {
      const what = text(ptr, len);
      console.log(`[loading] ${step}${total ? ` of ${total}` : ''}: ${what}`);
      post('status', { text: total ? `Starting: ${Math.round((100 * step) / total)}%` : 'Starting' });
    },
    sys_fullscreen: (enable: number) => post('fullscreen', { enable: enable !== 0 }),
    // A saved game to compress while the game plays on (compress.ts; work package P6.4)
    sys_compress_later: (ptr: number, len: number, tail: number) => compressor?.later(text(ptr, len), tail >>> 0),
    // A point its replay can go back to, and the files that hold it
    sys_compress_point: (number: number, ptr: number, size: number) => compressor!.point(number, new Uint8Array(game!.memory.buffer, ptr >>> 0, size).slice()),
    sys_point_in_file: (number: number, ptr: number, len: number, at: number) => compressor!.pointInFile(number, text(ptr, len), at >>> 0),
    sys_leave_warning: (enable: number) => post('leaveWarning', { enable: enable !== 0 }),
    // One save or map to a file, or with no name all of the player's; and files to open (KM_WebFiles)
    sys_offer_download: (ptr: number, len: number) => {
      const path = text(ptr, len);
      void sendDownload(() => (path ? exportOne(files!, path) : exportAll(files!, own)));
    },
    sys_request_import: () => post('openFiles'),
    // Something in the game's folders that the player brought in: whether it is, and to take it out again
    sys_is_own: (ptr: number, len: number) => (isOwn(files!, text(ptr, len)) ? 1 : 0),
    sys_request_remove: (ptr: number, len: number) => post('askRemove', { path: text(ptr, len) }),
    sys_to_come: (ptr: number, len: number) => {
      if (!net?.busy) return 0; // nobody else has to wait
      const node = files!.resolve(files!.root, text(ptr, len));
      const want = node?.kind === 'file' ? node.lazy : undefined;
      return want?.pack && !want.blob ? Math.ceil((packs?.soon(want.pack) ?? 0) / 1024) : 0;
    },
    // The films, above the game's picture (web/shell/film.ts). The page fetches what the browser lacks
    sys_film_play: (number: number, ptr: number, len: number, volume: number, stretch: number) => {
      const node = files!.resolve(files!.root, text(ptr, len));
      const lazy = node?.kind === 'file' ? node.lazy : undefined;
      const data = lazy?.blob ?? (node?.kind === 'file' && !lazy ? new Blob([node.data.slice(0, node.size) as BlobPart]) : undefined);
      post('film', { op: 'play', number, volume, stretch: stretch !== 0, data, url: lazy && new URL(`assets/${lazy.sha256}`, SITE).href });
    },
    sys_view: (view: number, typing: number) => {
      rest.moved(performance.now());
      post('view', { view, typing: typing !== 0 });
    },
    sys_vibrate: (ms: number) => post('vibrate', { ms }),
    sys_film_do: (number: number, what: number) => post('film', { op: ['stop', 'pause', 'resume', 'back', 'forward'][what], number }),
    // The game's step within a frame, for the counters
    sys_step_begin: () => {
      stepFrom = performance.now();
      spinTo = 0;
      nextStep.begin(stepFrom);
    },
    sys_step_end: (ticks: number) => {
      let now = performance.now();
      while (ticks > 0 && now < stepFrom + slowest) now = performance.now();
      step = { ms: now - stepFrom, ticks };
      nextStep.end(now);
      if (ticks > 0) rest.moved(now); // a paused game steps on without a tick
      if (ticks > 0) pace?.step(stepFrom, now);
      if (wakeMs > 0) wake(now);
    },
  };
}

// What the player sets is written when they stop clicking for a moment: a tab that is closed says so
// too late, or not at all
const SETTLED_MS = 700;
let settling: ReturnType<typeof setTimeout> | undefined;
function settle(): void {
  clearTimeout(settling);
  settling = setTimeout(() => saveSettings(false), SETTLED_MS);
}
function saveSettings(hidden: boolean): void {
  if (running && game!.kmr_save_settings(hidden ? 1 : 0) !== 0) persister?.flush();
}

function applyInput(e: InputEvent): void {
  const g = game!;
  if (e.kind === 'mouseUp' || e.kind === 'keyUp') settle();
  switch (e.kind) {
    case 'keyDown': g.kmr_key_down(e.vk, e.shift, e.isFirst ? 1 : 0); break;
    case 'keyUp': g.kmr_key_up(e.vk, e.shift); break;
    case 'char': g.kmr_char(e.codepoint); break;
    case 'mouseDown': g.kmr_mouse_down(e.button, e.shift, e.x, e.y); break;
    case 'mouseUp': g.kmr_mouse_up(e.button, e.shift, e.x, e.y); break;
    case 'mouseMove': g.kmr_mouse_move(e.shift, e.x, e.y); break;
    case 'wheel': g.kmr_mouse_wheel(e.shift, e.steps, e.x, e.y); break;
    case 'finger': {
      // When the finger did it, not when the game gets to it: that tells a tap from holding
      const now = performance.now();
      g.kmr_finger(e.phase, e.id, e.x, e.y, Math.max(now - 10000, Math.min(now, e.at - performance.timeOrigin)));
      break;
    }
    case 'focus': g.kmr_focus(e.active ? 1 : 0); break;
    case 'paste': withText(e.text, (ptr, len) => g.kmr_paste(ptr, len)); break;
  }
}

// Calls the module with a text in its memory
function withText<T>(value: string, call: (ptr: number, len: number) => T): T {
  const g = game!;
  const data = encoder.encode(value);
  const ptr = g.kmr_alloc(Math.max(data.length, 1));
  new Uint8Array(g.memory.buffer, ptr >>> 0, data.length).set(data);
  const result = call(ptr, data.length);
  g.kmr_free(ptr);
  return result;
}

// The game's frame. One drawn ahead goes to the page, which shows it when its time has come; `cover`
// is the last one, which stays on the game's own canvas
function playFrame(now: number, cover = false): void {
  presented = false;
  step = undefined;
  const start = performance.now();
  if (!visible) {
    game!.kmr_frame(now, 0);
    return;
  }
  if (ahead) game!.kmr_frame_ahead(now, start);
  else game!.kmr_frame(now, 1);
  if (presented && backend!.dry) backend!.mark(++pictureNumber);
  if (presented && ahead && !cover) {
    const image = canvas!.transferToImageBitmap();
    post('picture', { image, at: performance.timeOrigin + now }, [image]);
  }
  const stepMs = (step as { ms: number } | undefined)?.ms;
  const drawMs = performance.now() - start - (stepMs ?? 0);
  ahead?.drew(drawMs);
  need.played(now, drawMs, stepMs, presented);
}
let pictureNumber = 0; // for the checks: with ?bench=dry a picture is a number (gl.ts)

// The same with its counters: when it began and ended, whether it drew, what it drew with, and
// whether it wrote a saved game
function countedFrame(s: FrameStats, now: number, cover: boolean): void {
  const calls = backend!.calls;
  const changes = files!.changes.size;
  const start = performance.now();
  playFrame(now, cover);
  const end = performance.now();
  // Paths changed are listed until they are written back, seconds later (persist.ts)
  const saved = files!.changes.size > changes && [...files!.changes.keys()].some((k) => k.endsWith('.sav'));
  s.frame({ start, end, drawn: presented, calls: backend!.calls - calls, saved, step, ahead: !!ahead && visible && !cover });
  if (end - statsSent >= 1000) sendStats(end);
}

let statsSent = 0;
let renderer = '';
function sendStats(now: number): void {
  statsSent = now;
  post('stats', {
    second: stats!.takeSecond(now), ...stats!.summary(), start: marks, visible,
    memoryMB: Math.round(game!.memory.buffer.byteLength / 1048576), texturesMB: Math.round(backend!.textureBytes / 1048576),
    renderer, socket: echo?.summary(),
  });
}

// One frame, then the next is scheduled: an animation frame while visible (where the worker has
// them), otherwise a 20 ms timer (DESIGN.md 4)
function frame(now: number, cover = false): void {
  scheduled = false;
  if (!running || !game) return;
  if (!ahead && visible && now < resumeAt) return schedule(); // the canvas has a later picture
  rest.frame(now);
  pace?.frame(performance.now());
  try {
    if (stats) countedFrame(stats, now, cover);
    else playFrame(now, cover);
  } catch (e) {
    return failed(e); // a division by zero, for one, is no exception the game could catch
  }
  if (running && game.kmr_running() === 0) {
    stop('the game has quit');
    return;
  }
  if (!cover) schedule();
}

// A hidden page may never deliver an animation frame already asked for, so a change of visibility
// schedules afresh; the token makes the older callback do nothing when it does come
let token = 0;
function schedule(again = false): void {
  if (!running || (scheduled && !again)) return;
  const mine = ++token;
  scheduled = !ahead || !visible;
  if (!scheduled) return; // the page says when a picture is wanted
  const run = (t: number) => {
    if (mine !== token) return;
    frame(t);
    if (!ahead && visible && asked === 0 && running && wanted() > 0) beginAhead(wanted());
  };
  const raf = (self as any).requestAnimationFrame as ((cb: (t: number) => void) => number) | undefined;
  if (visible && raf) raf(run);
  else setTimeout(() => run(performance.now()), 20);
}

// Pictures drawn before their time (ahead.ts), two besides the next one, where the game's steps are
// too long for a picture (`need`): as many as are wanted, one a task, so that input comes in between.
// The page asks again whenever it has shown one.
//
// The change is not to be seen. The game draws on its own canvas until the page is ready to show
// pictures over it; and in the end it draws the first picture that is not in the page's hands on its
// own canvas, which the page uncovers when that one is due.
const SPARE = 2;
// Not in Firefox: it hands over 25 pictures a second where others manage 60, and without this shows
// 59 with steps as long as a phone's (Docs/WebPort/trials/T7.md f)
const CAN = !/firefox/i.test(navigator.userAgent);
const need = new Need();
let ahead: Slots | undefined;
let asked = 0; // the pictures wanted, while the page gets ready
let fixed: number | undefined; // for the speed test and the checks: always so many
let unwanted = 0; // pictures drawn since they were no longer wanted
let resumeAt = 0;
let filling = false;
const more = new MessageChannel();
more.port1.onmessage = () => {
  filling = false;
  if (!ahead || !visible || !running) return;
  const keep = wanted() === ahead.spare;
  if (keep) unwanted = 0;
  // It ends best when enough are ready. A slow device never gets there
  else if (++unwanted > 20) return endAhead();
  const slot = ahead.next(performance.now());
  if (slot === undefined) {
    if (!keep) endAhead();
    return;
  }
  frame(slot);
  fill();
};
function wanted(): number {
  const auto = need.judge(performance.now()) && CAN ? SPARE : 0;
  return fixed ?? auto;
}
function beginAhead(spare: number): void {
  asked = spare;
  post('ahead', { on: true });
}
function endAhead(): void {
  unwanted = 0;
  resumeAt = ahead!.after;
  frame(resumeAt, true);
  ahead = undefined;
  post('ahead', { on: false, at: performance.timeOrigin + resumeAt });
  schedule(true);
}
function fill(): void {
  if (!filling) more.port2.postMessage(0);
  filling = true;
}

// Keeping the processor busy, for the speed test all the time (web/shell/bench.ts), otherwise for a
// moment before a long step (`wakeMs`): a phone lowers its processor's clock while the game mostly
// waits, and the step is then slow. This thread works in slices of 2 ms, so a frame that is due, or
// input, waits no longer than that
let busy = false;
let wakeMs = 0;
let spinTo = 0;
let spinning = false;
let slowest = 0; // ?bench=slow: how long a step takes at least
const nextStep = new NextStep();
let pace: PaceWatch | undefined;
const rest = new RestWatch((resting) => post('resting', { on: resting }));
const slices = new MessageChannel();
slices.port1.onmessage = () => {
  spinning = false;
  const from = performance.now();
  if (!busy && from >= spinTo) return;
  while (performance.now() < from + 2);
  stats?.spun(performance.now() - from);
  spin();
};
function spin(): void {
  if (!spinning) slices.port2.postMessage(0);
  spinning = true;
}
function wake(now: number): void {
  const due = nextStep.due;
  if (due === undefined) return;
  setTimeout(() => {
    spinTo = due + 20; // until the step begins, or it does not come: the game is paused
    spin();
  }, Math.max(0, due - wakeMs - now));
}

// Start-up timings, in milliseconds since the worker began (trial T7 item g: load times)
const marks: { step: string; ms: number }[] = [];
const mark = (step: string) => {
  marks.push({ step, ms: Math.round(performance.now()) });
  console.log(`[start] ${performance.now().toFixed(0)} ms: ${step}`);
};

// The speed test's saved game (web/shell/bench.ts). A test site has it under Bench/, where the game
// does not look; the test finds it among its saves, and keeps what it writes in a database of its
// own, so that a player's saves are not touched
const BENCH_DB = 'kmr-fs-bench';
async function prepareBench(fs: MemFS): Promise<void> {
  const from = fs.resolve(fs.root, '/kmr/Bench');
  if (from?.kind !== 'dir') throw new Error('This site has no saved game for the speed test');
  const saves = fs.mkdirp('/kmr/Saves');
  for (const node of [...from.children.values()]) {
    fs.detach(from, node.name);
    fs.attach(saves, node);
  }
  await new Promise((done) => {
    const r = indexedDB.deleteDatabase(BENCH_DB);
    r.onsuccess = r.onerror = r.onblocked = done;
  });
}

// The game's files from the player's own installation (own.ts; DESIGN.md 7.3, work package P5.7): the
// page asks for its folder (web/shell/own.ts), and answers with the files or, to a report, with none
let ownAnswer: (files: Chosen[]) => void = () => {};
async function fromPlayer(cache: AssetCache, again: boolean): Promise<OwnFiles> {
  const answered = () => new Promise<Chosen[]>((ok) => { ownAnswer = ok; });
  let shown = -1;
  const host: OwnHost = {
    choose(site, said) {
      post('status', { text: '' });
      post('ownAsk', { site, said });
      return answered();
    },
    async show(site, said) {
      post('ownReport', { said });
      await answered();
    },
    progress(part) {
      const now = Math.floor(part * 100);
      if (now === shown) return;
      shown = now;
      post('ownProgress', { part });
    },
  };
  post('status', { text: 'Loading' });
  const files = await ownFiles(SITE, cache, host, again);
  post('ownDone');
  if (files.news.length > 0)
    post('notice', { kind: 0, text: `New maps that are not in your files: ${files.news.slice(0, 3).join(', ')}${files.news.length > 3 ? ` and ${files.news.length - 3} more` : ''}. ?own=again looks in your folder.` });
  return files;
}

const coming: Promise<unknown>[] = []; // sounds being fetched ahead of their use, for the speed test

interface StartMessage {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
  fingers?: boolean; // a screen for fingers: missions are laid out for them
  own?: string; // the game's files are the player's own; 'again': ask for them even if they are here
  // Counters, and for tests: an echo server's address, the speed test, draw calls left out, and steps
  // as long as a phone's
  stats?: { echo?: string; bench?: boolean; dry?: boolean; slow?: boolean };
}

async function start(m: StartMessage): Promise<void> {
  mark('start message');
  canvas = m.canvas;
  canvas.width = m.width; // the menu comes first, one pixel for one of the game's
  canvas.height = m.height;
  // The game clears and draws every pixel each frame; alpha would only let the page show through
  const gl = canvas.getContext('webgl2', {
    alpha: false, depth: true, stencil: true, antialias: false,
    premultipliedAlpha: false, preserveDrawingBuffer: false,
  }) as WebGL2RenderingContext | null;
  if (!gl) throw new Error('This browser offers no WebGL2 in a worker');
  // The browser may take the graphics away (driver reset, memory pressure). The game cannot rebuild
  // its textures, so the player is told; what was saved is kept
  canvas.addEventListener('webglcontextlost', () => {
    console.error('[gl] WebGL context lost');
    post('notice', { kind: 2, reload: true, text: 'The browser took the graphics away from the game.' });
  });

  mark('WebGL2 context');
  post('status', { text: 'Loading' });
  const modulePromise = WebAssembly.compileStreaming(fetch(new URL('kmr.wasm', SITE)));

  const fs = new MemFS();
  const cache = await openAssetCache().catch((e) => {
    console.warn(`[assets] no cache, every visit fetches the game files: ${describe(e)}`);
    return new MemoryAssetCache();
  });
  const report = (t: string) => console.log(`[assets] ${t}`);
  const mine = m.own === undefined ? undefined : await fromPlayer(cache, m.own === 'again');
  if (mine) mark('own files');
  let later: LaterPacks | undefined;
  const get = beside();
  let toldAt = -Infinity;
  let shown = -1;
  const fetchNow = lazyFetcher(mine ? undefined : SITE, cache, syncGet, report, syncRead, () => later);
  const fetchBeside = besideFetcher(SITE, cache, fetch, report);
  fs.fetchLazy = (want, path, file) => {
    const data = fetchNow(want, path);
    if (data && !want.pack && !mine && isSound(path)) coming.push(fetchBeside(file));
    return data;
  };
  const t0 = performance.now();
  const language = firstLanguage(navigator.languages);
  const assets = await loadAssets(fs, '/kmr', SITE, cache, {
    status: (text) => post('status', { text }), own: mine?.own, keep: mine?.keep ?? await keptForOwn(cache),
    // The speed test has everything here before it measures
    all: m.stats?.bench,
    first: needsAllLetters(language) ? 'fonts-rest/' : undefined,
    host: {
      now: syncGet, report, fetch: get,
      progress: (here, of) => {
        const percent = Math.floor((100 * here) / of);
        if (percent !== shown) post('later', { percent });
        shown = percent;
        fetchNextTrack();
      },
      // The page shows it although this thread stands still: messages leave as they are posted
      waiting: (pack, size) => post('waiting', pack ? { name: contentsOf(pack), size } : {}),
      failed: (pack) => {
        // The game may ask for one file after another
        if (performance.now() - toldAt > 10000) post('notice', { kind: 1, text: `No connection: ${contentsOf(pack)} could not be downloaded.` });
        toldAt = performance.now();
      },
    },
  });
  later = packs = assets.later;
  const MB = (n: number) => (n / 1048576).toFixed(1);
  console.log(`[assets] ${assets.manifest.gameRevision}: ${assets.files} files in packs, ${MB(assets.fetchedBytes)} MB fetched, `
    + `${MB(assets.cachedBytes)} MB from the cache, ${MB(assets.madeBytes)} MB made from older packs, ${later.left} packs to come; ${assets.lazy} on-demand files, ${assets.lazyCached} of them kept; `
    + `${assets.removed} old cache entries removed; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  post('status', { text: 'Loading' });
  mark('game files');
  files = fs;
  revision = assets.manifest.gameRevision;
  if (m.stats?.bench) await prepareBench(fs);
  await keepFiles(fs, m.stats?.bench ? BENCH_DB : undefined);
  mark('saved files');
  const module = await modulePromise;
  mark('module compiled');
  post('status', { text: 'Starting' });

  compressor = new SaveCompressor(fs, inWorker(module), (t) => console.log(`[files] ${t}`), givePoint);

  const wasi = new Wasi({
    fs,
    args: ['/kmr/kmr.wasm'],
    // TZ: the player's time zone, as the runtime reads it (tz.ts). KMR_LOCALE: the language while there
    // are no settings yet (KM_GameSettings)
    // KMR_OPENING: the game may begin with its films (KM_Main), but not where it is measured
    env: { HOME: '/kmr', TZ: posixTZ(), KMR_LOCALE: language, ...(m.stats ? {} : { KMR_OPENING: '1' }) },
    stdout: (line) => console.log(`[out] ${line}`),
    stderr: (line) => console.warn(`[err] ${line}`),
  });
  const glBackend = backend = new GLBackend(gl);
  glBackend.dry = !!m.stats?.dry;
  if (m.stats) renderer = glBackend.renderer();
  online = assets.manifest.relay === true && !mine;
  net = new Net(SITE, (line) => console.log(`[net] ${line}`), (on) => post('online', { on }));
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.importsFor(module),
    sys: sysImports(),
    audio: audioImports(fs),
    net: netImports(net, () => online, (ptr, len) => new Uint8Array(game!.memory.buffer, ptr >>> 0, len)),
    gl: glBackend.imports(),
  } as WebAssembly.Imports);
  game = instance.exports as unknown as GameExports;
  wasi.bind(game.memory);
  glBackend.bind(game.memory);
  if (wasi.unimplemented.size > 0) console.warn(`WASI calls not implemented: ${[...wasi.unimplemented].join(' ')}`);

  try {
    game._initialize();
    if (m.fingers) game.kmr_fingers(1);
    game.kmr_init(m.width, m.height);
    mark('game initialised');
  } catch (e) {
    if (e instanceof WasiExit) throw new Error(`the game exited during start-up (${e.code})`);
    throw e;
  }
  if (fault) return;
  if (game.kmr_running() === 0) {
    stop('the game did not start');
    return;
  }
  if (m.stats) {
    stats = new FrameStats(performance.now());
    if (m.stats.slow) slowest = 28;
    if (!visible) stats.setVisible(false, performance.now());
    if (m.stats.echo) echo = new EchoCheck(m.stats.echo);
  }
  running = begun = true;
  post('started');
  schedule();
  const from = performance.now();
  const more = later.left;
  void later.run().then(() => {
    get.close();
    if (more > 0) console.log(`[assets] ${more} more packs came in ${((performance.now() - from) / 1000).toFixed(1)} s`);
    // Now the game may look through all maps
    if (running) game?.kmr_files_ready();
  });
}

// What a pack holds, in words for the player who waits for it
function contentsOf({ id }: ManifestPack): string {
  if (id.startsWith('campaign/')) return id.slice('campaign/'.length);
  return id.startsWith('maps') ? 'maps' : id === 'tutorials' ? 'the tutorials' : 'game files';
}

self.onmessage = (ev: MessageEvent) => {
  const m = ev.data;
  try {
    switch (m.type) {
      case 'start':
        start(m).catch(failed);
        break;
      case 'input':
        // Between frames: a message is never handled while a frame runs
        if (running && game) for (const e of m.events as InputEvent[]) applyInput(e);
        break;
      case 'visibility':
        visible = m.visible;
        stats?.setVisible(visible, performance.now());
        need.forget(performance.now());
        // A hidden page may be closed or discarded without another word
        if (!visible) {
          saveSettings(true);
          persister?.flush();
        }
        if (running) schedule(true);
        break;
      case 'resize':
        if (canvas && running && game) {
          backend!.dense = m.dense ?? 1;
          canvas.width = m.width * backend!.dense;
          canvas.height = m.height * backend!.dense;
          game.kmr_resize(m.width, m.height);
        }
        break;
      // The speed test: puts the game into a state (KM_SceneHarness), and names what is measured next
      case 'scene':
        if (running && game) {
          const from = performance.now();
          const ok = withText(m.steps as string, (ptr, len) => game!.kmr_scene(ptr, len)) !== 0;
          post('sceneDone', { ok, ms: Math.round(performance.now() - from) });
        }
        break;
      case 'busy':
        busy = m.on;
        if (busy) spin();
        break;
      case 'allHere': {
        const left = async () => { while (coming.length > 0) await coming.pop(); };
        void left().then(() => post('allHere'));
        break;
      }
      case 'wake':
        wakeMs = m.ms;
        break;
      case 'slow':
        slowest = m.ms;
        break;
      // Pictures ahead: always so many, or (undefined) as the game needs them
      case 'ahead':
        fixed = m.spare;
        break;
      // What the page has just shown. The first time it only says that it is ready
      case 'slot':
        if (!running) break;
        if (!ahead) {
          if (asked === 0) break;
          ahead = new Slots(asked);
          asked = 0;
          schedule(true);
        }
        ahead.shown(m.at - performance.timeOrigin, m.period);
        if (m.shown !== undefined) {
          game!.kmr_shown(m.shown - performance.timeOrigin);
          need.shown();
          stats?.shownAhead(m.at - performance.timeOrigin, m.gap);
        }
        fill();
        break;
      case 'crashReport':
        if (fault) void sendDownload(crashReport);
        break;
      case 'segment':
        if (stats) post('segmentDone', { summary: stats.begin(m.name, performance.now()) });
        break;
      case 'filmEnded':
        if (running && game) game.kmr_film_ended(m.number, m.late ? 1 : 0);
        break;
      case 'dialogResult':
        if (running && game) game.kmr_dialog_result(m.dialog, m.answer);
        break;
      case 'ownAnswer':
        ownAnswer(m.files);
        break;

      case 'importFiles':
        void examineFiles(m.id, m.files);
        break;
      case 'importStore':
        storeFiles(m.id, m.choices);
        break;
      case 'remove':
        removeOwn(m.path);
        break;
      case 'pace':
        pace = m.on ? new PaceWatch((p) => post('pace', { pace: p }), performance.now()) : undefined;
        break;
      case 'musicEnded':
        if (running && game) game.kmr_music_ended(m.stream);
        break;
      case 'fullscreen':
        if (running && game) game.kmr_fullscreen(m.active ? 1 : 0);
        break;
    }
  } catch (e) {
    failed(e);
  }
};
