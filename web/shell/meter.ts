// What became of the sound, for the counters (?stats and ?bench; Docs/WebPort/DESIGN.md 11, trial T7
// item c): how loud the mix gets and how much of it is beyond full scale, and how often the browser
// had no samples ready for the device, which is heard as a crackle. Loaded only when asked for.
import type { AudioEngine } from './audio.ts';

const EVERY = 400; // ms; an analyser remembers 32,768 samples, 700 ms and more
const SIZE = 32768;

export interface SoundSummary {
  state: string;
  rate: number;
  baseMs: number; // what the browser has ready at a time
  outputMs: number; // and all of the way to the ear, as it estimates it
  peak: number; // of the mix as the game asks for it; 1 is full scale
  over: number; // samples of it beyond full scale
  clipped: number; // and of what is left of them behind the limiter: cut off by the device
  gaps?: number; // times the device got no samples in time; undefined: this browser does not say
  gapMs?: number;
  behindMs: number; // how far the sound's clock fell behind the page's
  seconds: number;
}

const round = (v: number, digits = 1) => +v.toFixed(digits);

/** Chrome since 146: events and seconds in which the device waited. */
function gaps(ctx: BaseAudioContext): { events: number; seconds: number } | undefined {
  const s = (ctx as any).playbackStats ?? (ctx as any).playoutStats;
  if (!s) return undefined;
  return { events: s.underrunEvents ?? s.fallbackFramesEvents ?? 0, seconds: s.underrunDuration ?? (s.fallbackFramesDuration ?? 0) / 1000 };
}

/** The loudest samples that pass a node, left and right. */
class Loudness {
  peak = 0;
  over = 0;
  private analysers: AnalyserNode[];
  private samples = new Float32Array(SIZE);
  private seen: number;
  private ctx: BaseAudioContext;
  constructor(ctx: BaseAudioContext, node: AudioNode) {
    this.ctx = ctx;
    this.seen = ctx.currentTime;
    // By side: an analyser alone looks at the mean of both
    const sides = ctx.createChannelSplitter(2);
    node.connect(sides);
    this.analysers = [0, 1].map((side) => {
      const a = ctx.createAnalyser();
      a.fftSize = SIZE;
      sides.connect(a, side);
      return a;
    });
  }
  look(): void {
    const fresh = Math.min(SIZE, Math.round((this.ctx.currentTime - this.seen) * this.ctx.sampleRate));
    this.seen = this.ctx.currentTime;
    for (const a of this.analysers) {
      a.getFloatTimeDomainData(this.samples);
      for (let i = SIZE - fresh; i < SIZE; i++) {
        const v = Math.abs(this.samples[i]);
        if (v > this.peak) this.peak = v;
        if (v > 1) this.over++;
      }
    }
  }
  take(): { peak: number; over: number } {
    this.look();
    const r = { peak: this.peak, over: this.over };
    this.peak = this.over = 0;
    return r;
  }
}

/** A context's gaps and clock since it was last asked. */
class Clock {
  private ctx: AudioContext;
  private at = { page: 0, sound: 0, gaps: undefined as ReturnType<typeof gaps> };
  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.take();
  }
  take(): { gaps?: number; gapMs?: number; behindMs: number; seconds: number } {
    const now = { page: performance.now() / 1000, sound: this.ctx.currentTime, gaps: gaps(this.ctx) };
    const last = this.at;
    this.at = now;
    const seconds = now.page - last.page;
    return {
      gaps: now.gaps && now.gaps.events - (last.gaps?.events ?? 0),
      gapMs: now.gaps && round((now.gaps.seconds - (last.gaps?.seconds ?? 0)) * 1000),
      behindMs: round((seconds - (now.sound - last.sound)) * 1000),
      seconds: round(seconds),
    };
  }
}

export class SoundMeter {
  private engine: AudioEngine;
  private asked: Loudness | undefined;
  private played: Loudness | undefined;
  private clock: Clock | undefined;

  constructor(engine: AudioEngine) {
    this.engine = engine;
    setInterval(() => this.look(), EVERY);
  }

  // The context is made on the player's first input
  private look(): void {
    const ctx = this.engine.ctx as AudioContext | undefined;
    if (!ctx || ctx.state !== 'running') return;
    this.clock ??= new Clock(ctx);
    this.asked ??= new Loudness(ctx, this.engine.input!);
    this.played ??= new Loudness(ctx, this.engine.output!);
    this.asked.look();
    this.played.look();
  }

  /** Since the last time. */
  take(): SoundSummary | undefined {
    const ctx = this.engine.ctx as AudioContext | undefined;
    if (!ctx || !this.clock || !this.asked || !this.played) return undefined;
    const { peak, over } = this.asked.take();
    return {
      state: ctx.state, rate: ctx.sampleRate, baseMs: round(ctx.baseLatency * 1000), outputMs: round((ctx.outputLatency ?? 0) * 1000),
      peak: round(peak, 2), over, clipped: this.played.take().over, ...this.clock.take(),
    };
  }
}

/**
 * The same device through contexts that are set up differently, each playing something too quiet to
 * hear: which of them the browser keeps supplied, on a machine where the sound crackles.
 */
export class SoundProbes {
  private probes: { name: string; ctx: AudioContext; clock: Clock }[] = [];

  async start(kinds: Record<string, AudioContextOptions>): Promise<void> {
    for (const [name, options] of Object.entries(kinds)) {
      try {
        const ctx = new AudioContext(options);
        const tone = ctx.createConstantSource(); // a browser may put a silent context to sleep
        tone.offset.value = 1e-5;
        tone.connect(ctx.destination);
        tone.start();
        await ctx.resume();
        this.probes.push({ name, ctx, clock: new Clock(ctx) });
      } catch { /* this browser does not offer it */ }
    }
  }

  /** What each of them went through; then they are gone. */
  stop(): Record<string, unknown> {
    const said = this.probes.map(({ name, ctx, clock }) => [name, {
      rate: ctx.sampleRate, baseMs: round(ctx.baseLatency * 1000), outputMs: round((ctx.outputLatency ?? 0) * 1000), ...clock.take(),
    }]);
    for (const { ctx } of this.probes.splice(0)) void ctx.close();
    return Object.fromEntries(said);
  }
}
