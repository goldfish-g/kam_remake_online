// The page's music player (Docs/WebPort/DESIGN.md 8.2; work package P6.3), told by the game's
// BASS stand-in (src/web/shim/bass.pas) what to play: a stream's file, its gain, fades, pauses.
// The game's tracks are MP2, which no browser decodes; they are decoded (mp2.ts) a second at a
// time, two seconds ahead of what plays, in a worker of their own (mp2-worker.ts), so that a track
// costs little memory and the page's thread stays free for input and sounds.
// Other formats a player may drop into Music/ (MP3, OGG, WAV) go to the browser's own decoder.
// Each chunk's end also moves the decoding on: browsers slow a hidden page's timers to once a
// second or less, not its audio. A track that ends is reported, and the game plays the next.

export type MusicOp =
  | { op: 'musicPlay'; stream: number; path: string; gain: number; url?: string; blob?: Blob; data?: Uint8Array }
  | { op: 'musicStop' | 'musicPause' | 'musicResume'; stream: number }
  | { op: 'musicGain'; stream: number; gain: number }
  | { op: 'musicFade'; stream: number; gain: number; ms: number };

const CHUNK_FRAMES = 38; // about a second at 44.1 kHz
const LEAD = 2; // seconds decoded ahead of playback

interface Chunk { buffer: AudioBuffer; node?: AudioBufferSourceNode; start: number; offset: number }

interface Stream {
  id: number;
  path: string;
  gain: GainNode | undefined;
  volume: number; // before the gain node exists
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
}

export class MusicPlayer {
  private streams = new Map<number, Stream>();
  private getContext: () => BaseAudioContext | undefined;
  private getOutput: () => AudioNode | undefined;
  private onEnded: (stream: number) => void;
  private decoder: Worker | undefined;
  private nextDecoding = 1;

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
          id: op.stream, path: op.path, gain: undefined, volume: op.gain, bytes: op.data, decoding: 0, asked: false,
          whole: undefined, wholeDone: false, queue: [], next: 0, state: 'loading', started: false, done: false,
        };
        this.streams.set(op.stream, s);
        const coming = op.blob?.arrayBuffer()
          ?? (op.url ? fetch(op.url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`)))) : undefined);
        if (!s.bytes && coming)
          coming.then(
            (b) => { if (this.streams.get(op.stream) === s) { s.bytes = new Uint8Array(b); this.pump(); } },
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
      case 'musicGain': {
        const s = this.streams.get(op.stream);
        if (!s) break;
        s.volume = op.gain;
        const ctx = this.getContext();
        if (s.gain && ctx) {
          s.gain.gain.cancelScheduledValues(ctx.currentTime);
          s.gain.gain.setValueAtTime(op.gain, ctx.currentTime);
        }
        break;
      }
      case 'musicFade': {
        const s = this.streams.get(op.stream);
        if (!s) break;
        s.volume = op.gain;
        const ctx = this.getContext();
        if (s.gain && ctx) {
          const g = s.gain.gain;
          const now = ctx.currentTime;
          g.cancelScheduledValues(now);
          g.setValueAtTime(g.value, now);
          g.linearRampToValueAtTime(op.gain, now + Math.max(op.ms, 1) / 1000);
        }
        break;
      }
    }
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
      // Chunks that have played
      while (s.queue.length > 0 && s.queue[0].start + s.queue[0].buffer.duration - s.queue[0].offset <= ctx.currentTime) s.queue.shift();
      if (s.decoding && !s.asked && !s.done && s.next - ctx.currentTime < LEAD) {
        s.asked = true;
        this.worker().postMessage({ id: s.decoding, op: 'chunk', frames: CHUNK_FRAMES });
      }
      if (s.done && s.queue.length === 0) this.finish(s);
    }
  }

  private begin(ctx: BaseAudioContext, s: Stream): boolean {
    s.gain = ctx.createGain();
    s.gain.gain.value = s.volume;
    s.gain.connect(this.getOutput() ?? ctx.destination);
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
        if (s.state === 'playing') this.schedule(ctx, s, { buffer, start: 0, offset: 0 });
        else s.queue.push({ buffer, start: 0, offset: 0 });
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
    if (m.left.length > 0) {
      const buffer = ctx.createBuffer(2, m.left.length, m.sampleRate);
      buffer.copyToChannel(m.left, 0);
      buffer.copyToChannel(m.right, 1);
      if (s.state === 'playing') this.schedule(ctx, s, { buffer, start: 0, offset: 0 });
      else s.queue.push({ buffer, start: 0, offset: 0 });
    }
    this.pump();
  }

  // Plays a chunk right after what is queued (from its offset, when resuming)
  private schedule(ctx: BaseAudioContext, s: Stream, chunk: Chunk): void {
    const node = ctx.createBufferSource();
    node.buffer = chunk.buffer;
    node.connect(s.gain!);
    const at = Math.max(s.next, ctx.currentTime);
    node.start(at, chunk.offset);
    node.onended = () => this.pump();
    chunk.node = node;
    chunk.start = at;
    s.next = at + chunk.buffer.duration - chunk.offset;
    s.queue.push(chunk);
  }

  // Keeps what has not played of the queued chunks, to play it on resume
  private pause(s: Stream): void {
    const ctx = this.getContext();
    s.state = 'paused';
    if (!ctx) return;
    const now = ctx.currentTime;
    const kept: Chunk[] = [];
    for (const c of s.queue) {
      c.node?.stop();
      const played = Math.max(0, now - c.start);
      if (played < c.buffer.duration - c.offset) kept.push({ buffer: c.buffer, start: 0, offset: c.offset + played });
    }
    s.queue = kept;
  }

  private resume(s: Stream): void {
    const ctx = this.running();
    s.state = 'playing';
    if (!ctx || !s.started) return;
    const kept = s.queue;
    s.queue = [];
    s.next = ctx.currentTime + 0.02;
    for (const c of kept) this.schedule(ctx, s, c);
    this.pump();
  }

  private stop(id: number): void {
    const s = this.streams.get(id);
    if (!s) return;
    this.streams.delete(id);
    for (const c of s.queue) c.node?.stop();
    s.gain?.disconnect();
    if (s.decoding) this.decoder?.postMessage({ id: s.decoding, op: 'close' });
  }

  private finish(s: Stream): void {
    if (this.streams.get(s.id) !== s) return;
    this.stop(s.id);
    this.onEnded(s.id);
  }
}
