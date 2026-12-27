// What becomes of the sound on a player's own device (Docs/WebPort/DESIGN.md 8.4), counted during games with
// others and long missions: how often and for how long the device got nothing, music came late, the page's
// thread or the game stood still, and what was going on then. The project's test server keeps it, as the
// speed test's (stats.ts). A server that keeps none says so when it is asked, and nothing is counted.
//
// Whose fault it is shows in which clock stands still. If the sound's own does while the page's goes on, the
// computer took no sound: the browser gives it away on demand. If the page's thread does, no new sounds
// begin, and the music goes on until its supply is used up.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.
import type { AudioEngine } from './audio.ts';
import type { MusicPlayer } from './music.ts';

/** What the game's worker says of the last while (web/worker/pace.ts). */
export interface Pace { frames: number; wait: number; step: number; still: number; tick: number }
export interface Doing { view: number; online: boolean; film: boolean }

const ROW = 10; // seconds
const ROWS = 360; // an hour; then two become one
const NOTES = 300;
const LONG = 5 * 60; // seconds a mission has to last to be counted
const SEND = 60000;

const round = (v: number, digits = 0) => +v.toFixed(digits);

/** Chrome since 146: events and seconds in which the device waited for the page's sound. */
export function gaps(ctx: BaseAudioContext): { events: number; seconds: number } | undefined {
  const s = (ctx as any).playbackStats ?? (ctx as any).playoutStats;
  if (!s) return undefined;
  return { events: s.underrunEvents ?? s.fallbackFramesEvents ?? 0, seconds: s.underrunDuration ?? (s.fallbackFramesDuration ?? 0) / 1000 };
}

/** One line of the report, for ten seconds or more. Times are ms. */
export const COLUMNS = ['from s', 'seconds', 'doing', 'clock stood still', 'longest', 'browser gaps', 'for', 'page late', 'longest',
  'sounds', 'left out', 'latest', 'music ready s', 'music late', 'for', 'mix silent', 'clicks', 'output latency', 'frames', 'longest wait', 'longest step', 'no step for', 'tick',
  'processor']; // how hard the computer works, by the browser's word: 1 little, 2 fair, 3 much, 4 too much; 0 unknown
type Row = number[];
const AT = { from: 0, seconds: 1, doing: 2, still: 3, stillMost: 4, gaps: 5, gapMs: 6, page: 7, pageMost: 8, sounds: 9, dropped: 10, latest: 11, ready: 12, late: 13, lateMs: 14, silent: 15, clicks: 16, latency: 17, frames: 18, wait: 19, step: 20, noStep: 21, tick: 22, load: 23 };
const MOST = [AT.stillMost, AT.pageMost, AT.latest, AT.latency, AT.wait, AT.step, AT.noStep, AT.tick, AT.load];

const LOADS = ['nominal', 'fair', 'serious', 'critical'];

/** Two rows as one. */
export function joined(a: Row, b: Row): Row {
  return a.map((v, i) => (i === AT.from ? v : i === AT.doing ? v | b[i] : i === AT.ready ? Math.min(v, b[i]) : MOST.includes(i) ? Math.max(v, b[i]) : round(v + b[i], 1)));
}

/** Looks at what leaves the mix: whether it is silent, and samples that jump out of the line of those before. */
export class Tap {
  silent = 0; // ms
  clicks = 0;
  private samples: Float32Array<ArrayBuffer>;
  private node: AnalyserNode;
  readonly ctx: BaseAudioContext;
  private from: AudioNode;
  private seen: number;
  constructor(ctx: BaseAudioContext, from: AudioNode) {
    this.ctx = ctx;
    this.from = from;
    this.node = ctx.createAnalyser();
    this.node.fftSize = 32768;
    this.samples = new Float32Array(this.node.fftSize);
    this.seen = ctx.currentTime;
    from.connect(this.node);
  }
  look(): void {
    const { samples, ctx } = this;
    const fresh = Math.min(samples.length - 2, Math.round((ctx.currentTime - this.seen) * ctx.sampleRate));
    this.seen = ctx.currentTime;
    if (fresh <= 0) return;
    this.node.getFloatTimeDomainData(samples);
    const { silent, clicks } = looked(samples.subarray(samples.length - fresh - 2), ctx.sampleRate);
    this.silent += silent;
    this.clicks += clicks;
  }
  close(): void {
    try { this.from.disconnect(this.node); } catch { /* gone already */ }
  }
}
/** Of a stretch of samples: ms of nothing at all, in pieces of 2 ms and more, and jumps. */
export function looked(x: Float32Array, rate: number): { silent: number; clicks: number } {
  const least = rate / 500, n = rate / 200;
  let run = 0, silent = 0, clicks = 0, mean = 0.002, last = -n;
  for (let i = 2; i < x.length; i++) {
    if (Math.abs(x[i]) < 1e-6) run++;
    else {
      if (run >= least) silent += run;
      run = 0;
    }
    const d = Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]); // the bend of the curve
    if (d > 0.05 && d > 12 * mean && i - last > n) { clicks++; last = i; }
    mean += (Math.min(d, 6 * mean + 1e-5) - mean) / n;
  }
  if (run >= least) silent += run;
  return { silent: (silent * 1000) / rate, clicks };
}

export class SoundLog {
  readonly id: string;
  private engine: AudioEngine;
  private music: MusicPlayer;
  private doing: () => Doing;
  private rows: Row[] = [];
  private notes: [number, string, number, string?][] = [];
  private begun = 0;
  private on = false;
  private keeps: Promise<boolean> | undefined;
  private timers: ReturnType<typeof setInterval>[] = [];
  private row: Row = [];
  private beat = 0;
  private lateNow = 0; // how long the page's thread stood still in this second
  /** What the sound test says of itself (soundtest.ts); with it the report is sent however short it is. */
  test: Record<string, unknown> | undefined;
  private last = { page: 0, sound: 0, gaps: undefined as ReturnType<typeof gaps>, counts: { played: 0, dropped: 0, stale: 0 }, late: 0, lateSeconds: 0 };
  private tap: Tap | undefined;
  private pace: Pace[] = [];
  private load = 0;
  private watches: { disconnect(): void }[] = [];
  private device: Record<string, unknown> = {};
  private sent = 0;
  private since: number | undefined; // since when a mission or a game with others is open

  constructor(engine: AudioEngine, music: MusicPlayer, doing: () => Doing) {
    const now = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    this.id = `sound-${now}-${Math.random().toString(36).slice(2, 6)}`;
    this.engine = engine;
    this.music = music;
    this.doing = doing;
    for (const [target, type] of [[window, 'blur'], [window, 'focus'], [document, 'visibilitychange']] as const)
      target.addEventListener(type, () => {
        this.note(type === 'visibilitychange' ? (document.hidden ? 'hidden' : 'seen') : type);
        if (document.hidden) void this.send(true);
      });
  }

  /** Whether a mission or a game with others is open; asked whenever that may have changed. */
  look(): void {
    const { view, online } = this.doing();
    const open = online || view === 1;
    if (open === (this.since !== undefined)) return;
    this.since = open ? performance.now() : undefined;
    if (!open) return void this.stop();
    this.start();
  }

  get counting(): boolean { return this.on; }

  paced(p: Pace): void {
    if (this.on) this.pace.push(p);
  }

  /** The worker is to say how it gets on while this counts. */
  onCounting: (on: boolean) => void = () => {};

  private start(): void {
    this.keeps ??= fetch('report').then((r) => r.status === 204, () => false);
    void this.keeps.then((yes) => {
      if (!yes || this.on || this.since === undefined) return;
      this.on = true;
      this.begun ||= performance.now();
      this.beat = performance.now();
      this.fresh();
      this.remember();
      this.sent = performance.now();
      this.timers = [setInterval(() => this.beats(), 100), setInterval(() => this.second(), 1000), setInterval(() => this.next(), ROW * 1000)];
      this.music.onNote = (what, ms, path) => this.note(what === 'late' ? 'music late' : 'track', ms, path.split('/').at(-1));
      this.onCounting(true);
      this.watch();
      void this.describe();
    });
  }

  /** Counts no more, and says whether the server has it all. */
  finish(): Promise<boolean> {
    this.since = undefined;
    return this.stop();
  }

  private stop(): Promise<boolean> {
    if (!this.on) return Promise.resolve(false);
    this.next();
    this.on = false;
    for (const t of this.timers) clearInterval(t);
    for (const w of this.watches.splice(0)) w.disconnect();
    this.music.onNote = () => {};
    this.tap?.close();
    this.tap = undefined;
    this.onCounting(false);
    return this.send(false, true);
  }

  // What the browser itself can say, where it can: how busy the computer is, and what held the page's thread
  // up. A thread that stood still with nothing of this was held up from outside the page
  private watch(): void {
    const Pressure = (globalThis as any).PressureObserver;
    if (Pressure) {
      const observer = new Pressure((records: { state: string }[]) => { this.load = LOADS.indexOf(records.at(-1)!.state) + 1; });
      this.watches.push(observer);
      observer.observe('cpu', { sampleInterval: 2000 }).catch(() => {});
    }
    if (typeof PerformanceObserver === 'undefined') return;
    for (const type of ['longtask', 'long-animation-frame'].filter((t) => PerformanceObserver.supportedEntryTypes.includes(t))) {
      const observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries() as any[]) {
          if (e.duration < 400) continue;
          const by = [...(e.scripts ?? [])].sort((a, b) => b.duration - a.duration)[0];
          this.note(type === 'longtask' ? 'task' : 'picture', e.duration, by && `${by.invoker} ${round(by.duration)}`.slice(0, 80));
        }
      });
      this.watches.push(observer);
      observer.observe({ type });
    }
  }

  private at(t = performance.now()): number {
    return round((t - this.begun) / 1000, 1);
  }
  note(what: string, ms = 0, more?: string): void {
    if (!this.on) return;
    if (this.notes.length >= NOTES) this.notes.splice(20, 1); // how it began, and the last ones
    this.notes.push(more === undefined ? [this.at(), what, round(ms)] : [this.at(), what, round(ms), more]);
  }

  private fresh(): void {
    this.row = COLUMNS.map(() => 0);
    this.row[AT.from] = this.at();
    this.row[AT.ready] = 99;
  }

  private beats(): void {
    const now = performance.now(), late = now - this.beat - 100;
    this.beat = now;
    this.lateNow += Math.max(0, late);
    if (document.hidden) return; // a hidden page's timers are slow on purpose
    if (late > 100) this.row[AT.page]++;
    this.row[AT.pageMost] = Math.max(this.row[AT.pageMost], round(late));
    if (late > 400) this.note('page', late);
  }

  private remember(): void {
    const ctx = this.engine.ctx;
    this.last = {
      page: performance.now() / 1000, sound: ctx?.currentTime ?? 0, gaps: ctx && gaps(ctx), counts: { ...this.engine.counts },
      late: this.music.counts.late, lateSeconds: this.music.counts.lateSeconds,
    };
  }

  private second(): void {
    const ctx = this.engine.ctx as AudioContext | undefined;
    const { row } = this;
    if (this.tap && this.tap.ctx !== ctx) { // the sound test begins anew for each of its parts
      this.tap.close();
      this.tap = undefined;
      this.remember();
      void this.describe();
      return;
    }
    const { last } = this;
    if (ctx && !this.tap && ctx.state === 'running' && this.engine.output) {
      this.tap = new Tap(ctx, this.engine.output);
      ctx.addEventListener('statechange', () => this.note(`sound ${ctx.state}`));
      ctx.addEventListener('error', () => this.note('sound error'));
    }
    this.remember();
    const now = this.last;
    // Firefox tells the time of the sound only as far as the page's thread has come
    const still = (now.page - last.page - (now.sound - last.sound)) * 1000 - this.lateNow;
    this.lateNow = 0;
    // The clock moves on by a buffer at a time
    if (ctx?.state === 'running' && last.sound > 0 && still > 100) {
      row[AT.still] += round(still);
      row[AT.stillMost] = Math.max(row[AT.stillMost], round(still));
      this.note('clock', still);
    }
    const events = (now.gaps?.events ?? 0) - (last.gaps?.events ?? 0);
    if (events > 0) {
      row[AT.gaps] += events;
      row[AT.gapMs] += round(((now.gaps?.seconds ?? 0) - (last.gaps?.seconds ?? 0)) * 1000, 1);
    }
    row[AT.sounds] += now.counts.played - last.counts.played;
    row[AT.dropped] += now.counts.dropped + now.counts.stale - last.counts.dropped - last.counts.stale;
    row[AT.latest] = Math.max(row[AT.latest], round(this.engine.latest()));
    const ready = this.music.ahead();
    if (ready !== undefined) row[AT.ready] = Math.min(row[AT.ready], round(ready, 1));
    row[AT.late] += now.late - last.late;
    row[AT.lateMs] += round((now.lateSeconds - last.lateSeconds) * 1000);
    row[AT.latency] = Math.max(row[AT.latency], round((ctx?.outputLatency ?? 0) * 1000));
    row[AT.load] = Math.max(row[AT.load], this.load);
    if (this.tap) {
      this.tap.look();
      row[AT.silent] += round(this.tap.silent);
      row[AT.clicks] += this.tap.clicks;
      this.tap.silent = this.tap.clicks = 0;
    }
    const { view, online, film } = this.doing();
    row[AT.doing] |= (view === 1 ? 1 : 0) | (online ? 2 : 0) | (document.hidden ? 4 : 0) | (document.hasFocus() ? 0 : 8) | (film ? 16 : 0);
  }

  private next(): void {
    const { row } = this;
    row[AT.seconds] = round(this.at() - row[AT.from], 1);
    for (const p of this.pace.splice(0)) {
      row[AT.frames] += p.frames;
      row[AT.wait] = Math.max(row[AT.wait], round(p.wait));
      row[AT.step] = Math.max(row[AT.step], round(p.step));
      row[AT.noStep] = Math.max(row[AT.noStep], round(p.still));
      row[AT.tick] = Math.max(row[AT.tick], p.tick);
    }
    this.rows.push(row);
    if (this.rows.length > ROWS) this.rows = this.rows.reduce<Row[]>((all, r, i) => (i % 2 && all.push(joined(all.pop()!, r)), i % 2 || all.push(r), all), []);
    this.fresh();
    if (performance.now() - this.sent > SEND) void this.send();
  }

  private async describe(): Promise<void> {
    const n = navigator as any;
    const battery = await n.getBattery?.().catch(() => undefined);
    const ctx = this.engine.ctx as AudioContext | undefined;
    this.device = {
      userAgent: n.userAgent, cores: n.hardwareConcurrency, memoryGB: n.deviceMemory, secure: isSecureContext,
      screen: [screen.width, screen.height], window: [innerWidth, innerHeight], pixelRatio: devicePixelRatio,
      battery: battery && { charging: battery.charging, level: battery.level },
      line: n.connection && { kind: n.connection.type, speed: n.connection.effectiveType, there: n.connection.rtt },
      sound: ctx && { rate: ctx.sampleRate, baseMs: round(ctx.baseLatency * 1000, 1), outputMs: round((ctx.outputLatency ?? 0) * 1000, 1) },
    };
  }

  /** The report so far. */
  told(): Record<string, unknown> {
    return {
      session: this.id, kind: 'sound', at: new Date().toISOString(), minutes: round(performance.now() / 60000, 1), device: this.device,
      columns: COLUMNS, rows: this.rows, notes: this.notes, test: this.test, engine: this.engine.stats(), music: this.music.counts,
    };
  }

  private async send(leaving = false, over = false): Promise<boolean> {
    const lasted = this.rows.reduce((n, r) => n + r[AT.seconds], 0);
    const online = this.rows.some((r) => r[AT.doing] & 2);
    if ((!this.on && !over) || this.rows.length === 0 || (!online && !this.test && lasted < LONG)) return false;
    this.sent = performance.now();
    const body = JSON.stringify(this.told());
    try {
      return (await fetch('report', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: leaving && body.length < 60000 })).ok;
    } catch { // offline, or the server is restarting: the next one has all of it again
      return false;
    }
  }
}
