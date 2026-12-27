// The page's music player (Docs/WebPort/DESIGN.md 8.2; work package P6.3), told by the game's
// BASS stand-in (src/web/shim/bass.pas) what to play: a stream's file, its gain, fades, pauses.
// The game's tracks are MP2, which no browser decodes; they are decoded (mp2.ts) a second at a
// time, in a worker of their own (mp2-worker.ts), so that the page's thread stays free for input and
// sounds. What is decoded is handed to the browser at once, twenty seconds ahead: from there on it
// plays without the page, whose thread can stand still for seconds. If nothing follows all the same,
// the music fades out, and in again when it goes on. The game also says which track comes next, which
// is fetched while this one plays.
// Other formats a player may drop into Music/ (MP3, OGG, WAV) go to the browser's own decoder.
// Each chunk's end also moves the decoding on: browsers slow a hidden page's timers to once a
// second or less, not its audio. A track that ends is reported, and the game plays the next.

export type MusicOp =
  | { op: 'musicPlay'; stream: number; path: string; gain: number; url?: string; blob?: Blob; data?: Uint8Array }
  | { op: 'musicStop' | 'musicPause' | 'musicResume'; stream: number }
  | { op: 'musicNext'; url: string }
  | { op: 'musicGain'; stream: number; gain: number }
  | { op: 'musicFade'; stream: number; gain: number; ms: number };

const CHUNK_FRAMES = 38; // about a second at 44.1 kHz
const LEAD = 20; // seconds decoded ahead of playback: 350 KB each
const EDGE = 0.03; // seconds in which music fades that breaks off or goes on in the middle
const NEXT_AFTER = 10000; // ms into a track the next one is fetched: the game may be starting

interface Chunk { buffer: AudioBuffer; node?: AudioBufferSourceNode; start: number; offset: number; end: number } // end: where in it the next one goes on

/** A gain that never jumps, which would be heard as a click. It knows its value; Firefox does not say it. */
export class Slope {
  readonly node: GainNode;
  private from: number;
  private goal: number;
  private t0 = 0;
  private t1 = 0;
  constructor(ctx: BaseAudioContext, value: number) {
    this.node = ctx.createGain();
    this.node.gain.value = this.from = this.goal = value;
  }
  at(t: number): number {
    return t >= this.t1 ? this.goal : t <= this.t0 ? this.from : this.from + ((this.goal - this.from) * (t - this.t0)) / (this.t1 - this.t0);
  }
  to(goal: number, now: number, seconds = EDGE): void {
    const g = this.node.gain;
    this.from = this.at(now);
    this.goal = goal;
    this.t0 = now;
    this.t1 = now + Math.max(seconds, 0.005);
    g.cancelScheduledValues(now);
    g.setValueAtTime(this.from, now);
    g.linearRampToValueAtTime(goal, this.t1);
  }
}

interface Stream {
  id: number;
  path: string;
  gain: Slope | undefined;
  edge: GainNode | undefined; // from the start or the last pause on: what plays goes through it
  fades: number; // when what is queued would fade out
  volume: number; // before the gain node exists
  last: Float32Array; // the samples, left and right, with which the last piece ended
  bytes: Uint8Array | undefined;
  decoding: number; // the decode worker's number for this track; 0 for the browser's decoder
  asked: boolean; // a chunk is on its way
  whole: AudioBuffer | undefined; // other formats, decoded at once
  wholeDone: boolean;
  queue: Chunk[];
  next: number; // context time at which the next chunk starts
  state: 'loading' | 'playing' | 'paused';
  started: boolean;
  done: boolean; // nothing more to decode
  asked0: number; // when the game asked for it, in ms
}

/** What has gone wrong, for the counters (soundlog.ts). */
export interface MusicCounts {
  /** Times the queue was empty, and seconds nothing played for that. */
  late: number;
  lateSeconds: number;
}

export class MusicPlayer {
  private streams = new Map<number, Stream>();
  private getContext: () => BaseAudioContext | undefined;
  private getOutput: () => AudioNode | undefined;
  private onEnded: (stream: number) => void;
  private decoder: Worker | undefined;
  private nextDecoding = 1;
  private next: { url: string; bytes?: Uint8Array; coming?: Promise<Uint8Array>; timer?: ReturnType<typeof setTimeout> } | undefined;
  readonly counts: MusicCounts = { late: 0, lateSeconds: 0 };
  /** Seconds decoded ahead. */
  lead = LEAD;
  /** Told of what the player could hear: a late piece of music, a track that begins and how long it was waited for. */
  onNote: (what: 'late' | 'begins', ms: number, path: string) => void = () => {};

  /** Plays into `getOutput`, where the sounds are mixed as well; the context's own output without one. */
  constructor(getContext: () => BaseAudioContext | undefined, onEnded: (stream: number) => void, getOutput: () => AudioNode | undefined = () => undefined) {
    this.getContext = getContext;
    this.getOutput = getOutput;
    this.onEnded = onEnded;
    setInterval(() => this.pump(), 250);
  }

  apply(op: MusicOp): void {
    switch (op.op) {
      case 'musicPlay': {
        this.stop(op.stream);
        const s: Stream = {
          id: op.stream, path: op.path, gain: undefined, edge: undefined, fades: 0, volume: op.gain, last: new Float32Array(2), bytes: op.data, decoding: 0, asked: false,
          whole: undefined, wholeDone: false, queue: [], next: 0, state: 'loading', started: false, done: false, asked0: performance.now(),
        };
        this.streams.set(op.stream, s);
        const ready = op.url !== undefined && this.next?.url === op.url ? this.next : undefined;
        if (ready) {
          clearTimeout(ready.timer);
          this.next = undefined;
          s.bytes = ready.bytes;
        }
        const coming = op.blob?.arrayBuffer().then((b) => new Uint8Array(b)) ?? ready?.coming ?? (op.url ? fetched(op.url) : undefined);
        if (!s.bytes && coming)
          coming.then(
            (b) => { if (this.streams.get(op.stream) === s) { s.bytes = b; this.pump(); } },
            () => { if (this.streams.get(op.stream) === s) this.finish(s); },
          );
        else if (!s.bytes) this.finish(s);
        this.pump();
        break;
      }
      case 'musicStop':
        this.stop(op.stream);
        break;
      case 'musicPause': {
        const s = this.streams.get(op.stream);
        if (s && s.state === 'playing') this.pause(s);
        break;
      }
      case 'musicResume': {
        const s = this.streams.get(op.stream);
        if (s && s.state === 'paused') this.resume(s);
        break;
      }
      case 'musicNext': {
        if (this.next?.url === op.url) break;
        clearTimeout(this.next?.timer);
        const next: NonNullable<typeof this.next> = this.next = { url: op.url };
        next.timer = setTimeout(() => {
          next.coming = fetched(op.url);
          next.coming.then((b) => { next.bytes = b; }, () => { if (this.next === next) this.next = undefined; });
        }, NEXT_AFTER);
        break;
      }
      case 'musicGain':
      case 'musicFade': {
        const s = this.streams.get(op.stream);
        if (!s) break;
        s.volume = op.gain;
        const ctx = this.getContext();
        if (ctx) s.gain?.to(op.gain, ctx.currentTime, op.op === 'musicFade' ? op.ms / 1000 : EDGE);
        break;
      }
    }
  }

  /** Seconds of music the browser has, of the stream that plays; undefined: none plays, or it is at its end. */
  ahead(): number | undefined {
    const ctx = this.running();
    const s = ctx && [...this.streams.values()].find((x) => x.state === 'playing' && x.started && !x.done);
    return s && s.next - ctx!.currentTime;
  }

  /** Ends what plays as if its track had played out: the game moves on (tests, and the console). */
  skip(): void {
    for (const s of [...this.streams.values()]) if (s.state === 'playing') this.finish(s);
  }

  /** For tests and the console: what each stream is doing. */
  stats(): { stream: number; path: string; state: string; queued: number; done: boolean }[] {
    return [...this.streams.values()].map((s) => ({ stream: s.id, path: s.path, state: s.state, queued: s.queue.length, done: s.done }));
  }

  private running(): BaseAudioContext | undefined {
    const ctx = this.getContext();
    return ctx && (!(ctx instanceof AudioContext) || ctx.state === 'running') ? ctx : undefined;
  }

  // Starts what waits for audio, decodes ahead what plays, and reports what has ended
  private pump(): void {
    const ctx = this.running();
    if (!ctx) return;
    for (const s of this.streams.values()) {
      if (!s.bytes || s.state === 'paused') continue;
      if (!s.started) {
        if (!this.begin(ctx, s)) continue;
      }
      if (s.state !== 'playing') continue;
      if (s.queue.length > 0 && !s.queue[0].node) this.goOn(ctx, s); // resumed while there was no sound
      // Chunks that have played
      while (s.queue.length > 0 && s.queue[0].start + s.queue[0].end - s.queue[0].offset <= ctx.currentTime) s.queue.shift();
      if (s.decoding && !s.asked && !s.done && s.next - ctx.currentTime < this.lead) {
        s.asked = true;
        this.worker().postMessage({ id: s.decoding, op: 'chunk', frames: CHUNK_FRAMES });
      }
      if (s.done && s.queue.length === 0) this.finish(s);
    }
  }

  private begin(ctx: BaseAudioContext, s: Stream): boolean {
    s.gain = new Slope(ctx, s.volume);
    s.gain.node.connect(this.getOutput() ?? ctx.destination);
    this.onNote('begins', performance.now() - s.asked0, s.path);
    s.started = true;
    s.next = ctx.currentTime + 0.05;
    const bytes = s.bytes!;
    // The game's music (MP2, MP1); anything else to the browser
    if (/\.mp[12]$/i.test(s.path)) {
      s.decoding = this.nextDecoding++;
      this.worker().postMessage({ id: s.decoding, op: 'open', bytes });
      s.state = 'playing';
      return true;
    }
    s.state = 'playing';
    ctx.decodeAudioData(bytes.slice().buffer).then(
      (buffer) => {
        if (this.streams.get(s.id) !== s) return;
        s.whole = buffer;
        s.done = true;
        this.add(ctx, s, buffer, buffer.duration);
      },
      () => this.finish(s),
    );
    return true;
  }

  // The decode worker, made with the first MP2 track
  private worker(): Worker {
    if (!this.decoder) {
      this.decoder = new Worker(new URL('./mp2-worker.js', import.meta.url), { type: 'module' });
      this.decoder.onmessage = (ev: MessageEvent) => this.decoded(ev.data);
    }
    return this.decoder;
  }

  // A chunk from the decode worker: played after what is queued, unless its track has gone
  private decoded(m: { id: number; left: Float32Array; right: Float32Array; sampleRate: number; done: boolean }): void {
    const s = [...this.streams.values()].find((x) => x.decoding === m.id);
    const ctx = this.getContext();
    if (!s || !ctx) return;
    s.asked = false;
    if (m.done) s.done = true;
    const n = m.left.length;
    if (n > 0) {
      // It begins with the last sample of the one before, and that one ends there. At another rate than the
      // track's the browser needs both sides of a seam: without, Chrome plays a wrong sample at each, a
      // faint tick every second
      const buffer = ctx.createBuffer(2, n + 1, m.sampleRate);
      for (const [side, x] of [m.left, m.right].entries()) {
        buffer.copyToChannel(s.last.subarray(side, side + 1), side);
        buffer.copyToChannel(x, side, 1);
        s.last[side] = x[n - 1];
      }
      this.add(ctx, s, buffer, n / m.sampleRate);
    }
    this.pump();
  }

  // New music: played, or kept behind what waits for the game or the browser to go on
  private add(ctx: BaseAudioContext, s: Stream, buffer: AudioBuffer, end: number): void {
    const chunk = { buffer, start: 0, offset: 0, end };
    if (s.state === 'playing' && (s.queue.length === 0 || s.queue[0].node)) this.schedule(ctx, s, chunk);
    else s.queue.push(chunk);
  }

  // Plays a chunk right after what is queued (from its offset, when resuming)
  private schedule(ctx: BaseAudioContext, s: Stream, chunk: Chunk): void {
    const now = ctx.currentTime;
    const goesOn = s.edge !== undefined;
    if (!s.edge) {
      s.edge = ctx.createGain();
      s.edge.connect(s.gain!.node);
    }
    const g = s.edge.gain;
    let at = s.next;
    if (goesOn && at > now + EDGE + 0.01) g.cancelScheduledValues(s.fades); // no fade: this follows in time
    else if (goesOn || chunk.offset > 0) {
      // It has run out, and faded; or it had been paused
      at = Math.max(at, now + 0.01);
      if (goesOn) {
        this.counts.late++;
        this.counts.lateSeconds += at - s.next;
        this.onNote('late', (at - s.next) * 1000, s.path);
      }
      g.setValueAtTime(0, at);
      g.linearRampToValueAtTime(1, at + EDGE);
    } else at = Math.max(at, now);
    const node = ctx.createBufferSource();
    node.buffer = chunk.buffer;
    node.connect(s.edge);
    node.start(at, chunk.offset, chunk.end - chunk.offset);
    node.onended = () => this.pump();
    chunk.node = node;
    chunk.start = at;
    s.next = at + chunk.end - chunk.offset;
    s.queue.push(chunk);
    // Should nothing follow in time. The track's own end stays as it is
    s.fades = Math.max(at + EDGE + 0.001, s.next - EDGE);
    if (!s.done) {
      g.setValueAtTime(1, s.fades);
      g.linearRampToValueAtTime(0, Math.max(s.next, s.fades + 0.001));
    }
  }

  // What plays fades out, and is over a moment from now, which is returned
  private leave(ctx: BaseAudioContext, s: Stream): number {
    const { edge } = s;
    const now = ctx.currentTime, end = now + EDGE;
    s.edge = undefined;
    if (!edge) return now;
    const g = edge.gain;
    // Where it stands in a fade of its own, if it is in one
    const value = now > s.fades ? Math.max(0, Math.min(1, (s.next - now) / EDGE)) : 1;
    g.cancelScheduledValues(now);
    g.setValueAtTime(value, now);
    g.linearRampToValueAtTime(0, end);
    for (const c of s.queue) try { c.node?.stop(end); } catch { /* it has ended */ }
    setTimeout(() => edge.disconnect(), 200);
    return end;
  }

  // Keeps what has not played of the queued chunks, to play it on resume
  private pause(s: Stream): void {
    const ctx = this.getContext();
    s.state = 'paused';
    if (!ctx) return;
    const now = this.leave(ctx, s);
    const kept: Chunk[] = [];
    for (const c of s.queue) {
      const played = c.node ? Math.max(0, now - c.start) : 0;
      if (played < c.end - c.offset) kept.push({ buffer: c.buffer, start: 0, offset: c.offset + played, end: c.end });
    }
    s.queue = kept;
  }

  private resume(s: Stream): void {
    const ctx = this.running();
    s.state = 'playing';
    if (!ctx || !s.started) return;
    this.goOn(ctx, s);
    this.pump();
  }

  private goOn(ctx: BaseAudioContext, s: Stream): void {
    const kept = s.queue;
    s.queue = [];
    s.next = ctx.currentTime + 0.02;
    for (const c of kept) this.schedule(ctx, s, c);
  }

  private stop(id: number): void {
    const s = this.streams.get(id);
    if (!s) return;
    this.streams.delete(id);
    const ctx = this.getContext();
    if (ctx) this.leave(ctx, s);
    if (s.gain) setTimeout(() => s.gain!.node.disconnect(), 200);
    if (s.decoding) this.decoder?.postMessage({ id: s.decoding, op: 'close' });
  }

  private finish(s: Stream): void {
    if (this.streams.get(s.id) !== s) return;
    this.stop(s.id);
    this.onEnded(s.id);
  }
}

async function fetched(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}
