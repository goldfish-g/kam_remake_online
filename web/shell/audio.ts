// The page's audio engine (Docs/WebPort/DESIGN.md 8.1; work package P6.1). The game's OpenAL
// stand-in (src/web/shim/openal.pas) sends what it would have asked of OpenAL: sounds' samples
// once each, then plays, stops, gain and position changes, and the listener. This plays them
// through Web Audio with the game's own model: a source the game places goes through a panner
// with OpenAL's linear clamped distance model and the game's distances; a source that follows
// the listener plays without one. Workers have no audio output, so this runs on the page.
//
// Browsers start audio only after the player's own input: until start() has been called on one,
// sounds are kept and plays are dropped, as a sound that would have finished by then.

export type AudioOp =
  | { op: 'buffer'; id: number; format: number; freq: number; data: Uint8Array }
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

interface Sound { format: number; freq: number; data: Uint8Array; decoded?: AudioBuffer }
interface Playing { node: AudioBufferSourceNode; gain: GainNode; panner?: PannerNode }

export class AudioEngine {
  ctx: BaseAudioContext | undefined;
  private out: GainNode | undefined;
  private sounds = new Map<number, Sound>();
  private playing = new Map<number, Playing>();
  private listener = { x: 0, y: 0, z: 0 };
  /** For trial T7 item c: plays started, dropped (no audio yet), and the delay from the worker. */
  counts = { played: 0, dropped: 0, delayTotal: 0, delayMax: 0, maxPlaying: 0 };

  /** On the player's input: makes the audio context, or resumes it (on touch, Chrome allows it on release). */
  start(): void {
    if (typeof AudioContext === 'undefined') return;
    // At 44.1 kHz, the music's rate: its tracks play as one-second buffers (music.ts), which the
    // browser would otherwise resample one by one, seams and all, on a 48 kHz device
    if (!this.ctx) {
      let ctx: AudioContext;
      try { ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 44100 }); }
      catch { ctx = new AudioContext({ latencyHint: 'interactive' }); }
      this.attach(ctx);
    }
    const ctx = this.ctx as AudioContext;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  /** Plays into `ctx` (an OfflineAudioContext in tests) through `destination` (its own by default). */
  attach(ctx: BaseAudioContext, destination?: AudioNode): void {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.connect(destination ?? ctx.destination);
    this.placeListener();
  }

  apply(op: AudioOp, now = performance.timeOrigin + performance.now()): void {
    switch (op.op) {
      case 'buffer':
        this.sounds.set(op.id, { format: op.format, freq: op.freq, data: op.data });
        break;
      case 'play':
        this.play(op, now);
        break;
      case 'stop':
        this.stop(op.source);
        break;
      case 'gain': {
        const p = this.playing.get(op.source);
        if (p) p.gain.gain.value = op.gain;
        break;
      }
      case 'position': {
        const p = this.playing.get(op.source)?.panner;
        if (p) place(p, op.x, op.y, op.z);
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
  }

  private decode(s: Sound): AudioBuffer {
    const channels = toChannels(s.format, s.data);
    const buffer = this.ctx!.createBuffer(channels.length, Math.max(channels[0].length, 1), s.freq);
    channels.forEach((c, i) => buffer.copyToChannel(c, i));
    return buffer;
  }

  private play(op: Extract<AudioOp, { op: 'play' }>, now: number): void {
    const ctx = this.ctx;
    const sound = this.sounds.get(op.buffer);
    this.stop(op.source);
    if (!ctx || !this.out || !sound || (ctx instanceof AudioContext && ctx.state !== 'running')) {
      this.counts.dropped++;
      return;
    }
    sound.decoded ??= this.decode(sound);
    const node = ctx.createBufferSource();
    node.buffer = sound.decoded;
    node.loop = op.loop;
    const gain = ctx.createGain();
    gain.gain.value = op.gain;
    let panner: PannerNode | undefined;
    if (op.relative) node.connect(gain);
    else {
      // OpenAL's AL_LINEAR_DISTANCE_CLAMPED is Web Audio's linear model with the same three values
      panner = ctx.createPanner();
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'linear';
      panner.refDistance = op.ref;
      panner.maxDistance = Math.max(op.max, op.ref + 1e-3);
      panner.rolloffFactor = Math.min(Math.max(op.rolloff, 0), 1);
      place(panner, op.x, op.y, op.z);
      node.connect(panner);
      panner.connect(gain);
    }
    gain.connect(this.out);
    const entry = { node, gain, panner };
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
    const p = this.playing.get(source);
    if (!p) return;
    this.playing.delete(source);
    try { p.node.stop(); } catch { /* not started */ }
    p.gain.disconnect();
  }

  stats(): Record<string, number | string> {
    const c = this.counts;
    return {
      state: (this.ctx as AudioContext | undefined)?.state ?? 'none',
      sounds: this.sounds.size, playing: this.playing.size,
      played: c.played, dropped: c.dropped, maxPlaying: c.maxPlaying,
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
