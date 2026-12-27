// The page's audio engine (Docs/WebPort/DESIGN.md 8.1; work package P6.1). The game's OpenAL
// stand-in (src/web/shim/openal.pas) sends what it would have asked of OpenAL: sounds' samples
// once each, then plays, stops, gain and position changes, and the listener. An OGG sound of a
// scripted map arrives as its file, which the browser decodes (work package P6.2). This plays them
// through Web Audio as OpenAL does (levelOf): a mono source the game places is quieter with
// distance and comes from its side; a source that follows the listener, and any stereo sound, has
// neither distance nor direction. Workers have no audio output, so this runs on the page.
//
// Browsers start audio only after the player's own input: until start() has been called on one,
// sounds are kept and plays are dropped, as a sound that would have finished by then.

export type AudioOp =
  | { op: 'buffer'; id: number; format: number; freq: number; data: Uint8Array }
  | { op: 'encoded'; id: number; data: Uint8Array }
  | {
      op: 'play'; source: number; buffer: number; gain: number; x: number; y: number; z: number;
      ref: number; max: number; rolloff: number; loop: boolean; relative: boolean; sent: number;
    }
  | { op: 'stop'; source: number }
  | { op: 'gain'; source: number; gain: number }
  | { op: 'position'; source: number; x: number; y: number; z: number }
  | { op: 'listener'; x: number; y: number; z: number };

const AL_FORMAT_MONO8 = 0x1100;
const AL_FORMAT_MONO16 = 0x1101;
const AL_FORMAT_STEREO8 = 0x1102;
const AL_FORMAT_STEREO16 = 0x1103;

/** Samples as OpenAL formats hold them (unsigned 8-bit, signed 16-bit little-endian), as floats per channel. */
export function toChannels(format: number, data: Uint8Array): Float32Array[] {
  const channels = format === AL_FORMAT_STEREO8 || format === AL_FORMAT_STEREO16 ? 2 : 1;
  const wide = format === AL_FORMAT_MONO16 || format === AL_FORMAT_STEREO16;
  const frames = Math.floor(data.length / (channels * (wide ? 2 : 1)));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let f = 0; f < frames; f++)
    for (let c = 0; c < channels; c++) {
      const i = f * channels + c;
      out[c][f] = wide ? dv.getInt16(i * 2, true) / 32768 : (data[i] - 128) / 128;
    }
  return out;
}

export type PlayOp = Extract<AudioOp, { op: 'play' }>;

/**
 * How loud a source plays, as OpenAL computes it: its gain, for a placed mono sound times the
 * linear clamped distance model (AL_LINEAR_DISTANCE_CLAMPED), then held between 0 and 1. That last
 * step is OpenAL's AL_MAX_GAIN, which the game leaves at its default: scripts ask for gains up to
 * 4 so that placed sounds carry, not so that they overdrive the speakers. A mono sound that
 * follows the listener is one straight ahead: both sides share its power, as the panner has a
 * placed one do, so that clicks and voices keep their balance with the sounds of the map.
 */
export function levelOf(s: PlayOp, channels: number, listener: { x: number; y: number; z: number }): number {
  let level = s.gain;
  if (!s.relative && channels === 1 && s.max > s.ref) {
    const distance = Math.hypot(s.x - listener.x, s.y - listener.y, s.z - listener.z);
    const beyond = Math.min(Math.max(distance, s.ref), s.max) - s.ref;
    level *= Math.max(0, 1 - (s.rolloff * beyond) / (s.max - s.ref));
  }
  level = Math.min(Math.max(level, 0), 1);
  return s.relative && channels === 1 ? level * Math.SQRT1_2 : level;
}

// A sound's samples or its OGG file, until they are decoded at its first play
interface Sound {
  pcm?: { format: number; freq: number; data: Uint8Array };
  ogg?: Uint8Array;
  decoded?: AudioBuffer;
  failed?: boolean; // this browser cannot decode it
}
interface Playing { op: PlayOp; channels: number; node: AudioBufferSourceNode; gain: GainNode; panner?: PannerNode; from: number; level: number }

// An OfflineAudioContext (tests) always runs; Node, for the unit tests, has neither kind
const runs = (ctx: BaseAudioContext): boolean =>
  typeof AudioContext === 'undefined' || !(ctx instanceof AudioContext) || ctx.state === 'running';

/**
 * How long before it is heard a sound is mixed, in seconds. The least a browser offers is 10 ms: with
 * that the sound crackled all the time on a laptop with Linux (trial T7 item c).
 */
const READY = 0.03;
// Many sounds at once at full volume add up to more than the device takes, and what it cuts off is
// heard as a crackle as well. So the mix bends towards full scale from here on instead; what is below
// stays as it is. Not with a DynamicsCompressorNode: how loud that leaves a sound differs by browser
const BEND = 0.8;
const MOST = 4; // times full scale the bend is worked out for

// A sound that breaks off or changes its loudness at once clicks. Both take a moment
const SOFT = 0.006; // seconds
// The page's thread can stand still for a while. What the game asked for longer ago than this is not played
// any more: it would all be heard at once, and belongs to pictures long gone
const STALE = 500; // ms

/** What becomes of a sample of the mix. */
export const bent = (x: number): number =>
  (Math.abs(x) <= BEND ? x : Math.sign(x) * (BEND + (1 - BEND) * Math.tanh((Math.abs(x) - BEND) / (1 - BEND))));

export class AudioEngine {
  ctx: BaseAudioContext | undefined;
  /** Where sounds and music are mixed. */
  input: AudioNode | undefined;
  /** What of it goes to the device. */
  output: AudioNode | undefined;
  private sounds = new Map<number, Sound>();
  private playing = new Map<number, Playing>();
  private waiting = new Map<number, PlayOp>(); // plays whose OGG sound is being decoded
  private decoding = new Map<number, Promise<void>>(); // by sound
  private listener = { x: 0, y: 0, z: 0 };
  /** For trial T7 item c: plays started, dropped (no audio yet), and the delay from the worker. */
  counts = { played: 0, dropped: 0, stale: 0, delayTotal: 0, delayMax: 0, maxPlaying: 0, undecodable: 0 };

  /** How old, in ms, what the game asks for may be to be played still. */
  stale = STALE;
  private isSteady = false;
  private floor: ConstantSourceNode | undefined;
  /**
   * One stream to the device that never stops. Without this Chrome closes it after half a minute of silence
   * and opens another at the next sound; the sound chip sleeps in between, and some crackle or go silent
   * when it wakes. Something far too quiet to hear keeps it open. For PCs: a phone would pay with its battery.
   */
  get steady(): boolean { return this.isSteady; }
  set steady(on: boolean) {
    this.isSteady = on;
    this.hold();
  }
  private hold(): void {
    if (this.isSteady === !!this.floor || (this.isSteady && !this.ctx)) return;
    if (!this.isSteady) {
      this.floor!.stop();
      this.floor = undefined;
      return;
    }
    this.floor = this.ctx!.createConstantSource();
    this.floor.offset.value = 1e-5;
    this.floor.connect(this.ctx!.destination);
    this.floor.start();
  }
  /** Where a film's sound can go as well, so that it opens no stream of its own; undefined: it has to. */
  shared(): AudioContext | undefined {
    return this.isSteady && this.ctx && runs(this.ctx) ? this.ctx as AudioContext : undefined;
  }

  private ready = READY;
  /** With a stream of its own, and so much ready for the device: the sound test tries ways to play. */
  again(ready: number): void {
    const old = this.ctx as AudioContext | undefined;
    for (const source of [...this.playing.keys()]) this.stop(source);
    this.waiting.clear();
    this.ctx = this.floor = undefined;
    this.ready = ready;
    this.start();
    setTimeout(() => { old?.close().catch(() => {}); }, 200); // what faded out has been heard
  }

  private late = 0;
  /** The longest a sound took from the game to here since this was last asked, in ms. */
  latest(): number {
    const ms = this.late;
    this.late = 0;
    return ms;
  }

  private mending = false;
  /**
   * The computer's sound system has gone away under the page. Chrome says so with an event, suspends the context, and
   * leaves it so when the system is back, for good if somebody tries to resume it too early. What helps is to suspend it
   * once more by hand and then to resume it: that fails with the same event until there is a sound system again. It has
   * to be this context: one that is made after such a failure stays silent until the browser is started anew.
   */
  private async mend(ctx: AudioContext): Promise<void> {
    if (this.mending) return;
    this.mending = true;
    const after = (ms: number) => new Promise((done) => setTimeout(done, ms));
    for (let tries = 0; this.ctx === ctx && ctx.state !== 'closed'; tries++) {
      await after(tries < 60 ? 1000 : 5000);
      if (runs(ctx)) break;
      await Promise.race([ctx.suspend().catch(() => {}), after(1000)]);
      const answer = new Promise((done) => { for (const e of ['error', 'statechange']) ctx.addEventListener(e, done, { once: true }); });
      ctx.resume().catch(() => {});
      await Promise.race([answer, after(3000)]);
      if (runs(ctx)) break;
    }
    this.mending = false;
  }

  /** On the player's input: makes the audio context, or resumes it (on touch, Chrome allows it on release). */
  start(): void {
    if (typeof AudioContext === 'undefined') return;
    // At 44.1 kHz, the music's rate: its tracks play as one-second buffers (music.ts), which the
    // browser would otherwise resample one by one, seams and all, on a 48 kHz device
    if (!this.ctx) {
      let ctx: AudioContext;
      try { ctx = new AudioContext({ latencyHint: this.ready, sampleRate: 44100 }); }
      catch { ctx = new AudioContext({ latencyHint: this.ready }); }
      ctx.addEventListener('error', () => this.mend(ctx));
      this.attach(ctx);
      this.hold();
    }
    const ctx = this.ctx as AudioContext;
    // Suspended; or, as Safari says of an iPhone after a call or behind its lock, interrupted
    if (!runs(ctx) && ctx.state !== 'closed' && !this.mending) ctx.resume().catch(() => {});
  }

  /** Plays into `ctx` (an OfflineAudioContext in tests) through `destination` (its own by default). */
  attach(ctx: BaseAudioContext, destination?: AudioNode): void {
    this.ctx = ctx;
    this.input = ctx.createGain();
    const smaller = ctx.createGain(); // a shaper's curve is for samples within full scale
    smaller.gain.value = 1 / MOST;
    const shaper = ctx.createWaveShaper();
    shaper.curve = Float32Array.from({ length: 8001 }, (_, i) => bent((i / 4000 - 1) * MOST));
    this.input.connect(smaller).connect(shaper).connect(destination ?? ctx.destination);
    this.output = shaper;
    this.placeListener();
  }

  apply(op: AudioOp, now = performance.timeOrigin + performance.now()): void {
    switch (op.op) {
      case 'buffer':
        this.sounds.set(op.id, { pcm: { format: op.format, freq: op.freq, data: op.data } });
        break;
      case 'encoded':
        this.sounds.set(op.id, { ogg: op.data });
        break;
      case 'play':
        this.play(op, now);
        break;
      case 'stop':
        this.stop(op.source);
        break;
      case 'gain':
      case 'position': {
        const waiting = this.waiting.get(op.source);
        const p = this.playing.get(op.source);
        const { op: _, ...change } = op;
        if (waiting) Object.assign(waiting, change);
        if (p) {
          Object.assign(p.op, change);
          if (p.panner) place(p.panner, p.op.x, p.op.y, p.op.z);
          this.level(p);
        }
        break;
      }
      case 'listener':
        this.listener = { x: op.x, y: op.y, z: op.z };
        this.placeListener();
        break;
    }
  }

  private placeListener(): void {
    const l = this.ctx?.listener;
    if (!l) return;
    const { x, y, z } = this.listener;
    // Firefox has long had setPosition only; the default orientation is the game's (OpenAL's)
    if (l.positionX) {
      l.positionX.value = x;
      l.positionY.value = y;
      l.positionZ.value = z;
    } else l.setPosition(x, y, z);
    for (const p of this.playing.values()) if (p.panner) this.level(p);
  }

  private level(p: Playing): void {
    const level = levelOf(p.op, p.channels, this.listener), g = p.gain.gain, now = this.ctx!.currentTime;
    if (level === p.level) return;
    if (Math.abs(level - p.level) < 0.02 || now <= p.from) g.value = level;
    else g.setTargetAtTime(level, now, SOFT / 2);
    p.level = level;
  }

  private fromPcm(ctx: BaseAudioContext, { format, freq, data }: NonNullable<Sound['pcm']>): AudioBuffer {
    const channels = toChannels(format, data);
    const buffer = ctx.createBuffer(channels.length, Math.max(channels[0].length, 1), freq);
    channels.forEach((c, i) => buffer.copyToChannel(c, i));
    return buffer;
  }

  // Has the browser decode an OGG sound, then starts the plays that wait for it: later by the
  // decoding, at the sound's first play only. A browser that cannot decode it says so once
  private decodeOgg(ctx: BaseAudioContext, id: number, sound: Sound): void {
    if (this.decoding.has(id)) return;
    const file = sound.ogg!;
    const plays = () => [...this.waiting.values()].filter((op) => op.buffer === id);
    const work = ctx.decodeAudioData(file.slice().buffer).then(
      (buffer) => {
        sound.decoded = buffer;
        sound.ogg = undefined;
        for (const op of plays()) {
          this.waiting.delete(op.source);
          this.begin(ctx, op, buffer, performance.timeOrigin + performance.now());
        }
      },
      (e) => {
        sound.failed = true;
        sound.ogg = undefined;
        this.counts.undecodable++;
        for (const op of plays()) {
          this.waiting.delete(op.source);
          this.counts.dropped++;
        }
        console.warn(`[audio] this browser cannot decode an OGG sound of ${file.length} bytes: ${e}`);
      },
    ).finally(() => this.decoding.delete(id));
    this.decoding.set(id, work);
  }

  /** When every OGG sound now being decoded has been, and what waited for it has started (tests). */
  async settled(): Promise<void> {
    await Promise.all(this.decoding.values());
  }

  private play(op: PlayOp, now: number): void {
    const ctx = this.ctx;
    const sound = this.sounds.get(op.buffer);
    this.stop(op.source);
    if (op.sent > 0) this.late = Math.max(this.late, now - op.sent);
    if (!ctx || !this.input || !sound || sound.failed || !runs(ctx)) {
      this.counts.dropped++;
      return;
    }
    if (!op.loop && now - op.sent > this.stale && op.sent > 0) {
      this.counts.stale++;
      return;
    }
    if (sound.pcm) {
      sound.decoded = this.fromPcm(ctx, sound.pcm);
      sound.pcm = undefined;
    }
    if (sound.decoded) this.begin(ctx, op, sound.decoded, now);
    else {
      this.waiting.set(op.source, { ...op });
      this.decodeOgg(ctx, op.buffer, sound);
    }
  }

  private begin(ctx: BaseAudioContext, op: PlayOp, buffer: AudioBuffer, now: number): void {
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.loop = op.loop;
    const channels = buffer.numberOfChannels;
    const gain = ctx.createGain();
    const level = gain.gain.value = levelOf(op, channels, this.listener);
    let panner: PannerNode | undefined;
    if (op.relative || channels > 1) node.connect(gain);
    else {
      // For the direction alone: the distance is in the gain
      panner = ctx.createPanner();
      panner.panningModel = 'equalpower';
      panner.rolloffFactor = 0;
      place(panner, op.x, op.y, op.z);
      node.connect(panner);
      panner.connect(gain);
    }
    gain.connect(this.input!);
    const entry = { op: { ...op }, channels, node, gain, panner, from: ctx.currentTime, level };
    node.onended = () => {
      if (this.playing.get(op.source) === entry) this.playing.delete(op.source);
      gain.disconnect();
    };
    node.start();
    this.playing.set(op.source, entry);
    const delay = Math.max(0, now - op.sent);
    this.counts.played++;
    this.counts.delayTotal += delay;
    this.counts.delayMax = Math.max(this.counts.delayMax, delay);
    this.counts.maxPlaying = Math.max(this.counts.maxPlaying, this.playing.size);
  }

  private stop(source: number): void {
    this.waiting.delete(source);
    const p = this.playing.get(source);
    if (!p) return;
    this.playing.delete(source);
    const now = this.ctx!.currentTime;
    if (now <= p.from) { // nothing of it has been heard
      try { p.node.stop(); } catch { /* not started */ }
      p.gain.disconnect();
      return;
    }
    p.gain.gain.setTargetAtTime(0, now, SOFT / 5);
    p.node.stop(now + SOFT); // its end disconnects it
  }

  stats(): Record<string, number | string> {
    const c = this.counts;
    return {
      state: (this.ctx as AudioContext | undefined)?.state ?? 'none',
      sounds: this.sounds.size, playing: this.playing.size,
      played: c.played, dropped: c.dropped, stale: c.stale, undecodable: c.undecodable, maxPlaying: c.maxPlaying,
      delayAvgMs: c.played ? +(c.delayTotal / c.played).toFixed(2) : 0, delayMaxMs: +c.delayMax.toFixed(2),
    };
  }
}

function place(p: PannerNode, x: number, y: number, z: number): void {
  if (p.positionX) {
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
  } else p.setPosition(x, y, z);
}
